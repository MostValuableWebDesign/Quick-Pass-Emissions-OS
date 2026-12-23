import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, it, vi } from "vitest";
import { systemDb } from "@/lib/system-db";
import { db } from "@/lib/db";
import { runInBusiness } from "@/lib/tenancy/scope";
import {
  enqueueAutomation,
  processAutomation,
  runAutomation,
  runAutomationQueue,
} from "@/modules/automation/jobs";
import {
  retryAutomationJob,
  summaryArchive,
  summaryDetail,
} from "@/modules/automation/service";
import { hourlyRunnerKind } from "@/modules/automation/hourly-timing";
import { dispatchDueJobs } from "@/modules/schedules/dispatcher";
import { defaultTiming } from "@/modules/schedules/workspace";
import { parseSnapshot } from "@/components/phase5-snapshot";

const url = process.env.TEST_DATABASE_URL;

it.skipIf(!url)(
  "retires enabled legacy schedules and queued or claimed jobs without changing archived reports",
  async () => {
    if (
      !new URL(url!).pathname.endsWith("_test") ||
      process.env.DATABASE_URL !== url
    )
      throw new Error("Use the isolated scheduling test database.");
    const businessId = randomUUID();
    const secondBusinessId = randomUUID();
    const due = new Date("2026-12-10T00:00Z");
    const scope = <T>(fn: () => Promise<T>) => runInBusiness(businessId, fn);
    const migration = await readFile(
      new URL(
        "../prisma/migrations/202612200001_retire_operations_summaries/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const client = new Client({ connectionString: url });
    const network = vi.fn(() => {
      throw new Error("Provider requests disabled in retirement test");
    });
    vi.stubGlobal("fetch", network);
    await client.connect();
    try {
      await systemDb.$transaction(async (tx) => {
        const prior = await tx.business.findMany({
          where: { ownershipVerifiedAt: null },
          select: { id: true },
        });
        const where = { id: { in: prior.map(({ id }) => id) } };
        await tx.business.updateMany({
          where,
          data: { ownershipVerifiedAt: due },
        });
        await tx.business.createMany({
          data: [businessId, secondBusinessId].map((id) => ({
            id,
            slug: id,
            name: "Retirement fixture",
            ownershipVerifiedAt: due,
          })),
        });
        await tx.business.updateMany({
          where,
          data: { ownershipVerifiedAt: null },
        });
      });
      // Simulate the schema immediately before the retirement migration.
      await client.query(
        'ALTER TABLE "SummarySchedule" DROP CONSTRAINT IF EXISTS "SummarySchedule_retired"; ALTER TABLE "AutomationJob" DROP CONSTRAINT "AutomationJob_summary_retired"',
      );
      const fixture = await scope(async () => {
        const owner = await db.user.create({
          data: {
            role: "OWNER",
            name: "Owner",
            email: `${businessId}@example.test`,
          },
        });
        const manager = await db.user.create({
          data: {
            role: "ADMIN",
            name: "Manager",
            email: `manager-${businessId}@example.test`,
          },
        });
        const schedules = [];
        const archives = [];
        const queued = [];
        for (const frequency of ["DAILY", "WEEKLY"]) {
          const schedule = await db.summarySchedule.create({
            data: {
              key: frequency.toLowerCase(),
              revision: 1,
              frequency,
              weekday: 1,
              time: "19:00",
              active: true,
              nextDate: "2026-12-09",
              nextDueAt: due,
              recipients: [owner.id],
              openDaysOnly: false,
              createdBy: owner.id,
            },
          });
          schedules.push(schedule);
          for (const status of ["PENDING", "RUNNING", "FAILED", "SUCCESS"]) {
            const job = await db.automationJob.create({
              data: {
                key: `${frequency}:${status}`,
                kind: "SUMMARY",
                scheduleId: schedule.id,
                status,
                dueAt: due,
                nextAttemptAt: due,
                attempts: status === "PENDING" ? 0 : 1,
                leaseToken: status === "RUNNING" ? randomUUID() : null,
                leaseUntil:
                  status === "RUNNING"
                    ? new Date(due.getTime() + 300000)
                    : null,
                completedAt: status === "SUCCESS" ? due : null,
              },
            });
            if (status !== "SUCCESS") {
              queued.push(job);
              continue;
            }
            const payload = {
              label: "Historical snapshot",
              generatedAt: due.toISOString(),
              today: "2026-12-09",
              timezone: schedule.timeZone,
              items: [],
              inventory: [],
              reports: [],
              schedule: {
                frequency,
                time: schedule.time,
                weekday: schedule.weekday,
                revision: 1,
                openDaysOnly: false,
              },
              reportingBoundaries: {
                start: "2026-12-01",
                endExclusive: "2026-12-09",
              },
            };
            const archive = await db.savedSummary.create({
              data: {
                jobId: job.id,
                scheduleId: schedule.id,
                generatedAt: due,
                periodStart:
                  frequency === "DAILY" ? "2026-12-08" : "2026-12-02",
                periodEnd: "2026-12-08",
                payload,
              },
            });
            await db.automationDelivery.create({
              data: {
                key: archive.id,
                userId: owner.id,
                summaryId: archive.id,
              },
            });
            archives.push({ archive, job });
          }
        }
        const email = await db.ownerEmailSetting.create({
          data: {
            id: "daily",
            active: false,
            recipients: [owner.id],
            nextDate: "2026-12-09",
            nextDueAt: due,
            updatedBy: owner.id,
          },
        });
        await db.workspaceJobSchedule.create({
          data: {
            businessId,
            kind: "REMINDERS",
            ...defaultTiming.REMINDERS,
            nextDueAt: due,
          },
        });
        await db.reminderPolicy.create({
          data: {
            kind: "MAINTENANCE",
            revision: 1,
            active: true,
            advanceDays: 0,
            escalationDays: 0,
            recipients: [manager.id],
            escalationRecipients: [],
            createdBy: owner.id,
          },
        });
        const equipment = await db.equipment.create({
          data: {
            name: "Preview analyzer",
            code: businessId,
            category: "ANALYZER",
          },
        });
        await db.maintenanceTicket.create({
          data: {
            equipmentId: equipment.id,
            title: "Preview maintenance",
            description: "",
            priority: "NORMAL",
            targetDate: "2026-12-09",
            dueAt: due,
            reportedBy: owner.id,
          },
        });
        return { owner, manager, schedules, queued, archives, email };
      });

      const second = await runInBusiness(secondBusinessId, async () => {
        const owner = await db.user.create({
          data: {
            role: "OWNER",
            name: "Second owner",
            email: `${secondBusinessId}@example.test`,
          },
        });
        const schedule = await db.summarySchedule.create({
          data: {
            key: "daily",
            revision: 1,
            frequency: "DAILY",
            weekday: 1,
            time: "19:00",
            active: true,
            nextDate: "2026-12-09",
            nextDueAt: due,
            openDaysOnly: false,
            createdBy: owner.id,
          },
        });
        const job = await db.automationJob.create({
          data: {
            key: "second-workspace",
            kind: "SUMMARY",
            scheduleId: schedule.id,
            status: "PENDING",
            dueAt: due,
            nextAttemptAt: due,
          },
        });
        return { owner, schedule, job };
      });
      await client.query(migration);
      await client.query(migration);
      await runInBusiness(secondBusinessId, async () => {
        expect(
          await db.summarySchedule.findUnique({
            where: { id: second.schedule.id },
          }),
        ).toMatchObject({ active: false, nextDueAt: null });
        expect(
          await db.automationJob.findUnique({ where: { id: second.job.id } }),
        ).toMatchObject({ status: "SUPERSEDED" });
        await expect(
          summaryDetail(second.owner.id, fixture.archives[0].archive.id),
        ).rejects.toThrow(/does not exist/i);
      });
      await scope(async () => {
        for (const schedule of fixture.schedules) {
          expect(
            await db.summarySchedule.findUnique({ where: { id: schedule.id } }),
          ).toEqual({ ...schedule, active: false, nextDueAt: null });
          await expect(
            db.summarySchedule.update({
              where: { id: schedule.id },
              data: { active: true },
            }),
          ).rejects.toThrow();
        }
        for (const job of fixture.queued) {
          expect(
            await db.automationJob.findUnique({ where: { id: job.id } }),
          ).toMatchObject({
            status: "SUPERSEDED",
            leaseToken: null,
            leaseUntil: null,
          });
          await expect(
            retryAutomationJob(fixture.owner.id, { id: job.id }),
          ).rejects.toThrow();
          if (job.status === "RUNNING") await processAutomation(job, due);
        }
        await expect(
          db.automationJob.update({
            where: { id: fixture.queued[0].id },
            data: { status: "PENDING" },
          }),
        ).rejects.toThrow();
        await enqueueAutomation(due);
        await runAutomationQueue(due);
        await runAutomation(due);
        expect(await db.savedSummary.count()).toBe(2);
        expect(await db.ownerEmailSetting.findFirst()).toEqual(fixture.email);
      });
      await dispatchDueJobs(due, hourlyRunnerKind);
      await dispatchDueJobs(
        new Date(due.getTime() + 3600000),
        hourlyRunnerKind,
      );
      await scope(async () => {
        expect(
          await db.actionReminder.count({
            where: { kind: "MAINTENANCE", resolvedAt: null },
          }),
        ).toBe(1);
        expect(await db.savedSummary.count()).toBe(2);
        expect(
          await db.automationJob.count({ where: { kind: "SUMMARY" } }),
        ).toBe(8);
        expect(await summaryArchive(fixture.owner.id)).toHaveLength(2);
        await expect(summaryArchive(fixture.manager.id)).rejects.toThrow(
          /permission/i,
        );
        for (const { archive, job } of fixture.archives) {
          expect(await summaryDetail(fixture.owner.id, archive.id)).toEqual(
            archive,
          );
          expect(parseSnapshot(archive.payload).success).toBe(true);
          expect(
            await db.automationJob.findUnique({ where: { id: job.id } }),
          ).toEqual(job);
          expect(
            await db.automationDelivery.count({
              where: { summaryId: archive.id, status: "DELIVERED" },
            }),
          ).toBe(1);
          await expect(
            summaryDetail(fixture.manager.id, archive.id),
          ).rejects.toThrow(/permission/i);
        }
      });
      expect(network).not.toHaveBeenCalled();
    } finally {
      // Leave the constraints in place, including if an assertion failed before migration.
      await client.query(migration);
      await client.end();
      vi.unstubAllGlobals();
      await systemDb.$transaction(async (tx) => {
        const businessIds = { in: [businessId, secondBusinessId] };
        await tx.automationDelivery.deleteMany({
          where: { businessId: businessIds },
        });
        await tx.savedSummary.deleteMany({
          where: { businessId: businessIds },
        });
        await tx.automationJob.deleteMany({
          where: { businessId: businessIds },
        });
        await tx.actionReminder.deleteMany({
          where: { businessId: businessIds },
        });
        await tx.summarySchedule.deleteMany({
          where: { businessId: businessIds },
        });
        await tx.reminderPolicy.deleteMany({
          where: { businessId: businessIds },
        });
        await tx.maintenanceTicket.deleteMany({
          where: { businessId: businessIds },
        });
        await tx.equipment.deleteMany({ where: { businessId: businessIds } });
        await tx.workspaceJobRun.deleteMany({
          where: { businessId: businessIds },
        });
        await tx.workspaceJobSchedule.deleteMany({
          where: { businessId: businessIds },
        });
        await tx.ownerEmailSetting.deleteMany({
          where: { businessId: businessIds },
        });
        await tx.auditLog.deleteMany({ where: { businessId: businessIds } });
        await tx.user.deleteMany({ where: { businessId: businessIds } });
        await tx.business.deleteMany({ where: { id: businessIds } });
      });
    }
  },
  30000,
);
