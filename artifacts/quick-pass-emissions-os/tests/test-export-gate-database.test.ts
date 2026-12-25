import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { businessDate, addDays } from "../src/lib/time";
import { digest } from "../src/modules/station/report";
import { calendarDays } from "../src/modules/station/dashboard-calculations";
import type { PortalDay } from "../src/modules/station/dashboard-types";
import {
  runInScope,
  setTestTenantScope,
  type TenantScope,
} from "../src/lib/tenancy/context";

const portal = vi.hoisted(() => ({ daily: vi.fn(), range: vi.fn() }));
vi.mock("../src/modules/station/portal-client", async (original) => ({
  ...(await original<typeof import("../src/modules/station/portal-client")>()),
  portalDailyTotal: portal.daily,
  portalRangeDays: portal.range,
}));
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith("_test"))
    throw new Error("Requires disposable _test database.");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
const station = "EXPORT_FIXTURE";
const otherStation = "OTHER_EXPORT_FIXTURE";
const changedStation = "DIFFERENT_STATION";
const hash = digest(station);
const otherHash = digest(otherStation);
const changedHash = digest(changedStation);
const today = businessDate();
const query = { start: today, end: today, trendDays: 7 as const };
const empty = (date: string): PortalDay => ({
  date,
  retrievedAt: new Date().toISOString(),
  total: 0,
  passed: 0,
  failed: 0,
  aborted: 0,
  other: 0,
  inspectors: [],
  testTimes: [],
  verifiedEmpty: true,
});
const daily = {
  date: today,
  total: 3,
  passed: 2,
  failed: 1,
  aborted: 0,
  other: 0,
  retrievedAt: new Date().toISOString(),
};

