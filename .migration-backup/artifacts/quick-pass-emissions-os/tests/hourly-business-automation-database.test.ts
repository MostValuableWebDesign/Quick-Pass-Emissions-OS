import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { systemDb } from "@/lib/system-db";
import { db } from "@/lib/db";
import { runInBusiness } from "@/lib/tenancy/scope";
import { hourlyRunnerKind } from "@/modules/automation/hourly-timing";
import { hourlyRunnerState } from "@/modules/automation/hourly-runner-state";
import { saveSchedule, setSummaryScheduleEnabled } from "@/modules/automation/service";
import { dispatchDueJobs } from "@/modules/schedules/dispatcher";
import { scheduleOverview } from "@/modules/schedules/overview";
import { defaultTiming, saveWorkspaceSchedule } from "@/modules/schedules/workspace";

const url = process.env.TEST_DATABASE_URL;

it.skipIf(!url)(
  "reconciles one reminder and summary per due occurrence with catch-up and isolated runner scope",
  async () => {
    if (!new URL(url!).pathname.endsWith("_test") || process.env.DATABASE_URL !== url)
      throw new Error("Use the isolated scheduling test database.");
    const businessId = randomUUID();
    const due = new Date("2026-12-10T00:00Z");
    await systemDb.$transaction(async (tx) => {
      const prior = await tx.business.findMany({
        where: { ownershipVerifiedAt: null },
        select: { id: true },
      });
      const ids = prior.map(({ id }) => id);
      await tx.business.updateMany({
        where: { id: { in: ids } },
        data: { ownershipVerifiedAt: due },
      });
      await tx.business.create({
        data: {
          id: businessId,
          slug: businessId,
          name: "Hourly fixture workspace",
          ownershipVerifiedAt: due,
        },
      });
      await tx.business.updateMany({
        where: { id: { in: ids } },
        data: { ownershipVerifiedAt: null },
      });
    });
    const inWorkspace = <T>(fn: () => Promise<T>) => runInBusiness(businessId, fn);
    const fetch = vi.fn(() => {
      throw new Error("Unexpected provider request from hourly job");
    });
    vi.stubGlobal("fetch", fetch);
    try {
      const { owner, manager, daily } = await inWorkspace(async () => {
        const owner = await db.user.create({
          data: { role: "OWNER", name: "Hourly Owner", email: `${businessId}@example.test` },
        });
        const manager = await db.user.create({
          data: {
            role: "ADMIN",
            name: "Hourly Manager",
            email: `manager-${businessId}@example.test`,
          },
        });
        const daily = await db.summarySchedule.create({
          data: {
            key: "daily",
            revision: 1,
            frequency: "DAILY",
            weekday: 1,
            time: "19:00",
            nextDate: "2026-12-09",
            nextDueAt: due,
            openDaysOnly: false,
            recipients: [owner.id],
            createdBy: owner.id,
          },
        });
        await db.workspaceJobSchedule.createMany({
          data: [
            {
              businessId,
              kind: "REMINDERS",
              ...defaultTiming.REMINDERS,
              nextDueAt: due,
            },
            { businessId, kind: "STAFFING", ...defaultTiming.STAFFING, nextDueAt: due },
          ],
        });
        await db.ownerEmailSetting.create({
          data: {
            id: "daily",
            active: false,
            recipients: [owner.id],
            nextDate: "2026-12-09",
            nextDueAt: due,
            updatedBy: owner.id,
          },
        });
        await db.certificateAlertSchedule.create({
          data: {
            id: "certificate-alerts",
            enabled: false,
            intervalHours: 1,
            nextDueAt: due,
            updatedBy: owner.id,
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
          data: { name: "Preview analyzer", code: businessId, category: "ANALYZER" },
        });
        await db.maintenanceTicket.create({
          data: {
            equipmentId: equipment.id,
            title: "Preview maintenance",
            description: "",
            priority: "NORMAL",
            targetDate: "2026-12-09",
            dueAt: new Date("2026-12-10T02:00Z"),
            reportedBy: owner.id,
          },
        });
        return { owner, manager, daily };
      });
      const migration = await readFile(
        new URL(
          "../prisma/migrations/202612100200_only_hourly_business_schedules/migration.sql",
          import.meta.url,
        ),
        "utf8",
      );
      await systemDb.$transaction(async (tx) => {
        // Replay the migration on legacy values in the disposable database.
        await tx.$executeRaw`ALTER TABLE "SummarySchedule" DROP CONSTRAINT "SummarySchedule_active_whole_hour"`;
        await tx.$executeRaw`ALTER TABLE "WorkspaceJobSchedule" DROP CONSTRAINT "WorkspaceJobSchedule_reminders_hourly"`;
        await tx.summarySchedule.update({ where: { id: daily.id }, data: { time: "18:30" } });
        await tx.workspaceJobSchedule.update({
          where: { businessId_kind: { businessId, kind: "REMINDERS" } },
          data: { intervalMinutes: 30 },
        });
        for (const statement of migration
          .split(";")
          .map((sql) => sql.trim())
          .filter(Boolean))
          await tx.$executeRawUnsafe(statement);
        expect(await tx.summarySchedule.findUnique({ where: { id: daily.id } })).toMatchObject({
          time: "19:00",
          nextDate: "2026-12-09",
          nextDueAt: null,
          recipients: [owner.id],
        });
      });
      const get = () =>
        inWorkspace(async () => ({
          reminders: await db.actionReminder.findMany(),
          summaries: await db.savedSummary.findMany({ orderBy: { periodStart: "asc" } }),
          deliveries: await db.automationDelivery.findMany(),
        }));
      expect(
        hourlyRunnerState(
          (await inWorkspace(() => scheduleOverview(owner.id, due))).hourlyAutomation,
        ).kind,
      ).toBe("unverified");
      await dispatchDueJobs(new Date("2026-12-09T23:59Z"), hourlyRunnerKind);
      expect(await get()).toEqual({ reminders: [], summaries: [], deliveries: [] });

      const overlapping = await Promise.all([
        dispatchDueJobs(due, hourlyRunnerKind),
        dispatchDueJobs(due, hourlyRunnerKind),
      ]);
      expect(
        overlapping.flatMap(({ results }) => results).filter(({ status }) => status === "FAILED"),
      ).toHaveLength(0);
      await dispatchDueJobs(new Date("2026-12-10T00:15Z"), hourlyRunnerKind);
      const initial = await get();
      expect(initial.reminders).toMatchObject([{ userId: manager.id, kind: "MAINTENANCE" }]);
      expect(initial.summaries).toMatchObject([
        {
          scheduleId: daily.id,
          periodStart: "2026-12-08",
          payload: {
            scheduledOccurrence: due.toISOString(),
            hourlyPickup: due.toISOString(),
            timezone: "America/New_York",
          },
        },
      ]);
      expect(initial.deliveries).toHaveLength(2);
      expect(initial.deliveries.find(({ summaryId }) => summaryId)?.userId).toBe(owner.id);
      const overview = await inWorkspace(() =>
        scheduleOverview(owner.id, new Date("2026-12-10T00:16Z")),
      );
      expect(hourlyRunnerState(overview.hourlyAutomation).kind).toBe("scheduled");
      expect(overview.hourlyAutomation.lastSuccess?.completedAt).toBeGreaterThanOrEqual(
        due.getTime(),
      );
      expect(overview.schedules.find(({ kind }) => kind === "REMINDERS")?.intervalMinutes).toBe(60);
      expect(
        hourlyRunnerState(
          (await inWorkspace(() => scheduleOverview(owner.id, new Date("2026-12-10T03:00Z"))))
            .hourlyAutomation,
        ).kind,
      ).toBe("waiting");

      const delayed = new Date("2026-12-11T01:23Z");
      await dispatchDueJobs(delayed, hourlyRunnerKind);
      await dispatchDueJobs(delayed, hourlyRunnerKind);
      expect((await get()).summaries.map(({ periodStart }) => periodStart)).toEqual([
        "2026-12-08",
        "2026-12-09",
      ]);
      expect(
        await inWorkspace(() =>
          db.workspaceJobRun.count({
            where: { kind: "REMINDERS", status: "SUCCESS" },
          }),
        ),
      ).toBe(2);
      expect(
        await inWorkspace(() => db.workspaceJobRun.count({ where: { kind: "STAFFING" } })),
      ).toBe(0);
      expect(await inWorkspace(() => db.ownerEmailReport.count())).toBe(0);
      expect(await inWorkspace(() => db.ownerEmailSetting.findFirst())).toMatchObject({
        active: false,
        nextDueAt: due,
      });
      expect(await inWorkspace(() => db.certificateAlertSchedule.findFirst())).toMatchObject({
        enabled: false,
        nextDueAt: due,
      });
      expect(fetch).not.toHaveBeenCalled();
      await expect(
        systemDb.$transaction(async (tx) => {
          const primary = await tx.summarySchedule.findFirst({
            where: { businessId: "quick-pass", key: "daily", active: true },
          });
          const duplicate =
            primary ??
            (await tx.summarySchedule.create({
              data: {
                businessId: "quick-pass",
                key: "daily",
                revision: 1000,
                frequency: "DAILY",
                time: "10:00",
                nextDate: "2090-01-01",
                openDaysOnly: false,
                createdBy: "preview",
              },
            }));
          if (!primary) await tx.summarySchedule.delete({ where: { id: duplicate.id } });
          return duplicate.active;
        }),
      ).resolves.toBe(true);

      const dailyStatus = { key: "daily", revision: daily.revision, enabled: false };
      await expect(
        inWorkspace(() => setSummaryScheduleEnabled(manager.id, dailyStatus, delayed)),
      ).rejects.toThrow(/permission/i);
      expect(
        await inWorkspace(() => setSummaryScheduleEnabled(owner.id, dailyStatus, delayed)),
      ).toMatchObject({ active: false, nextDueAt: null, time: "19:00", recipients: [owner.id] });

      const reminderStatus = {
        ...defaultTiming.REMINDERS,
        kind: "REMINDERS",
        version: 0,
        enabled: false,
      };
      const paused = await inWorkspace(() =>
        saveWorkspaceSchedule(owner.id, reminderStatus, delayed),
      );
      expect(paused).toMatchObject({ enabled: false, nextDueAt: null, intervalMinutes: 60 });
      await dispatchDueJobs(new Date("2026-12-12T00:00Z"), hourlyRunnerKind);
      expect((await get()).summaries).toHaveLength(2);
      expect(
        await inWorkspace(() => db.workspaceJobRun.count({ where: { kind: "REMINDERS" } })),
      ).toBe(2);

      const resume = new Date("2026-12-12T00:15Z");
      expect(
        await inWorkspace(() =>
          setSummaryScheduleEnabled(owner.id, { ...dailyStatus, enabled: true }, resume),
        ),
      ).toMatchObject({ active: true, nextDueAt: new Date("2026-12-13T00:00Z"), time: "19:00" });
      expect(
        await inWorkspace(() =>
          saveWorkspaceSchedule(
            owner.id,
            { ...reminderStatus, enabled: true, version: paused.version },
            resume,
          ),
        ),
      ).toMatchObject({
        enabled: true,
        nextDueAt: new Date("2026-12-12T01:00Z"),
        intervalMinutes: 60,
      });
      await dispatchDueJobs(new Date("2026-12-13T00:00Z"), hourlyRunnerKind);
      expect((await get()).summaries.map(({ periodStart }) => periodStart)).toEqual([
        "2026-12-08",
        "2026-12-09",
        "2026-12-11",
      ]);

      const settings = {
        key: "weekly",
        frequency: "WEEKLY",
        weekday: 4,
        weekdays: [4, 6],
        time: "20:00",
        timeZone: "America/Los_Angeles",
        openDaysOnly: false,
        active: true,
        revision: 0,
      };
      await expect(inWorkspace(() => saveSchedule(manager.id, settings, delayed))).rejects.toThrow(
        /permission/i,
      );
      await expect(
        inWorkspace(() => saveSchedule(owner.id, { ...settings, time: "20:30" }, delayed)),
      ).rejects.toThrow(/whole-hour/i);
      expect(await inWorkspace(() => saveSchedule(owner.id, settings, delayed))).toMatchObject({
        time: "20:00",
        timeZone: "America/Los_Angeles",
        weekdays: [4, 6],
        nextDueAt: new Date("2026-12-11T04:00Z"),
      });
    } finally {
      vi.unstubAllGlobals();
      await systemDb.$transaction(async (tx) => {
        await tx.automationDelivery.deleteMany({ where: { businessId } });
        await tx.savedSummary.deleteMany({ where: { businessId } });
        await tx.automationJob.deleteMany({ where: { businessId } });
        await tx.actionReminder.deleteMany({ where: { businessId } });
        await tx.summarySchedule.deleteMany({ where: { businessId } });
        await tx.reminderPolicy.deleteMany({ where: { businessId } });
        await tx.maintenanceTicket.deleteMany({ where: { businessId } });
        await tx.equipment.deleteMany({ where: { businessId } });
        await tx.workspaceJobRun.deleteMany({ where: { businessId } });
        await tx.workspaceJobSchedule.deleteMany({ where: { businessId } });
        await tx.ownerEmailSetting.deleteMany({ where: { businessId } });
        await tx.certificateAlertSchedule.deleteMany({ where: { businessId } });
        await tx.auditLog.deleteMany({ where: { businessId } });
        await tx.user.deleteMany({ where: { businessId } });
        await tx.business.delete({ where: { id: businessId } });
      });
    }
  },
  30000,
);
