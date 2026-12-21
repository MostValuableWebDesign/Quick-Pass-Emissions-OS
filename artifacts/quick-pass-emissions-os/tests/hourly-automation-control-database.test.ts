import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { systemDb } from "@/lib/system-db";
import { readAsActor } from "@/lib/read-as-actor";
import { currentBusinessId, runInBusiness } from "@/lib/tenancy/scope";
import {
  readHourlyRunnerFrom,
  setHourlyAutomationEnabled,
} from "@/modules/automation/hourly-control";
import { hourlyRunnerState } from "@/modules/automation/hourly-runner-state";
import { hourlyRunnerKind } from "@/modules/automation/hourly-timing";
import * as queue from "@/modules/automation/jobs";
import { reconcileReminders } from "@/modules/automation/reminders";
import { dispatchWorkspaceJob } from "@/modules/schedules/dispatch-workspace";
import { dispatchDueJobs } from "@/modules/schedules/dispatcher";
import { defaultTiming } from "@/modules/schedules/workspace";

vi.mock("@/modules/georgia-brief/service", async (original) => ({
  ...(await original<typeof import("@/modules/georgia-brief/service")>()),
  runWeeklyBriefJob: async () => ({ status: "not-due" }),
}));

const url = process.env.TEST_DATABASE_URL;
const iso = (day: string, time: string) => new Date(`2026-12-${day}T${time}Z`);

