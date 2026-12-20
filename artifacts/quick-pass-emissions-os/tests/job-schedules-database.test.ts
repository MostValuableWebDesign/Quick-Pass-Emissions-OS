import { Client } from "pg";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, systemDb } from "@/lib/db";
import { runInBusiness } from "@/lib/tenancy/scope";
import { saveWorkspaceSchedule } from "@/modules/schedules/workspace";
import { dispatchWorkspaceJob } from "@/modules/schedules/dispatch-workspace";
import { mutatePersonalWorkspace, runPersonalSummaries } from "@/modules/personal/service";

const url = process.env.TEST_DATABASE_URL;
const at = new Date("2026-12-08T18:22:00Z");
const save = {
  kind: "REMINDERS",
  enabled: true,
  time: "00:00",
  weekdays: [1],
  intervalMinutes: 60,
  businessDay: 1,
  version: 0,
};

describe.skipIf(!url)("workspace job schedules in isolated PostgreSQL", () => {
  let first: string, second: string, owner: string, manager: string, secondOwner: string;
  beforeAll(async () => {
    if (!new URL(url!).pathname.endsWith("_test") || process.env.DATABASE_URL !== url)
      throw new Error("Use the isolated scheduling test database.");
    [first, second] = await systemDb.$transaction(async (tx) => {
      // Unrelated suites can leave an intentionally unverified synthetic business.
      // Restore those fixture flags before releasing this disposable transaction.
      const prior = await tx.business.findMany({
        where: { ownershipVerifiedAt: null },
        select: { id: true },
      });
      const ids = prior.map(({ id }) => id);
      await tx.business.updateMany({
        where: { id: { in: ids } },
        data: { ownershipVerifiedAt: at },
      });
      const created = [randomUUID(), randomUUID()];
      for (const id of created) {
        await tx.business.create({
          data: { id, slug: id, name: "Synthetic scheduling workspace", ownershipVerifiedAt: at },
        });
      }
      await tx.business.updateMany({
        where: { id: { in: ids } },
        data: { ownershipVerifiedAt: null },
      });
      return created;
    });
    async function actor(businessId: string, role: "OWNER" | "ADMIN") {
      return runInBusiness(
        businessId,
        async () =>
          (
            await db.user.create({
              data: { name: "Schedule fixture", email: `${randomUUID()}@example.test`, role },
            })
          ).id,
      );
    }
    owner = await actor(first, "OWNER");
    manager = await actor(first, "ADMIN");
    secondOwner = await actor(second, "OWNER");
  });

  afterAll(async () => {
    const businessId = { in: [first, second].filter(Boolean) };
    await systemDb.$transaction(async (tx) => {
      await tx.workspaceJobRun.deleteMany({ where: { businessId } });
      await tx.workspaceJobSchedule.deleteMany({ where: { businessId } });
      await tx.personalSummaryRunner.deleteMany({ where: { businessId } });
      await tx.personalSummarySchedule.deleteMany({ where: { businessId } });
      await tx.personalSummary.deleteMany({ where: { businessId } });
      await tx.certificateAlertSchedule.deleteMany({ where: { businessId } });
      await tx.auditLog.deleteMany({ where: { businessId } });
      await tx.station.deleteMany({ where: { businessId } });
      await tx.user.deleteMany({ where: { businessId } });
      await tx.business.deleteMany({ where: { id: businessId } });
    });
  });

  it("enforces roles and tenant boundaries, and persists pause and resume", async () => {
    await expect(
      runInBusiness(first, () => saveWorkspaceSchedule(secondOwner, save, at)),
    ).rejects.toThrow(/permission/i);
    await expect(
      runInBusiness(first, () => saveWorkspaceSchedule(manager, save, at)),
    ).rejects.toThrow(/permission/i);
    const row = await runInBusiness(first, () => saveWorkspaceSchedule(owner, save, at));
    expect(row.nextDueAt?.toISOString()).toBe("2026-12-08T19:00:00.000Z");
    expect(await runInBusiness(second, () => db.workspaceJobSchedule.findMany())).toEqual([]);
    const paused = await runInBusiness(first, () =>
      saveWorkspaceSchedule(owner, { ...save, version: row.version, enabled: false }, at),
    );
    expect(paused.nextDueAt).toBeNull();
    expect(await dispatchWorkspaceJob(row, row.nextDueAt!)).toBeNull();
    const resumed = await runInBusiness(first, () =>
      saveWorkspaceSchedule(owner, { ...save, version: paused.version }, at),
    );
    const due = resumed.nextDueAt!;
    const found = await Promise.all([
      dispatchWorkspaceJob(resumed, due),
      dispatchWorkspaceJob(resumed, due),
    ]);
    expect(found.filter(Boolean)).toHaveLength(1);
    expect(found.find(Boolean)).toMatchObject({
      status: "SKIPPED",
      detail: "No active reminder rules.",
    });
    expect(await runInBusiness(first, () => db.workspaceJobRun.findMany())).toHaveLength(1);
  });

  it("notifies a sleeping dispatcher when an owner saves an earlier time", async () => {
    const listener = new Client({ connectionString: url });
    await listener.connect();
    try {
      await listener.query("LISTEN emissions_schedule_changed");
      const notice = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Schedule-change notification did not arrive.")),
          2_000,
        );
        listener.once("notification", ({ channel }) => {
          clearTimeout(timer);
          resolve(channel);
        });
      });
      const previous = await runInBusiness(first, () =>
        db.workspaceJobSchedule.findUniqueOrThrow({
          where: { businessId_kind: { businessId: first, kind: "REMINDERS" } },
        }),
      );
      const earlier = await runInBusiness(first, () =>
        saveWorkspaceSchedule(owner, { ...save, version: previous.version }, at),
      );
      expect(earlier.nextDueAt!.getTime()).toBeLessThan(previous.nextDueAt!.getTime());
      expect(await notice).toBe("emissions_schedule_changed");
    } finally {
      await listener.end();
    }
  });

  it("does not contact an inactive certificate station", async () => {
    const { dispatchDueJobs } = await import("@/modules/schedules/dispatcher");
    const stationId = randomUUID();
    await systemDb.station.create({
      data: {
        id: stationId,
        businessId: second,
        name: "Inactive fixture",
        stationHash: stationId,
        certificatePortal: true,
        active: false,
      },
    });
    await runInBusiness(second, () =>
      db.certificateAlertSchedule.create({
        data: {
          id: "certificate-alerts",
          enabled: true,
          intervalHours: 1,
          stationId,
          nextDueAt: at,
          updatedBy: secondOwner,
        },
      }),
    );
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    try {
      await dispatchDueJobs(at, "CERTIFICATES");
      expect(fetch).not.toHaveBeenCalled();
      expect(
        await runInBusiness(second, () => db.certificateAlertSchedule.findFirst()),
      ).toMatchObject({
        lastError: "No active certificate station.",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps personal schedules private and generates only after the saved minute", async () => {
    await runInBusiness(first, () =>
      mutatePersonalWorkspace(manager, {
        op: "schedule.save",
        firstDate: "2026-12-01",
        intervalDays: 7,
        time: "13:37",
        enabled: true,
      }),
    );
    expect(
      await runInBusiness(first, () =>
        db.personalSummarySchedule.findUnique({ where: { userId: owner } }),
      ),
    ).toBeNull();
    expect(
      (await runInBusiness(first, () => runPersonalSummaries(new Date("2026-12-08T18:36Z"))))
        .generated,
    ).toBe(0);
    expect(
      (await runInBusiness(first, () => runPersonalSummaries(new Date("2026-12-08T18:37Z"))))
        .generated,
    ).toBe(1);
    expect(
      (await runInBusiness(first, () => runPersonalSummaries(new Date("2026-12-08T18:37Z"))))
        .generated,
    ).toBe(0);
    expect(await runInBusiness(second, () => db.personalSummary.count())).toBe(0);
  });

  it("pauses and resumes a personal summary without changing its saved cadence", async () => {
    await runInBusiness(first, () =>
      mutatePersonalWorkspace(owner, {
        op: "schedule.save",
        firstDate: "2026-12-01",
        intervalDays: 7,
        time: "14:22",
        enabled: true,
      }),
    );
    const before = await runInBusiness(first, () =>
      db.personalSummarySchedule.findUniqueOrThrow({ where: { userId: owner } }),
    );
    await runInBusiness(first, () =>
      mutatePersonalWorkspace(owner, { op: "schedule.toggle", enabled: false }),
    );
    const paused = await runInBusiness(first, () =>
      db.personalSummarySchedule.findUniqueOrThrow({ where: { userId: owner } }),
    );
    expect(paused).toMatchObject({
      enabled: false,
      firstDate: before.firstDate,
      nextDate: before.nextDate,
      intervalDays: before.intervalDays,
      time: before.time,
      nextDueAt: null,
    });
    await runInBusiness(first, () =>
      mutatePersonalWorkspace(owner, { op: "schedule.toggle", enabled: true }),
    );
    const resumed = await runInBusiness(first, () =>
      db.personalSummarySchedule.findUniqueOrThrow({ where: { userId: owner } }),
    );
    expect(resumed).toMatchObject({
      enabled: true,
      firstDate: before.firstDate,
      nextDate: before.nextDate,
      intervalDays: before.intervalDays,
      time: before.time,
    });
    expect(resumed.nextDueAt).not.toBeNull();
  });
});