(enabled ? describe : describe.skip)(
  "station test export coordination in PostgreSQL",
  () => {
    let db: typeof import("../src/lib/db").db;
    let gate: typeof import("../src/modules/station/test-export-gate");
    let dashboard: typeof import("../src/modules/station/dashboard-service");
    let counts: typeof import("../src/modules/station/portal-service");
    let systemDb: typeof import("../src/lib/db").systemDb;
    let businessId: string;
    let otherBusinessId: string;
    let businessName: string;
    let stationId: string;
    let otherStationId: string;
    let activeStationHash = hash;
    let tenantScope: TenantScope;
    let otherScope: TenantScope;
    let owners: string[];
    let manager: string;
    let otherOwner: string;
    beforeAll(async () => {
      const database = await import("../src/lib/db");
      db = database.db;
      systemDb = database.systemDb;
      gate = await import("../src/modules/station/test-export-gate");
      dashboard = await import("../src/modules/station/dashboard-service");
      counts = await import("../src/modules/station/portal-service");
      const business = await systemDb.business.create({
        data: {
          slug: `test-export-${randomUUID()}`,
          name: "Station test export fixture",
          environmentIntegrations: false,
          setupRequired: false,
          testPriceCents: 2500,
        },
      });
      businessId = business.id;
      businessName = business.name;
      const createdStation = await systemDb.station.create({
        data: {
          businessId,
          name: "Export fixture station",
          address: "Disposable test fixture",
          stationHash: hash,
          certificatePortal: true,
          emissionsProgram: "GEORGIA",
          active: true,
        },
      });
      stationId = createdStation.id;
      await systemDb.stationGcafConnection.create({
        data: {
          businessId,
          stationId: createdStation.id,
          stationHash: hash,
          status: "READY",
          providerKind: "LIVE",
          verifiedAt: new Date(),
          verifiedStationNumber: station,
          verifiedAnalyzer: `SYNTHETIC-${station}`,
          certificateStatus: "SUCCEEDED",
          inspectionStatus: "SUCCEEDED",
        },
      });
      const otherBusiness = await systemDb.business.create({
        data: {
          slug: `test-export-other-${randomUUID()}`,
          name: "Other station test export fixture",
          environmentIntegrations: false,
          setupRequired: false,
          testPriceCents: 2500,
        },
      });
      otherBusinessId = otherBusiness.id;
      const createdOtherStation = await systemDb.station.create({
        data: {
          businessId: otherBusinessId,
          name: "Other export fixture station",
          address: "Disposable test fixture",
          stationHash: otherHash,
          certificatePortal: true,
          emissionsProgram: "GEORGIA",
          active: true,
        },
      });
      otherStationId = createdOtherStation.id;
      await systemDb.stationGcafConnection.create({
        data: {
          businessId: otherBusinessId,
          stationId: createdOtherStation.id,
          stationHash: otherHash,
          status: "READY",
          providerKind: "LIVE",
          verifiedAt: new Date(),
          verifiedStationNumber: otherStation,
          verifiedAnalyzer: `SYNTHETIC-${otherStation}`,
          certificateStatus: "SUCCEEDED",
          inspectionStatus: "SUCCEEDED",
        },
      });
      tenantScope = {
        businessId,
        businessName,
        userId: null,
        get stationHashes() {
          return [activeStationHash];
        },
        get businessStationHashes() {
          return [activeStationHash];
        },
        get activeStationHash() {
          return activeStationHash;
        },
        get activeStationId() {
          return stationId;
        },
        environmentIntegrations: false,
        businessWideAccess: true,
        certificateAccess: true,
        source: "request",
      };
      otherScope = {
        businessId: otherBusinessId,
        businessName: otherBusiness.name,
        userId: null,
        stationHashes: [otherHash],
        businessStationHashes: [otherHash],
        activeStationHash: otherHash,
        activeStationId: otherStationId,
        environmentIntegrations: false,
        businessWideAccess: true,
        certificateAccess: true,
        source: "request",
      };
      vi.stubEnv("GA_DASHBOARD_USERNAME", "synthetic-gcaf-user");
      vi.stubEnv("GA_DASHBOARD_PASSWORD", "synthetic-gcaf-password-not-live");
    });
    afterAll(async () => {
      setTestTenantScope(null);
      if (businessId) {
        await systemDb.$transaction(async (tx) => {
          await tx.stationTestExportState.deleteMany({
            where: { stationHash: { in: [hash, otherHash, changedHash] } },
          });
          for (const fixtureBusinessId of [businessId, otherBusinessId]) {
            await tx.auditLog.deleteMany({
              where: { businessId: fixtureBusinessId },
            });
            await tx.stationGcafConnection.deleteMany({
              where: { businessId: fixtureBusinessId },
            });
            await tx.station.deleteMany({
              where: { businessId: fixtureBusinessId },
            });
            await tx.user.deleteMany({
              where: { businessId: fixtureBusinessId },
            });
            await tx.business.delete({ where: { id: fixtureBusinessId } });
          }
        });
      }
      vi.unstubAllEnvs();
    });
    beforeEach(async () => {
      activeStationHash = hash;
      await db.$executeRawUnsafe(
        'TRUNCATE "StationTestExportState", "User" CASCADE',
      );
      owners = [];
      for (let index = 0; index < 2; index++)
        owners.push(
          (
            await systemDb.user.create({
              data: {
                businessId,
                email: `${randomUUID()}@example.test`,
                name: "Fixture owner",
                role: "OWNER",
              },
            })
          ).id,
        );
      manager = (
        await systemDb.user.create({
          data: {
            businessId,
            email: `${randomUUID()}@example.test`,
            name: "Fixture manager",
            role: "ADMIN",
          },
        })
      ).id;
      otherOwner = (
        await systemDb.user.create({
          data: {
            businessId: otherBusinessId,
            email: `${randomUUID()}@example.test`,
            name: "Other fixture owner",
            role: "OWNER",
          },
        })
      ).id;
      otherScope.userId = otherOwner;
      tenantScope.userId = owners[0]!;
      setTestTenantScope(tenantScope);
      vi.clearAllMocks();
      portal.daily.mockResolvedValue(daily);
      portal.range.mockImplementation(async (start: string, end: string) =>
        calendarDays(start, end).map(empty),
      );
    });
    const expireCooldown = () =>
      db.stationTestExportState.update({
        where: { stationHash: hash },
        data: { cooldownUntil: new Date(0) },
      });

    it("allows one active lookup across owners and entry points, even beyond the old 15-second window", async () => {
      let started!: () => void;
      const ready = new Promise<void>((resolve) => {
        started = resolve;
      });
      let complete!: (value: typeof daily) => void;
      portal.daily.mockImplementationOnce(async () => {
        started();
        return new Promise<typeof daily>((resolve) => {
          complete = resolve;
        });
      });
      const first = counts.retrievePortalCount(owners[0], today);
      const firstOutcome = first.then(
        () => ({ type: "completed" as const }),
        (error: unknown) => ({ type: "rejected" as const, error }),
      );
      const startup = await Promise.race([
        ready.then(() => ({ type: "started" as const })),
        firstOutcome,
      ]);
      if (startup.type !== "started") {
        const detail =
          startup.type === "rejected"
            ? ` rejected before the provider mock started: ${String(startup.error)}`
            : " completed before the provider mock started.";
        throw new Error(`The first portal lookup${detail}`);
      }
      try {
        await db.auditLog.updateMany({
          where: { action: "STATION_TEST_EXPORT_STARTED" },
          data: { createdAt: new Date(Date.now() - 30_000) },
        });
        const blocked = await dashboard.loadDashboard(owners[1], query, true);
        expect(blocked.error).toContain("already running");
        await expect(
          counts.retrievePortalCount(owners[1], today),
        ).rejects.toThrow("already running");
        expect(portal.daily).toHaveBeenCalledTimes(1);
        expect(portal.range).not.toHaveBeenCalled();
      } finally {
        complete(daily);
      }
      await expect(first).resolves.toEqual(daily);
      expect(
        (
          await db.stationTestExportState.findUniqueOrThrow({
            where: { stationHash: hash },
          })
        ).activeToken,
      ).toBeNull();
    });

    it("shares completion cooldown across manual refresh, other dates and both export entry points", async () => {
      await counts.retrievePortalCount(owners[0], today);
      const state = await db.stationTestExportState.findUniqueOrThrow({
        where: { stationHash: hash },
      });
      expect(state.cooldownUntil.getTime() - Date.now()).toBeGreaterThan(
        55_000,
      );
      expect(
        (await dashboard.loadDashboard(owners[1], query, true)).error,
      ).toContain("cooling down");
      await expect(
        counts.retrievePortalCount(owners[1], addDays(today, -1)),
      ).rejects.toThrow("cooling down");
      expect(portal.range).not.toHaveBeenCalled();
      expect(portal.daily).toHaveBeenCalledTimes(1);
      await expireCooldown();
      await dashboard.loadDashboard(owners[1], query, true);
      expect(portal.range).toHaveBeenCalled();
      await expect(
        counts.retrievePortalCount(owners[0], today),
      ).rejects.toThrow("cooling down");
    });

    it("retains the five-minute failure cooldown across queries and manual refresh", async () => {
      portal.daily.mockRejectedValueOnce(
        new Error("Synthetic provider failure"),
      );
      await expect(
        counts.retrievePortalCount(owners[0], today),
      ).rejects.toThrow("Synthetic provider failure");
      const state = await db.stationTestExportState.findUniqueOrThrow({
        where: { stationHash: hash },
      });
      expect(state.activeToken).toBeNull();
      expect(state.cooldownUntil.getTime() - Date.now()).toBeGreaterThan(
        295_000,
      );
      expect(
        (
          await dashboard.loadDashboard(
            owners[1],
            { ...query, start: addDays(today, -10) },
            true,
          )
        ).error,
      ).toContain("cooling down");
      expect(portal.range).not.toHaveBeenCalled();
      expect(
        await db.auditLog.count({
          where: { action: "STATION_PORTAL_COUNT_RETRIEVED" },
        }),
      ).toBe(0);
      expect(
        (
          await db.auditLog.findFirstOrThrow({
            where: { action: "STATION_TEST_EXPORT_FINISHED" },
          })
        ).details,
      ).toMatchObject({ failed: true });
    });

    it("uses three-day historical batches, only three requests, and continues from saved dates after cooldown", async () => {
      const result = await dashboard.loadDashboard(owners[0], query);
      expect(result.error).toContain("partially loaded");
      expect(portal.range).toHaveBeenCalledTimes(3);
      expect(portal.range.mock.calls[0].slice(0, 2)).toEqual([today, today]);
      for (const [start, end] of portal.range.mock.calls)
        expect(calendarDays(start, end).length).toBeLessThanOrEqual(3);
      const cached = await db.auditLog.findMany({
        where: { action: "STATION_PERFORMANCE_DAY_CACHED" },
      });
      const savedDates = new Set(
        cached.map((entry) => (entry.details as { date: string }).date),
      );
      expect(savedDates.size).toBeGreaterThan(3);
      expect(result.summary.cars).toBe(0);
      await expireCooldown();
      portal.range.mockClear();
      await dashboard.loadDashboard(owners[1], query);
      expect(portal.range).toHaveBeenCalledTimes(3);
      for (const [start, end] of portal.range.mock.calls)
        expect(
          calendarDays(start, end).some((date) => savedDates.has(date)),
        ).toBe(false);
    });

    it("caches the selected day before an unrelated supporting export fails", async () => {
      const date = addDays(today, -3);
      portal.range.mockImplementation(async (start: string, end: string) => {
        if (start === date && end === date) return [empty(date)];
        throw new Error("Synthetic invalid supporting export");
      });
      const result = await dashboard.loadDashboard(owners[0], {
        ...query,
        start: date,
        end: date,
      });
      expect(portal.range.mock.calls[0].slice(0, 2)).toEqual([date, date]);
      expect(result.sourceStatus).toBe("partial");
      expect(result.missingDates).not.toContain(date);
      expect(result.summary.cars).toBe(0);
      expect(
        await db.auditLog.count({
          where: {
            action: "STATION_PERFORMANCE_DAY_CACHED",
            details: { path: ["date"], equals: date },
          },
        }),
      ).toBe(1);
      const state = await db.stationTestExportState.findUniqueOrThrow({
        where: { stationHash: hash },
      });
      expect(state.cooldownUntil.getTime() - Date.now()).toBeGreaterThan(
        295_000,
      );
    });

    it("caches incomplete row evidence without a failure cooldown or automatic retry loop", async () => {
      const date = addDays(today, -3);
      const selectedQuery = { ...query, start: date, end: date };
      const partial: PortalDay = {
        ...empty(date),
        verifiedEmpty: false,
        incompleteRows: { total: 1, vehicle: 1, inspector: 0, outcome: 0 },
      };
      // Complete all surrounding history so this test isolates incomplete-row behavior.
      await db.auditLog.createMany({
        data: calendarDays(addDays(date, -36), today)
          .filter((day) => day !== date)
          .map((day) => ({
            actorId: owners[0],
            action: "STATION_PERFORMANCE_DAY_CACHED",
            entityId: hash,
            details: empty(day),
          })),
      });
      portal.range.mockResolvedValue([partial]);
      const result = await dashboard.loadDashboard(owners[0], selectedQuery);
      expect(result.sourceStatus).toBe("partial");
      expect(result.error).toBeUndefined();
      expect(result.summary.reportedTests).toBe(0);
      expect(result.summary.cars).toBe(0);
      const remaining =
        (
          await db.stationTestExportState.findUniqueOrThrow({
            where: { stationHash: hash },
          })
        ).cooldownUntil.getTime() - Date.now();
      expect(remaining).toBeGreaterThan(55_000);
      expect(remaining).toBeLessThanOrEqual(60_000);
      portal.range.mockClear();
      const cached = await dashboard.loadDashboard(owners[1], selectedQuery);
      expect(cached.sourceStatus).toBe("cached");
      expect(cached.reportIssues).toEqual(result.reportIssues);
      expect(portal.range).not.toHaveBeenCalled();
      await expireCooldown();
      portal.range.mockResolvedValue([empty(date)]);
      const retry = await dashboard.loadDashboard(
        owners[0],
        selectedQuery,
        true,
      );
      expect(portal.range.mock.calls[0].slice(0, 2)).toEqual([date, date]);
      expect(retry.reportIssues).toEqual([]);
      expect(retry.summary.cars).toBe(0);
    });

    it("counts single-day empty checks in the same request budget and never invents zeros", async () => {
      portal.range.mockImplementation(async (start: string, end: string) =>
        start === end ? [empty(start)] : [],
      );
      const result = await dashboard.loadDashboard(owners[0], query, true);
      expect(result.error).toContain("partially loaded");
      expect(portal.range).toHaveBeenCalledTimes(3);
      const cached = await db.auditLog.findMany({
        where: { action: "STATION_PERFORMANCE_DAY_CACHED" },
      });
      expect(cached).toHaveLength(2);
    });

    it("rejects unauthorized/inactive actors before claiming or contacting the provider", async () => {
      await expect(counts.retrievePortalCount(manager, today)).rejects.toThrow(
        "permission",
      );
      await db.user.update({
        where: { id: owners[0] },
        data: { active: false },
      });
      await expect(
        counts.retrievePortalCount(owners[0], today),
      ).rejects.toThrow("permission");
      expect(portal.daily).not.toHaveBeenCalled();
      expect(await db.stationTestExportState.count()).toBe(0);
    });

    it("rechecks a deactivated owner before saving and still releases the reservation", async () => {
      portal.daily.mockImplementationOnce(async () => {
        await db.user.update({
          where: { id: owners[0] },
          data: { active: false },
        });
        return daily;
      });
      await expect(
        counts.retrievePortalCount(owners[0], today),
      ).rejects.toThrow("permission");
      const state = await db.stationTestExportState.findUniqueOrThrow({
        where: { stationHash: hash },
      });
      expect(state.activeToken).toBeNull();
      expect(state.cooldownUntil.getTime() - Date.now()).toBeGreaterThan(
        295_000,
      );
      expect(
        await db.auditLog.count({
          where: { action: "STATION_PORTAL_COUNT_RETRIEVED" },
        }),
      ).toBe(0);
    });

    it("keeps separate stations independent while sharing the gate within a station", async () => {
      await gate.withStationTestExport(owners[0], "PERFORMANCE", async () => {
        await runInScope(otherScope, async () => {
          await gate.withStationTestExport(
            otherOwner,
            "DAILY_COUNT",
            async () => {
              expect(
                await systemDb.stationTestExportState.count({
                  where: { activeToken: { not: null } },
                }),
              ).toBe(2);
            },
          );
        });
      });
      expect(await systemDb.stationTestExportState.count()).toBe(2);
      expect(
        await systemDb.stationTestExportState.count({
          where: { activeToken: { not: null } },
        }),
      ).toBe(0);
    });

    it("recovers an expired abandoned reservation without deleting saved station data", async () => {
      await db.stationTestExportState.create({
        data: {
          stationHash: hash,
          activeToken: "abandoned",
          activeUntil: new Date(0),
          cooldownUntil: new Date(0),
        },
      });
      await counts.retrievePortalCount(owners[0], today);
      expect(portal.daily).toHaveBeenCalledTimes(1);
      expect(
        await db.auditLog.count({
          where: { action: "STATION_PORTAL_COUNT_RETRIEVED" },
        }),
      ).toBe(1);
    });

    it("does not let a stale run store results or release another run's token", async () => {
      const { stationTransaction } =
        await import("../src/modules/station/service");
      await gate.withStationTestExport(
        owners[0],
        "PERFORMANCE",
        async (run) => {
          await db.stationTestExportState.update({
            where: { stationHash: hash },
            data: {
              activeToken: "replacement",
              activeUntil: new Date(Date.now() + 120_000),
            },
          });
          await expect(
            stationTransaction(owners[0], (tx, stationHash) =>
              gate.requireActiveTestExport(tx, stationHash, run),
            ),
          ).rejects.toThrow("reservation ended");
        },
      );
      expect(
        (
          await db.stationTestExportState.findUniqueOrThrow({
            where: { stationHash: hash },
          })
        ).activeToken,
      ).toBe("replacement");
    });

    it("refuses results after a station configuration change and releases only the original station", async () => {
      portal.range.mockImplementationOnce(async (start: string) => {
        activeStationHash = changedHash;
        await systemDb.$transaction(async (tx) => {
          await tx.station.update({
            where: { id: stationId },
            data: { stationHash: changedHash },
          });
          await tx.stationGcafConnection.update({
            where: { stationId },
            data: {
              stationHash: changedHash,
              verifiedStationNumber: changedStation,
            },
          });
        });
        return [empty(start)];
      });
      const result = await (async () => {
        try {
          return await dashboard.loadDashboard(owners[0], query);
        } finally {
          activeStationHash = hash;
          await systemDb.$transaction(async (tx) => {
            await tx.station.update({
              where: { id: stationId },
              data: { stationHash: hash },
            });
            await tx.stationGcafConnection.update({
              where: { stationId },
              data: { stationHash: hash, verifiedStationNumber: station },
            });
          });
        }
      })();
      expect(result.error).toContain("Station configuration changed");
      expect(
        await db.auditLog.count({
          where: { action: "STATION_PERFORMANCE_DAY_CACHED" },
        }),
      ).toBe(0);
      expect(
        (
          await db.stationTestExportState.findUniqueOrThrow({
            where: { stationHash: hash },
          })
        ).activeToken,
      ).toBeNull();
    });
  },
);