it.skipIf(!url)(
  "gates hourly work in one workspace across the dispatcher, queues and direct reconciliation",
  async () => {
    if (!new URL(url!).pathname.endsWith("_test") || process.env.DATABASE_URL !== url)
      throw new Error("Use the disposable scheduling test database.");
    const first = randomUUID(),
      second = randomUUID();
    const due = iso("09", "23:00");
    const scope = <T>(fn: () => Promise<T>) => runInBusiness(first, fn);
    await systemDb.$transaction(async (tx) => {
      const unverified = await tx.business.findMany({
        where: { ownershipVerifiedAt: null },
        select: { id: true },
      });
      const where = { id: { in: unverified.map(({ id }) => id) } };
      await tx.business.updateMany({
        where,
        data: { ownershipVerifiedAt: due },
      });
      await tx.business.createMany({
        data: [first, second].map((id) => ({
          id,
          slug: id,
          name: "Disposable automation workspace",
          ownershipVerifiedAt: due,
        })),
      });
      await tx.business.updateMany({
        where,
        data: { ownershipVerifiedAt: null },
      });
    });

    const network = vi.fn(() => {
      throw new Error("Network is disabled for this scheduler test.");
    });
    vi.stubGlobal("fetch", network);
    try {
      const ownerIn = (businessId: string) =>
        runInBusiness(businessId, async () => {
          const owner = await db.user.create({
            data: {
              role: "OWNER",
              name: "Fixture owner",
              email: `${businessId}@example.test`,
            },
          });
          await db.summarySchedule.create({
            data: {
              key: "daily",
              frequency: "DAILY",
              time: "18:00",
              revision: 1,
              nextDate: "2026-12-09",
              active: false,
              openDaysOnly: false,
              recipients: [owner.id],
              createdBy: owner.id,
            },
          });
          return owner;
        });
      const [owner] = await Promise.all([ownerIn(first), ownerIn(second)]);
      const { manager, reminders } = await scope(async () => {
        const manager = await db.user.create({
          data: {
            role: "ADMIN",
            name: "Fixture manager",
            email: `manager-${first}@example.test`,
          },
        });
        await db.summarySchedule.create({
          data: {
            key: "weekly",
            frequency: "WEEKLY",
            time: "19:00",
            revision: 1,
            weekday: 3,
            weekdays: [3, 6],
            timeZone: "America/Chicago",
            nextDate: "2026-12-09",
            active: false,
            openDaysOnly: false,
            recipients: [owner.id],
            createdBy: owner.id,
          },
        });
        const reminders = await db.workspaceJobSchedule.create({
          data: {
            businessId: first,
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
            escalationRecipients: [manager.id],
            createdBy: owner.id,
          },
        });
        const equipment = await db.equipment.create({
          data: { name: "Fixture analyzer", code: first, category: "ANALYZER" },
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
        return { manager, reminders };
      });

      const status = (now: Date) =>
        scope(() => readAsActor(owner.id, ["OWNER"], (tx) => readHourlyRunnerFrom(tx, now)));
      const products = () =>
        scope(async () => ({
          reminders: await db.actionReminder.count(),
          summaries: await db.savedSummary.findMany({
            select: { periodStart: true },
          }),
        }));
      expect(hourlyRunnerState(await status(iso("09", "22:40"))).kind).toBe("unverified");
      await dispatchDueJobs(iso("09", "22:45"), hourlyRunnerKind);
      expect(await products()).toEqual({ reminders: 0, summaries: [] });
      const quiet = await status(iso("09", "22:46"));
      expect(hourlyRunnerState(quiet)).toMatchObject({
        kind: "scheduled",
        minutes: 14,
      });
      expect(quiet.lastSuccess?.slot).toBe(iso("09", "22:00").getTime());

      await scope(() => queue.enqueueAutomation(due));
      const acquired = await scope(() => queue.claimAutomation(due));
      expect(acquired).not.toBeNull();

      const pause = { enabled: false, version: quiet.version };
      await expect(scope(() => setHourlyAutomationEnabled(manager.id, pause, due))).rejects.toThrow(
        /permission/i,
      );
      await scope(() => setHourlyAutomationEnabled(owner.id, pause, due));
      const paused = await status(iso("09", "23:03"));
      expect(hourlyRunnerState(paused).kind).toBe("paused");
      expect(paused.lastSuccess).toEqual(quiet.lastSuccess);

      const off = iso("09", "23:05");
      await scope(() => queue.processAutomation(acquired!, off));
      expect(await scope(() => queue.runAutomationQueue(off))).toEqual({
        completed: 0,
        failed: 0,
      });
      expect(await dispatchWorkspaceJob(reminders, off)).toBeNull();
      await scope(() => db.$transaction((tx) => reconcileReminders(tx, off)));
      await dispatchDueJobs(off);
      await dispatchDueJobs(iso("10", "23:00"), hourlyRunnerKind);
      expect(await products()).toEqual({ reminders: 0, summaries: [] });
      expect(
        await scope(() => db.automationJob.findUnique({ where: { id: acquired!.id } })),
      ).toMatchObject({ status: "SUPERSEDED" });
      expect(await runInBusiness(second, () => db.savedSummary.count())).toBe(0);
      expect(
        await runInBusiness(second, () =>
          db.workspaceJobRun.count({
            where: { kind: hourlyRunnerKind, status: "SUCCESS" },
          }),
        ),
      ).toBeGreaterThan(0);
      expect(
        await scope(() => db.workspaceJobRun.count({ where: { kind: "OPERATIONS" } })),
      ).toBeGreaterThan(0);

      const resume = iso("12", "22:25");
      const resumeInput = { enabled: true, version: paused.version };
      await scope(() => setHourlyAutomationEnabled(owner.id, resumeInput, resume));
      await expect(
        scope(() => setHourlyAutomationEnabled(owner.id, pause, resume)),
      ).rejects.toThrow(/changed/i);
      expect(hourlyRunnerState(await status(resume))).toMatchObject({
        kind: "scheduled",
        expected: iso("12", "23:00").getTime(),
      });
      expect(
        await scope(() => db.summarySchedule.findFirst({ where: { key: "weekly" } })),
      ).toMatchObject({
        active: false,
        time: "19:00",
        timeZone: "America/Chicago",
        weekdays: [3, 6],
        recipients: [owner.id],
      });
      await dispatchDueJobs(iso("12", "22:59"), hourlyRunnerKind);
      expect(await products()).toEqual({ reminders: 0, summaries: [] });

      // Hold this workspace's reminder claim so its runner records a start before doing work.
      let unlock!: () => void;
      let locked!: () => void;
      const gate = new Promise<void>((resolve) => (unlock = resolve));
      const ready = new Promise<void>((resolve) => (locked = resolve));
      const lock = systemDb.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`schedule:${first}:REMINDERS`}, 0))`;
          locked();
          await gate;
        },
        { timeout: 10_000 },
      );
      await ready;
      const scheduled = iso("12", "23:00");
      const checking = dispatchDueJobs(scheduled, hourlyRunnerKind);
      try {
        await expect
          .poll(async () => hourlyRunnerState(await status(iso("12", "23:01"))).kind)
          .toBe("checking");
      } finally {
        unlock();
        await Promise.all([lock, checking]);
      }
      await dispatchDueJobs(iso("12", "23:05"));
      expect(await products()).toEqual({
        reminders: 1,
        summaries: [],
      });
      expect(
        await scope(() =>
          db.workspaceJobRun.count({
            where: { kind: hourlyRunnerKind, dueAt: scheduled },
          }),
        ),
      ).toBe(1);

      const runQueue = queue.runAutomationQueue;
      const fail = vi
        .spyOn(queue, "runAutomationQueue")
        .mockImplementation(async (now, reminders) => {
          if ((await currentBusinessId()) === first) throw new Error("Synthetic queue failure");
          return runQueue(now, reminders);
        });
      try {
        // Invoke the shared dispatcher only in the disposable environment.
        await dispatchDueJobs(iso("13", "00:00"));
        expect(hourlyRunnerState(await status(iso("13", "00:01"))).kind).toBe("failed");
        expect((await status(iso("13", "00:01"))).lastSuccess?.slot).toBe(scheduled.getTime());
      } finally {
        fail.mockRestore();
      }
      expect(network).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      const businessId = { in: [first, second] };
      await systemDb.$transaction(async (tx) => {
        await tx.automationDelivery.deleteMany({ where: { businessId } });
        await tx.notification.deleteMany({ where: { businessId } });
        await tx.savedSummary.deleteMany({ where: { businessId } });
        await tx.automationJob.deleteMany({ where: { businessId } });
        await tx.actionReminder.deleteMany({ where: { businessId } });
        await tx.summarySchedule.deleteMany({ where: { businessId } });
        await tx.reminderPolicy.deleteMany({ where: { businessId } });
        await tx.maintenanceTicket.deleteMany({ where: { businessId } });
        await tx.equipment.deleteMany({ where: { businessId } });
        await tx.jobRun.deleteMany({ where: { businessId } });
        await tx.workspaceJobRun.deleteMany({ where: { businessId } });
        await tx.workspaceJobSchedule.deleteMany({ where: { businessId } });
        await tx.monthlyInvoiceSchedule.deleteMany({ where: { businessId } });
        await tx.auditLog.deleteMany({ where: { businessId } });
        await tx.user.deleteMany({ where: { businessId } });
        await tx.business.deleteMany({ where: { id: businessId } });
      });
    }
  },
  35_000,
);
