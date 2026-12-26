import { registerManagedStation } from "./managed-station-fixture";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Temporal } from "@js-temporal/polyfill";
import { businessDate } from "../src/lib/time";
import { digest } from "../src/modules/station/report";
import {
  normalizeInspection,
  type RawInspection,
} from "../src/modules/station/history/rules";
const provider = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("../src/modules/station/portal-client", async (original) => ({
  ...(await original<typeof import("../src/modules/station/portal-client")>()),
  portalHistoryExport: provider.fetch,
}));
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith("_test"))
    throw new Error("Isolated test database required");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
const today = businessDate(),
  month = Temporal.PlainDate.from(today).with({ day: 1 }).toString();
const older = Temporal.PlainDate.from(month)
  .subtract({ months: 18 })
  .toString();
const hash = digest("VIR_FIXTURE"),
  vin = "1HGCM82633A004352",
  otherVin = "1M8GDM9AXKP042788";
const raw = (
  id: string,
  date: string,
  fields: Record<string, string> = {},
): RawInspection => ({
  fields: {
    "Cert Number": id,
    "Inspection ID": id,
    "Test Date": `${date}T10:00:00`,
    VIN: vin,
    "License Plate": "AAA123",
    "Plate State": "GA",
    Result: "Pass",
    "Payment Status": "PAID",
    "Retest Status": "INITIAL",
    ...fields,
  },
});
(enabled ? describe : describe.skip)(
  "authenticated VIR history persistence",
  () => {
    let db: typeof import("../src/lib/db").db,
      systemDb: typeof import("../src/lib/db").systemDb,
      service: typeof import("../src/modules/station/history/service");
    let commissionAdjustments: typeof import("../src/modules/payroll/vin-commission-adjustments");
    let commissionLedger: typeof import("../src/modules/payroll/vin-commission-adjustment-ledger");
    let returning: typeof import("../src/modules/station/history/report").readReturningVehicles,
      dashboard: typeof import("../src/modules/station/dashboard-service").readDashboard,
      owner: string;
    beforeAll(async () => {
      const database = await import("../src/lib/db");
      db = database.db;
      systemDb = database.systemDb;
      service = await import("../src/modules/station/history/service");
      commissionAdjustments =
        await import("../src/modules/payroll/vin-commission-adjustments");
      commissionLedger =
        await import("../src/modules/payroll/vin-commission-adjustment-ledger");
      returning = (await import("../src/modules/station/history/report"))
        .readReturningVehicles;
      dashboard = (await import("../src/modules/station/dashboard-service"))
        .readDashboard;
    });
    beforeEach(async () => {
      await registerManagedStation("VIR_FIXTURE");
      process.env.BETTER_AUTH_SECRET =
        "vir-fixture-only-secret-12345678901234567890";
      await db.$executeRawUnsafe(
        'TRUNCATE "InspectionHistoryJob", "StationRecord", "StationImport", "StationVehiclePlate", "StationTestExportState", "AnalyticsStation", "User" CASCADE',
      );
      owner = (
        await db.user.create({
          data: {
            email: `${randomUUID()}@example.test`,
            name: "Fixture owner",
            role: "OWNER",
          },
        })
      ).id;
      provider.fetch.mockReset();
    });
    const create = (start = month, end = today) =>
      service.createHistory(owner, {
        start,
        end,
        stations: [hash],
        mode: "PORTAL",
        recordLimit: 25,
        timezoneConfirmed: true,
      });
    const report = () =>
      returning(owner, { start: month, end: today, stations: [hash] });
    async function capture(
      rows: RawInspection[],
      start = month,
      end = today,
      original = JSON.stringify(rows),
      deadline?: number,
    ) {
      const token = randomUUID();
      await db.stationTestExportState.upsert({
        where: { stationHash: hash },
        create: {
          stationHash: hash,
          activeToken: token,
          activeUntil: new Date(Date.now() + 120000),
          cooldownUntil: new Date(0),
        },
        update: {
          activeToken: token,
          activeUntil: new Date(Date.now() + 120000),
        },
      });
      await service.captureRefreshHistory(
        owner,
        {
          hash,
          station: "VIR_FIXTURE",
          token,
          signal: AbortSignal.timeout(45000),
          deadline,
        },
        start,
        end,
        { rows, original, sourceTotal: rows.length },
      );
      await db.stationTestExportState.update({
        where: { stationHash: hash },
        data: { activeUntil: null, activeToken: null },
      });
    }
    it("persists old and current VIR sources and matches a prior visit before the period", async () => {
      await capture([raw("old", older)], older, older);
      await capture([raw("new", month)]);
      expect(await report()).toMatchObject({
        returning: 1,
        firstObserved: 0,
        rate: 1,
        historyStart: older,
        historyEnd: month,
      });
      expect(
        await db.stationRecord.count({ where: { historicalOnly: true } }),
      ).toBe(2);
      const window = await db.inspectionHistoryWindow.findFirstOrThrow();
      expect(window.reportPayload).not.toContain(vin);
      const { unseal } = await import("../src/modules/station/history/crypto");
      expect(
        unseal<{ body: string }>(window.reportPayload!, `report:${window.id}`)
          .body,
      ).toContain(vin);
      expect((await service.listHistory(owner)).windows[0]).not.toHaveProperty(
        "reportPayload",
      );
    });
    it("bounds incremental extraction, resumes after reload, and is idempotent across duplicate refreshes", async () => {
      const rows = Array.from({ length: 105 }, (_, i) => raw(`id-${i}`, month));
      await capture(rows);
      let view = await service.listHistory(owner);
      expect(view.windows[0]).toMatchObject({
        cursor: 100,
        fetched: 105,
        retrievalComplete: true,
        status: "PENDING",
      });
      const job = view.selected!.id;
      await service.controlHistory(owner, job, "PAUSE");
      expect((await service.drainRefreshHistory(owner)).state).toBe("STOPPED");
      await capture(rows); // A normal refresh cannot silently undo the owner's pause.
      expect(await db.stationRecord.count()).toBe(100);
      await service.controlHistory(owner, job, "START");
      await Promise.all([
        service.drainRefreshHistory(owner),
        service.drainRefreshHistory(owner),
      ]);
      await capture(rows);
      expect(await db.stationRecord.count()).toBe(105);
      expect(await db.inspectionHistoryJob.count()).toBe(1);
      view = await service.listHistory(owner, job);
      expect(view.windows[0]).toMatchObject({
        cursor: 105,
        status: "COMPLETED",
      });
    });
    it("processes refresh rows in short transactions so a large backlog cannot exceed the database timeout", async () => {
      const rows = Array.from({ length: 45 }, (_, i) =>
        raw(`batch-${i}`, month),
      );
      await capture(rows);
      const window = await db.inspectionHistoryWindow.findFirstOrThrow();
      expect(window).toMatchObject({ cursor: 45, status: "COMPLETED" });
      const checkpoints = await db.auditLog.findMany({
        where: { action: "INSPECTION_HISTORY_CHECKPOINT", entityId: window.id },
      });
      expect(
        checkpoints.map((c) => (c.details as { processed: number }).processed),
      ).toEqual(expect.arrayContaining([20, 20, 5]));
      expect(checkpoints).toHaveLength(3);
    });
    it("stages without processing when the refresh needs its remaining time to save counts, then resumes", async () => {
      const rows = Array.from({ length: 30 }, (_, i) =>
        raw(`late-${i}`, month),
      );
      await capture(
        rows,
        month,
        today,
        JSON.stringify(rows),
        Date.now() + 5_000,
      );
      let window = await db.inspectionHistoryWindow.findFirstOrThrow();
      expect(window).toMatchObject({
        cursor: 0,
        fetched: 30,
        status: "PENDING",
      });
      expect(await db.stationRecord.count()).toBe(0);
      expect((await service.drainRefreshHistory(owner)).state).toBe(
        "PROGRESSED",
      );
      expect((await service.drainRefreshHistory(owner)).state).toBe(
        "PROGRESSED",
      );
      window = await db.inspectionHistoryWindow.findFirstOrThrow();
      expect(window).toMatchObject({ cursor: 30, status: "COMPLETED" });
      expect(await db.stationRecord.count()).toBe(30);
    });
    it("prevents overlapping historical jobs and rejects revoked actor access during incremental capture", async () => {
      await create();
      await expect(create()).rejects.toThrow(/overlapping/);
      await db.user.update({ where: { id: owner }, data: { active: false } });
      await expect(capture([raw("x", month)])).rejects.toThrow(/owner/);
      expect(await db.stationRecord.count()).toBe(0);
    });
    it("uses all-page structured retrieval, then processes saved rows without re-fetching", async () => {
      const job = await create();
      const rows = Array.from({ length: 26 }, (_, i) => raw(`id-${i}`, month));
      provider.fetch.mockResolvedValue({
        rows,
        sourceTotal: 26,
        original: "Original provider fixture with 26 VIR rows across 3 pages",
      });
      await service.controlHistory(owner, job, "START");
      await service.nextHistoryBatch(owner, job);
      await service.nextHistoryBatch(owner, job);
      expect((await service.listHistory(owner, job)).windows[0].cursor).toBe(
        25,
      );
      await service.controlHistory(owner, job, "PAUSE");
      await service.controlHistory(owner, job, "START");
      await service.nextHistoryBatch(owner, job);
      expect(provider.fetch).toHaveBeenCalledTimes(1);
      expect((await service.listHistory(owner, job)).windows[0]).toMatchObject({
        status: "COMPLETED",
        retrievalComplete: true,
        cursor: 26,
      });
    });
    it("holds uncertain VIN rows until owner verification, then applies existing vehicle history", async () => {
      const priorDate = Temporal.PlainDate.from(month)
        .subtract({ days: 31 })
        .toString();
      await capture(
        [
          raw("prior-vin", priorDate, {
            VIN: vin,
            "Cert Number": "prior-cert",
          }),
        ],
        priorDate,
        priorDate,
      );
      await capture(
        [
          raw("", month, {
            VIN: "SHORT",
            "Inspection ID": "",
            "License Plate": "",
            "Plate State": "",
            "Cert Number": "uncertain-cert",
            "Issued By": "Fixture Inspector",
          }),
        ],
        month,
        today,
      );

      const window = await db.inspectionHistoryWindow.findFirstOrThrow({
        where: { startDate: month },
      });
      const row = await db.inspectionHistoryRow.findFirstOrThrow({
        where: { windowId: window.id },
      });
      const originalPayload = row.payload;
      const originalReport = window.reportPayload;
      expect(row.status).toBe("UNRESOLVED");
      expect(
        await service.historyVinReviewRows(owner, window.jobId, window.id),
      ).toMatchObject([
        {
          rowId: row.id,
          rowNumber: 1,
          businessDate: month,
          inspector: "Fixture Inspector",
          sourceVinStatus:
            "Source VIN failed local format/check-digit validation",
        },
      ]);

      const manager = (
        await db.user.create({
          data: {
            email: `${randomUUID()}@example.test`,
            name: "Fixture manager",
            role: "ADMIN",
          },
        })
      ).id;
      const review = {
        jobId: window.jobId,
        windowId: window.id,
        rowId: row.id,
        vin,
        confirmed: true,
      };
      await expect(service.verifyHistoryVin(manager, review)).rejects.toThrow(
        /owner/i,
      );
      expect(() =>
        service.verifyHistoryVin(owner, {
          ...review,
          vin: "1HGCM82633A004353",
        }),
      ).toThrow(/valid 17-character VIN/i);
      expect(
        (
          await db.inspectionHistoryRow.findUniqueOrThrow({
            where: { id: row.id },
          })
        ).payload,
      ).toBe(originalPayload);

      const beforeLedgers = await Promise.all([
        db.financeEntry.count(),
        db.certificateMovement.count(),
        db.dailyEmission.count(),
      ]);
      await service.verifyHistoryVin(owner, review);

      const reviewed = await db.inspectionHistoryRow.findUniqueOrThrow({
        where: { id: row.id },
      });
      expect(reviewed).toMatchObject({
        status: "IMPORTED",
        verifiedVinHash: digest(vin),
        verifiedVinSuffix: vin.slice(-4),
        verifiedVinBy: owner,
        identityReview: false,
      });
      expect(reviewed.payload).toBe(originalPayload);
      expect(reviewed.payload).not.toContain(vin);
      expect(
        await db.inspectionHistoryWindow.findUniqueOrThrow({
          where: { id: window.id },
        }),
      ).toMatchObject({
        status: "COMPLETED",
        unresolved: 0,
        identityReview: 0,
      });
      expect(
        await service.historyVinReviewRows(owner, window.jobId, window.id),
      ).toMatchObject([
        {
          rowId: row.id,
          verified: true,
          verifiedVinSuffix: vin.slice(-4),
        },
      ]);
      expect(await report()).toMatchObject({
        returning: 1,
        firstObserved: 0,
        rate: 1,
      });
      expect(
        await db.inspectionHistoryWindow.findUniqueOrThrow({
          where: { id: window.id },
        }),
      ).toMatchObject({ reportPayload: originalReport });
      const audit = await db.auditLog.findFirstOrThrow({
        where: { action: "INSPECTION_HISTORY_VIN_VERIFIED", entityId: row.id },
      });
      expect(audit.details).toMatchObject({
        vinHash: digest(vin),
        suffix: vin.slice(-4),
      });
      expect(JSON.stringify(audit.details)).not.toContain(vin);
      expect(
        await Promise.all([
          db.financeEntry.count(),
          db.certificateMovement.count(),
          db.dailyEmission.count(),
        ]),
      ).toEqual(beforeLedgers);
    });
    it("keeps approved payroll frozen while verification updates identity-based projections", async () => {
      const priorDate = Temporal.PlainDate.from(month)
        .subtract({ days: 31 })
        .toString();
      const recentOtherVinDate = Temporal.PlainDate.from(month)
        .subtract({ days: 10 })
        .toString();
      const prior = raw("payroll-prior-vin", priorDate, {
        VIN: vin,
        "Cert Number": "payroll-prior-cert",
      });
      const recentOtherVin = raw(
        "payroll-recent-other-vin",
        recentOtherVinDate,
        {
          VIN: otherVin,
          "Cert Number": "payroll-recent-other-cert",
        },
      );
      const uncertain = raw("", month, {
        VIN: "SHORT",
        "Inspection ID": "",
        "License Plate": "",
        "Plate State": "",
        "Cert Number": "payroll-uncertain-cert",
        "Issued By": "Fixture Inspector",
      });
      await capture([prior], priorDate, priorDate);
      await capture([recentOtherVin], recentOtherVinDate, recentOtherVinDate);
      await capture([uncertain], month, today);

      const window = await db.inspectionHistoryWindow.findFirstOrThrow({
        where: { startDate: month },
      });
      const row = await db.inspectionHistoryRow.findFirstOrThrow({
        where: { windowId: window.id },
      });
      const originalPayload = row.payload;
      const originalReport = window.reportPayload;
      expect(row).toMatchObject({
        status: "UNRESOLVED",
        verifiedVinHash: null,
      });
      const fingerprint = normalizeInspection(
        uncertain,
        hash,
        "GA_DASHBOARD",
      ).fingerprint;
      const inspectorUser = await db.user.create({
        data: {
          email: `${randomUUID()}@example.test`,
          name: "Fixture Inspector",
          role: "EMPLOYEE",
        },
      });
      const inspector = await db.employee.create({
        data: { userId: inspectorUser.id },
      });
      const now = new Date().toISOString();
      const currentTests = Array.from({ length: 52 }, (_, index) => ({
        inspector: "Fixture Inspector",
        minute: 540 + index,
        ...(index === 0 ? {} : { vinHash: digest(`commission-vin-${index}`) }),
        recordKey:
          index === 0 ? fingerprint : digest(`commission-record-${index}`),
        outcome: "passed" as const,
      }));
      const currentDay = {
        date: month,
        total: 52,
        passed: 52,
        failed: 0,
        aborted: 0,
        other: 0,
        inspectors: [
          {
            inspector: "Fixture Inspector",
            total: 52,
            passed: 52,
            failed: 0,
            aborted: 0,
            other: 0,
          },
        ],
        testTimes: currentTests,
        verifiedEmpty: false,
        retrievedAt: now,
      };
      const recentOtherVinFingerprint = normalizeInspection(
        recentOtherVin,
        hash,
        "GA_DASHBOARD",
      ).fingerprint;
      const recentOtherVinDay = {
        date: recentOtherVinDate,
        total: 1,
        passed: 1,
        failed: 0,
        aborted: 0,
        other: 0,
        inspectors: [
          {
            inspector: "Fixture Inspector",
            total: 1,
            passed: 1,
            failed: 0,
            aborted: 0,
            other: 0,
          },
        ],
        testTimes: [
          {
            inspector: "Fixture Inspector",
            minute: 600,
            vinHash: digest(otherVin),
            recordKey: recentOtherVinFingerprint,
            outcome: "passed" as const,
          },
        ],
        verifiedEmpty: false,
        retrievedAt: now,
      };
      const emptyDay = (date: string) => ({
        date,
        total: 0,
        passed: 0,
        failed: 0,
        aborted: 0,
        other: 0,
        inspectors: [],
        testTimes: [],
        verifiedEmpty: true,
        retrievedAt: now,
      });
      for (
        let date = Temporal.PlainDate.from(month).subtract({ days: 30 });
        Temporal.PlainDate.compare(date, Temporal.PlainDate.from(today)) <= 0;
        date = date.add({ days: 1 })
      ) {
        const dateValue = date.toString();
        await db.auditLog.create({
          data: {
            actorId: owner,
            action: "STATION_PERFORMANCE_DAY_CACHED",
            entityId: hash,
            details: (dateValue === month
              ? currentDay
              : dateValue === recentOtherVinDate
                ? recentOtherVinDay
                : emptyDay(dateValue)) as never,
          },
        });
      }
      await db.auditLog.create({
        data: {
          actorId: owner,
          action: "STATION_PERFORMANCE_PAY_PLAN",
          entityId: hash,
          details: {
            revision: 0,
            profiles: [
              {
                id: inspector.id,
                name: "Fixture Inspector",
                inspector: "Fixture Inspector",
                hourlyCents: 2300,
                mondayCents: null,
                standardMinutes: 600,
                shiftsPerWeek: 5,
                availableWeekdays: [1, 2, 3, 4, 5, 6, 7],
                scheduledWeekdays: [1, 2, 3, 4, 5],
                commissionEligible: true,
                approximate: false,
              },
            ],
            adjustments: [],
          },
        },
      });

      const period = await db.payrollPeriod.create({
        data: {
          startDate: month,
          endDate: today,
          label: "Approved synthetic payroll",
          status: "APPROVED",
          createdBy: owner,
        },
      });
      const draft = await db.payrollDraft.create({
        data: {
          periodId: period.id,
          revision: 1,
          status: "APPROVED",
          preparedBy: owner,
          reviewedBy: owner,
          reviewedAt: new Date(),
          totalCents: 10100,
          lines: {
            create: {
              employeeId: inspector.id,
              employeeName: "Fixture Inspector",
              baseCents: 10000,
              commissionCents: 100,
              totalCents: 10100,
              snapshot: { commissionCents: 100, approved: true },
            },
          },
        },
      });
      const payrollBefore = await db.payrollDraft.findUniqueOrThrow({
        where: { id: draft.id },
        include: { lines: true },
      });
      const projectionBefore = await dashboard(owner, {
        start: month,
        end: today,
        trendDays: 7,
      });
      expect(projectionBefore.summary.commissionCents).toBe(100);
      expect(await report()).toMatchObject({
        returning: 0,
        firstObserved: 0,
        rate: null,
      });

      const review = {
        jobId: window.jobId,
        windowId: window.id,
        rowId: row.id,
        vin,
        confirmed: true,
      };
      await expect(
        service.verifyHistoryVin(inspectorUser.id, review),
      ).rejects.toThrow();
      const foreignBusiness = await systemDb.business.create({
        data: {
          name: "Synthetic foreign workspace",
          slug: `vin-review-${randomUUID()}`,
          ownershipVerifiedAt: new Date(),
        },
      });
      const foreignOwner = await systemDb.user.create({
        data: {
          businessId: foreignBusiness.id,
          email: `${randomUUID()}@example.test`,
          name: "Foreign fixture owner",
          role: "OWNER",
        },
      });
      await expect(
        service.verifyHistoryVin(foreignOwner.id, review),
      ).rejects.toThrow();
      await systemDb.user.delete({ where: { id: foreignOwner.id } });
      await systemDb.business.delete({ where: { id: foreignBusiness.id } });

      const verificationStartedAt = new Date(Date.now() - 1000);
      await service.verifyHistoryVin(owner, review);
      const projectionAfter = await dashboard(owner, {
        start: month,
        end: today,
        trendDays: 7,
      });
      expect(projectionAfter.summary.commissionCents).toBe(200);
      expect(await report()).toMatchObject({
        returning: 1,
        firstObserved: 0,
      });
      const increaseProposal = (
        await commissionAdjustments.pendingVinCommissionAdjustments(owner)
      ).find((item) => item.employeeId === inspector.id);
      expect(increaseProposal).toMatchObject({
        payrollLineId: payrollBefore.lines[0].id,
        employeeName: "Fixture Inspector",
        originalCommissionCents: 100,
        revisedEstimateCents: 200,
        differenceFromOriginalCents: 100,
        pendingAdjustmentCents: 100,
        reviewedVinRows: 1,
      });
      const payrollAfter = await db.payrollDraft.findUniqueOrThrow({
        where: { id: draft.id },
        include: { lines: true },
      });
      expect(payrollAfter).toEqual(payrollBefore);
      expect(
        await db.inspectionHistoryRow.findUniqueOrThrow({
          where: { id: row.id },
        }),
      ).toMatchObject({
        payload: originalPayload,
        verifiedVinBy: owner,
        verifiedVinHash: digest(vin),
        verifiedVinSuffix: vin.slice(-4),
        verifiedVinAt: expect.any(Date),
      });
      expect(
        await db.inspectionHistoryWindow.findUniqueOrThrow({
          where: { id: window.id },
        }),
      ).toMatchObject({ reportPayload: originalReport });
      const decision = await db.inspectionHistoryDecision.findFirstOrThrow({
        where: { rowId: row.id, status: "VIN_VERIFIED" },
      });
      expect(decision).toMatchObject({
        rowId: row.id,
        recordId: row.recordId,
        status: "VIN_VERIFIED",
      });
      expect(decision.reason).toContain(
        "Owner verified against original report",
      );
      const audit = await db.auditLog.findFirstOrThrow({
        where: {
          action: "INSPECTION_HISTORY_VIN_VERIFIED",
          entityId: row.id,
        },
      });
      expect(audit).toMatchObject({
        actorId: owner,
        details: {
          windowId: window.id,
          rowNumber: row.rowNumber,
          vinHash: digest(vin),
          suffix: vin.slice(-4),
        },
      });
      expect(audit.createdAt.getTime()).toBeGreaterThanOrEqual(
        verificationStartedAt.getTime(),
      );
      await expect(
        service.verifyHistoryVin(owner, { ...review, vin: otherVin }),
      ).rejects.toThrow(/already has a verified VIN/i);
      const manager = (
        await db.user.create({
          data: {
            email: `${randomUUID()}@example.test`,
            name: "Fixture manager",
            role: "ADMIN",
          },
        })
      ).id;
      const correction = {
        ...review,
        vin: otherVin,
        confirmed: true,
        reason: "Synthetic correction checked against the saved station report",
      };
      expect(() =>
        service.correctHistoryVin(owner, { ...correction, reason: " " }),
      ).toThrow(/correction reason/i);
      await expect(
        service.correctHistoryVin(manager, correction),
      ).rejects.toThrow(/owner/i);
      await expect(
        commissionAdjustments.approveVinCommissionAdjustment(manager, {
          payrollLineId: payrollBefore.lines[0].id,
          sourceDigest: increaseProposal!.sourceDigest,
          reason: "Synthetic approval attempt",
        }),
      ).rejects.toThrow();
      await expect(
        service.correctHistoryVin(inspectorUser.id, correction),
      ).rejects.toThrow();
      const otherBusiness = await systemDb.business.create({
        data: {
          name: "Synthetic second owner workspace",
          slug: `vin-correction-${randomUUID()}`,
          ownershipVerifiedAt: new Date(),
        },
      });
      const otherOwner = await systemDb.user.create({
        data: {
          businessId: otherBusiness.id,
          email: `${randomUUID()}@example.test`,
          name: "Foreign correction owner",
          role: "OWNER",
        },
      });
      await expect(
        service.correctHistoryVin(otherOwner.id, correction),
      ).rejects.toThrow();
      await expect(
        commissionAdjustments.approveVinCommissionAdjustment(otherOwner.id, {
          payrollLineId: payrollBefore.lines[0].id,
          sourceDigest: increaseProposal!.sourceDigest,
          reason: "Foreign workspace approval attempt",
        }),
      ).rejects.toThrow();
      await systemDb.user.delete({ where: { id: otherOwner.id } });
      await systemDb.business.delete({ where: { id: otherBusiness.id } });

      const increaseApproval =
        await commissionAdjustments.approveVinCommissionAdjustment(owner, {
          payrollLineId: increaseProposal!.payrollLineId,
          sourceDigest: increaseProposal!.sourceDigest,
          reason: "Owner approved the verified-VIN commission difference",
        });
      expect(increaseApproval).toMatchObject({
        approved: true,
        duplicate: false,
        adjustment: {
          originalCommissionCents: 100,
          revisedEstimateCents: 200,
          differenceCents: 100,
        },
      });
      const duplicateIncrease =
        await commissionAdjustments.approveVinCommissionAdjustment(owner, {
          payrollLineId: increaseProposal!.payrollLineId,
          sourceDigest: increaseProposal!.sourceDigest,
          reason: "Repeated approval submission",
        });
      expect(duplicateIncrease).toMatchObject({
        approved: true,
        duplicate: true,
      });
      expect(
        await commissionAdjustments.approvedVinCommissionAdjustments(owner),
      ).toMatchObject([
        {
          employeeName: "Fixture Inspector",
          differenceCents: 100,
          reason: "Owner approved the verified-VIN commission difference",
          approvedBy: "Fixture owner",
        },
      ]);
      await expect(
        commissionAdjustments.approvedVinCommissionAdjustments(manager),
      ).rejects.toThrow(/permission/i);

      await service.correctHistoryVin(owner, correction);
      const correctedProjection = await dashboard(owner, {
        start: month,
        end: today,
        trendDays: 7,
      });
      expect(correctedProjection.summary.commissionCents).toBe(100);
      expect(await report()).toMatchObject({
        returning: 0,
        firstObserved: 0,
      });
      const decreaseProposal = (
        await commissionAdjustments.pendingVinCommissionAdjustments(owner)
      ).find((item) => item.employeeId === inspector.id);
      expect(decreaseProposal).toMatchObject({
        originalCommissionCents: 100,
        previouslyApprovedAdjustmentsCents: 100,
        revisedEstimateCents: 100,
        differenceFromOriginalCents: 0,
        pendingAdjustmentCents: -100,
        reviewedVinRows: 1,
      });
      const decreaseApproval =
        await commissionAdjustments.approveVinCommissionAdjustment(owner, {
          payrollLineId: decreaseProposal!.payrollLineId,
          sourceDigest: decreaseProposal!.sourceDigest,
          reason: "Owner approved the correction-related commission decrease",
        });
      expect(decreaseApproval).toMatchObject({
        approved: true,
        duplicate: false,
        adjustment: {
          originalCommissionCents: 100,
          previouslyApprovedAdjustmentsCents: 100,
          revisedEstimateCents: 100,
          differenceCents: -100,
        },
      });
      const duplicateDecrease =
        await commissionAdjustments.approveVinCommissionAdjustment(owner, {
          payrollLineId: decreaseProposal!.payrollLineId,
          sourceDigest: decreaseProposal!.sourceDigest,
          reason: "Repeated decrease submission",
        });
      expect(duplicateDecrease).toMatchObject({
        approved: true,
        duplicate: true,
      });
      const restoreCorrection = {
        ...correction,
        vin,
        reason: "Synthetic correction restores the original VIN",
      };
      const restoreStartedAt = new Date(Date.now() - 1000);
      await service.correctHistoryVin(owner, restoreCorrection);
      const restoredProjection = await dashboard(owner, {
        start: month,
        end: today,
        trendDays: 7,
      });
      expect(restoredProjection.summary.commissionCents).toBe(200);
      expect(await report()).toMatchObject({
        returning: 1,
        firstObserved: 0,
      });
      const restoredProposal = (
        await commissionAdjustments.pendingVinCommissionAdjustments(owner)
      ).find((item) => item.employeeId === inspector.id);
      expect(restoredProposal).toMatchObject({
        originalCommissionCents: 100,
        previouslyApprovedAdjustmentsCents: 0,
        revisedEstimateCents: 200,
        pendingAdjustmentCents: 100,
        reviewedVinRows: 1,
      });
      const restoredApproval =
        await commissionAdjustments.approveVinCommissionAdjustment(owner, {
          payrollLineId: restoredProposal!.payrollLineId,
          sourceDigest: restoredProposal!.sourceDigest,
          reason: "Owner approved the correction-related commission increase",
        });
      expect(restoredApproval).toMatchObject({
        approved: true,
        duplicate: false,
        adjustment: { differenceCents: 100 },
      });
      const duplicateRestore =
        await commissionAdjustments.approveVinCommissionAdjustment(owner, {
          payrollLineId: restoredProposal!.payrollLineId,
          sourceDigest: restoredProposal!.sourceDigest,
          reason: "Repeated correction increase submission",
        });
      expect(duplicateRestore).toMatchObject({
        approved: true,
        duplicate: true,
      });
      expect(
        await commissionAdjustments.pendingVinCommissionAdjustments(owner),
      ).toEqual([]);
      expect(
        await commissionAdjustments.approvedVinCommissionAdjustments(owner),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            employeeName: "Fixture Inspector",
            differenceCents: 100,
            reason: "Owner approved the verified-VIN commission difference",
          }),
          expect.objectContaining({
            employeeName: "Fixture Inspector",
            differenceCents: -100,
            reason: "Owner approved the correction-related commission decrease",
          }),
          expect.objectContaining({
            employeeName: "Fixture Inspector",
            differenceCents: 100,
            reason: "Owner approved the correction-related commission increase",
          }),
        ]),
      );
      const payrollAfterCorrection = await db.payrollDraft.findUniqueOrThrow({
        where: { id: draft.id },
        include: { lines: true },
      });
      expect(payrollAfterCorrection).toEqual(payrollBefore);
      const correctedRow = await db.inspectionHistoryRow.findUniqueOrThrow({
        where: { id: row.id },
      });
      expect(correctedRow).toMatchObject({
        payload: originalPayload,
        verifiedVinBy: owner,
        verifiedVinHash: digest(vin),
        verifiedVinSuffix: vin.slice(-4),
      });
      const correctionDecision =
        await db.inspectionHistoryDecision.findFirstOrThrow({
          where: { rowId: row.id, status: "VIN_CORRECTED" },
          orderBy: { createdAt: "desc" },
        });
      expect(correctionDecision.reason).toContain(restoreCorrection.reason);
      const correctionAudit = await db.auditLog.findFirstOrThrow({
        where: {
          action: "INSPECTION_HISTORY_VIN_CORRECTED",
          entityId: row.id,
        },
        orderBy: { createdAt: "desc" },
      });
      expect(correctionAudit).toMatchObject({
        actorId: owner,
        details: {
          previousVinHash: digest(otherVin),
          replacementVinHash: digest(vin),
          reason: restoreCorrection.reason,
        },
      });
      expect(correctionAudit.createdAt.getTime()).toBeGreaterThanOrEqual(
        restoreStartedAt.getTime(),
      );
      const adjustments = await db.auditLog.findMany({
        where: {
          action: "PAYROLL_VIN_COMMISSION_ADJUSTMENT_APPROVED",
          entityId: payrollBefore.lines[0].id,
        },
        orderBy: { createdAt: "asc" },
      });
      expect(adjustments).toHaveLength(3);
      expect(
        adjustments.map(
          (entry) =>
            (entry.details as { differenceCents: number }).differenceCents,
        ),
      ).toEqual([100, -100, 100]);
    });
    it("exports selected adjustments without changing status, and tracks pre- and post-payroll reversals", async () => {
      const employeeUser = await db.user.create({
        data: {
          email: `${randomUUID()}@example.test`,
          name: "Adjustment ledger inspector",
          role: "EMPLOYEE",
        },
      });
      const employee = await db.employee.create({
        data: { userId: employeeUser.id },
      });
      const manager = await db.user.create({
        data: {
          email: `${randomUUID()}@example.test`,
          name: "Adjustment ledger manager",
          role: "ADMIN",
        },
      });
      const createRun = async (
        startDate: string,
        endDate: string,
        label: string,
        commissionCents: number,
      ) => {
        const period = await db.payrollPeriod.create({
          data: {
            startDate,
            endDate,
            label,
            status: "APPROVED",
            createdBy: owner,
          },
        });
        const draft = await db.payrollDraft.create({
          data: {
            periodId: period.id,
            revision: 1,
            status: "APPROVED",
            preparedBy: owner,
            reviewedBy: owner,
            reviewedAt: new Date(),
            totalCents: 10000 + commissionCents,
            lines: {
              create: {
                employeeId: employee.id,
                employeeName: employeeUser.name,
                baseCents: 10000,
                commissionCents,
                totalCents: 10000 + commissionCents,
                snapshot: { approved: true, commissionCents },
              },
            },
          },
        });
        const line = await db.payrollLine.findFirstOrThrow({
          where: { draftId: draft.id, employeeId: employee.id },
        });
        return { period, draft, line };
      };
      const createAdjustment = async (
        startDate: string,
        endDate: string,
        label: string,
        differenceCents: number,
        reason: string,
      ) => {
        const { period, draft, line } = await createRun(
          startDate,
          endDate,
          label,
          5000,
        );
        const approval = await db.auditLog.create({
          data: {
            actorId: owner,
            action: "PAYROLL_VIN_COMMISSION_ADJUSTMENT_APPROVED",
            entityId: line.id,
            details: {
              sourceDigest: digest(randomUUID()),
              draftId: draft.id,
              periodId: period.id,
              startDate,
              endDate,
              employeeId: employee.id,
              employeeName: employeeUser.name,
              originalCommissionCents: 5000,
              previouslyApprovedAdjustmentsCents: 0,
              revisedEstimateCents: 5000 + differenceCents,
              differenceFromOriginalCents: differenceCents,
              differenceCents,
              verifiedVinRows: 1,
              reason,
            },
          },
        });
        return { period, draft, line, approval };
      };

      const beforeEntry = await createAdjustment(
        "2026-01-01",
        "2026-01-07",
        "January original payroll",
        1000,
        "Synthetic increase before payroll entry",
      );
      const includedLater = await createAdjustment(
        "2026-02-01",
        "2026-02-07",
        "February original payroll",
        250,
        "Synthetic increase later included",
      );
      const includedRun = await createRun(
        "2026-02-08",
        "2026-02-14",
        "February follow-up payroll",
        5000,
      );
      const correctionRun = await createRun(
        "2026-02-15",
        "2026-02-21",
        "February correction payroll",
        5000,
      );
      const payrollBefore = await db.payrollDraft.findMany({
        where: {
          id: {
            in: [
              beforeEntry.draft.id,
              includedLater.draft.id,
              includedRun.draft.id,
              correctionRun.draft.id,
            ],
          },
        },
        include: { period: true, lines: true },
        orderBy: { id: "asc" },
      });
      let ledger = await commissionLedger.vinCommissionAdjustmentLedger(owner);
      expect(ledger.approved).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: beforeEntry.approval.id,
            status: "AWAITING_PAYROLL_ENTRY",
            employeeName: employeeUser.name,
            differenceCents: 1000,
          }),
          expect.objectContaining({
            id: includedLater.approval.id,
            status: "AWAITING_PAYROLL_ENTRY",
            differenceCents: 250,
          }),
        ]),
      );
      expect(new Set(ledger.approved.map((row) => row.id)).size).toBe(
        ledger.approved.length,
      );
      expect(ledger.awaitingPayrollEntry.map((entry) => entry.id)).toEqual(
        expect.arrayContaining([
          beforeEntry.approval.id,
          includedLater.approval.id,
        ]),
      );

      const exportSelection = [
        beforeEntry.approval.id,
        includedLater.approval.id,
      ];
      const firstExport =
        await commissionLedger.exportAwaitingVinCommissionAdjustments(
          owner,
          exportSelection,
        );
      const repeatedExport =
        await commissionLedger.exportAwaitingVinCommissionAdjustments(
          owner,
          exportSelection,
        );
      expect(repeatedExport.csv).toBe(firstExport.csv);
      expect(firstExport.csv).toContain(beforeEntry.approval.id);
      expect(firstExport.csv).toContain(includedLater.approval.id);
      expect(firstExport.csv).toContain("EMPLOYEE_TOTAL");
      expect(firstExport.csv).toContain("12.50");
      expect(
        (
          await commissionLedger.vinCommissionAdjustmentLedger(owner)
        ).approved.filter((row) => row.status === "AWAITING_PAYROLL_ENTRY"),
      ).toHaveLength(2);
      await expect(
        commissionLedger.exportAwaitingVinCommissionAdjustments(manager.id, [
          beforeEntry.approval.id,
        ]),
      ).rejects.toThrow(/permission/i);
      await expect(
        commissionLedger.exportAwaitingVinCommissionAdjustments(owner, [
          beforeEntry.approval.id,
          beforeEntry.approval.id,
        ]),
      ).rejects.toThrow(/duplicate/i);
      await expect(
        commissionLedger.exportAwaitingVinCommissionAdjustments(owner, [
          "missing-adjustment",
        ]),
      ).rejects.toThrow();

      const preEntryReversal =
        await commissionLedger.reverseVinCommissionAdjustment(owner, {
          adjustmentId: beforeEntry.approval.id,
          reason: "Corrected before any payroll entry",
        });
      expect(preEntryReversal).toMatchObject({
        reversed: true,
        duplicate: false,
        reviewRequired: false,
      });
      await expect(
        commissionLedger.reverseVinCommissionAdjustment(owner, {
          adjustmentId: beforeEntry.approval.id,
          reason: "Duplicate pre-entry correction",
        }),
      ).resolves.toMatchObject({ duplicate: true });
      await expect(
        commissionLedger.recordVinCommissionAdjustmentInPayroll(owner, {
          adjustmentId: beforeEntry.approval.id,
          payrollDraftId: includedRun.draft.id,
        }),
      ).rejects.toThrow(/reversed/i);
      await expect(
        commissionLedger.reverseVinCommissionAdjustment(owner, {
          adjustmentId: includedLater.approval.id,
          reason: " ",
        }),
      ).rejects.toThrow(/reason/i);

      const inclusion =
        await commissionLedger.recordVinCommissionAdjustmentInPayroll(owner, {
          adjustmentId: includedLater.approval.id,
          payrollDraftId: includedRun.draft.id,
        });
      expect(inclusion).toMatchObject({ included: true, duplicate: false });
      await expect(
        commissionLedger.recordVinCommissionAdjustmentInPayroll(owner, {
          adjustmentId: includedLater.approval.id,
          payrollDraftId: includedRun.draft.id,
        }),
      ).resolves.toMatchObject({ duplicate: true });
      await expect(
        commissionLedger.recordVinCommissionAdjustmentInPayroll(owner, {
          adjustmentId: includedLater.approval.id,
          payrollDraftId: correctionRun.draft.id,
        }),
      ).rejects.toThrow(/different payroll run/i);
      ledger = await commissionLedger.vinCommissionAdjustmentLedger(owner);
      expect(ledger.approved).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: includedLater.approval.id,
            status: "INCLUDED_IN_PAYROLL",
            includedInPayroll: expect.objectContaining({
              payrollDraftId: includedRun.draft.id,
              label: "February follow-up payroll",
              recordedBy: "Fixture owner",
            }),
          }),
        ]),
      );
      const includedAudit = await db.auditLog.findFirstOrThrow({
        where: {
          action: "PAYROLL_VIN_COMMISSION_ADJUSTMENT_INCLUDED",
          entityId: includedLater.line.id,
        },
      });
      expect(includedAudit).toMatchObject({
        actorId: owner,
        details: {
          adjustmentId: includedLater.approval.id,
          payrollDraftId: includedRun.draft.id,
          amountCents: 250,
        },
      });
      expect(includedAudit.createdAt).toBeInstanceOf(Date);

      const reversal = await commissionLedger.reverseVinCommissionAdjustment(
        owner,
        {
          adjustmentId: includedLater.approval.id,
          reason: "Synthetic correction after payroll entry",
        },
      );
      expect(reversal).toMatchObject({
        reversed: true,
        duplicate: false,
        reviewRequired: true,
      });
      const reversalEvent = await db.auditLog.findUniqueOrThrow({
        where: { id: reversal.reversalId },
      });
      expect(reversalEvent).toMatchObject({
        actorId: owner,
        action: "PAYROLL_VIN_COMMISSION_ADJUSTMENT_REVERSED",
        entityId: includedLater.line.id,
        details: {
          adjustmentId: includedLater.approval.id,
          amountCents: -250,
          includedBeforeReversal: true,
          reason: "Synthetic correction after payroll entry",
        },
      });
      await expect(
        commissionLedger.reverseVinCommissionAdjustment(owner, {
          adjustmentId: includedLater.approval.id,
          reason: "Second reversal should be idempotent",
        }),
      ).resolves.toMatchObject({
        duplicate: true,
        reversalId: reversal.reversalId,
      });
      await expect(
        commissionLedger.recordVinCommissionCorrectionInPayroll(owner, {
          reversalId: reversal.reversalId,
          payrollDraftId: correctionRun.draft.id,
        }),
      ).rejects.toThrow(/review/i);
      ledger = await commissionLedger.vinCommissionAdjustmentLedger(owner);
      expect(ledger.approved).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: includedLater.approval.id,
            reversal: expect.objectContaining({
              status: "CORRECTION_REVIEW_REQUIRED",
              amountCents: -250,
            }),
          }),
        ]),
      );
      await expect(
        commissionLedger.reviewVinCommissionAdjustmentCorrection(owner, {
          reversalId: reversal.reversalId,
          reason: " ",
        }),
      ).rejects.toThrow(/reason/i);
      await expect(
        commissionLedger.reviewVinCommissionAdjustmentCorrection(manager.id, {
          reversalId: reversal.reversalId,
          reason: "Unauthorized correction review",
        }),
      ).rejects.toThrow(/permission/i);
      const review =
        await commissionLedger.reviewVinCommissionAdjustmentCorrection(owner, {
          reversalId: reversal.reversalId,
          reason: "Owner reviewed the future payroll correction",
        });
      expect(review).toMatchObject({ reviewed: true, duplicate: false });
      await expect(
        commissionLedger.reviewVinCommissionAdjustmentCorrection(owner, {
          reversalId: reversal.reversalId,
          reason: "Repeated owner review",
        }),
      ).resolves.toMatchObject({ duplicate: true });
      ledger = await commissionLedger.vinCommissionAdjustmentLedger(owner);
      const correctionEntry = ledger.awaitingPayrollEntry.find(
        (entry) => entry.id === reversal.reversalId,
      );
      expect(correctionEntry).toMatchObject({
        kind: "REVERSAL_CORRECTION",
        originalAdjustmentId: includedLater.approval.id,
        amountCents: -250,
        reason: "Synthetic correction after payroll entry",
        eligiblePayrollRuns: [
          expect.objectContaining({ payrollDraftId: correctionRun.draft.id }),
        ],
      });
      const correctionExport =
        await commissionLedger.exportAwaitingVinCommissionAdjustments(owner, [
          reversal.reversalId,
        ]);
      expect(correctionExport.csv).toContain(reversal.reversalId);
      expect(correctionExport.csv).toContain("-2.50");
      expect(correctionExport.csv).toContain("EMPLOYEE_TOTAL");
      const correctionInclusion =
        await commissionLedger.recordVinCommissionCorrectionInPayroll(owner, {
          reversalId: reversal.reversalId,
          payrollDraftId: correctionRun.draft.id,
        });
      expect(correctionInclusion).toMatchObject({
        included: true,
        duplicate: false,
      });
      await expect(
        commissionLedger.recordVinCommissionCorrectionInPayroll(owner, {
          reversalId: reversal.reversalId,
          payrollDraftId: correctionRun.draft.id,
        }),
      ).resolves.toMatchObject({ duplicate: true });
      ledger = await commissionLedger.vinCommissionAdjustmentLedger(owner);
      expect(ledger.approved).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: includedLater.approval.id,
            status: "INCLUDED_IN_PAYROLL",
            reversal: expect.objectContaining({
              status: "CORRECTION_INCLUDED_IN_PAYROLL",
              includedInPayroll: expect.objectContaining({
                payrollDraftId: correctionRun.draft.id,
              }),
            }),
          }),
          expect.objectContaining({
            id: beforeEntry.approval.id,
            status: "REVERSED_BEFORE_PAYROLL",
            reversal: expect.objectContaining({
              status: "REVERSED_BEFORE_PAYROLL",
            }),
          }),
        ]),
      );
      const reviewAudit = await db.auditLog.findFirstOrThrow({
        where: {
          action: "PAYROLL_VIN_COMMISSION_ADJUSTMENT_CORRECTION_REVIEWED",
          entityId: includedLater.line.id,
        },
      });
      expect(reviewAudit).toMatchObject({
        actorId: owner,
        details: {
          adjustmentId: includedLater.approval.id,
          reversalId: reversal.reversalId,
          reason: "Owner reviewed the future payroll correction",
        },
      });
      const payrollAfter = await db.payrollDraft.findMany({
        where: {
          id: {
            in: [
              beforeEntry.draft.id,
              includedLater.draft.id,
              includedRun.draft.id,
              correctionRun.draft.id,
            ],
          },
        },
        include: { period: true, lines: true },
        orderBy: { id: "asc" },
      });
      expect(payrollAfter).toEqual(payrollBefore);

      const foreignBusiness = await systemDb.business.create({
        data: {
          name: "Synthetic foreign adjustment workspace",
          slug: `vin-adjustment-${randomUUID()}`,
          ownershipVerifiedAt: new Date(),
        },
      });
      const foreignOwner = await systemDb.user.create({
        data: {
          businessId: foreignBusiness.id,
          email: `${randomUUID()}@example.test`,
          name: "Foreign adjustment owner",
          role: "OWNER",
        },
      });
      await expect(
        commissionLedger.reverseVinCommissionAdjustment(foreignOwner.id, {
          adjustmentId: includedLater.approval.id,
          reason: "Foreign business reversal attempt",
        }),
      ).rejects.toThrow();
      await expect(
        commissionLedger.exportAwaitingVinCommissionAdjustments(
          foreignOwner.id,
          [reversal.reversalId],
        ),
      ).rejects.toThrow();
      await systemDb.user.delete({ where: { id: foreignOwner.id } });
      await systemDb.business.delete({ where: { id: foreignBusiness.id } });
    });
    it("keeps a VIN review unresolved when verified details may duplicate an existing inspection", async () => {
      await capture([
        raw("existing-same-test", month, {
          VIN: vin,
          "Cert Number": "same-cert",
          "Issued By": "Fixture Inspector",
        }),
      ]);
      await capture(
        [
          raw("", month, {
            VIN: "SHORT",
            "Inspection ID": "",
            "Cert Number": "same-cert",
            "Issued By": "Fixture Inspector",
          }),
        ],
        month,
        today,
      );
      const window = (await service.listHistory(owner)).windows[0];
      const row = await db.inspectionHistoryRow.findFirstOrThrow({
        where: { windowId: window.id },
      });
      await expect(
        service.verifyHistoryVin(owner, {
          jobId: window.jobId,
          windowId: window.id,
          rowId: row.id,
          vin,
          confirmed: true,
        }),
      ).rejects.toThrow(/may match an existing source row/i);
      expect(
        await db.inspectionHistoryRow.findUniqueOrThrow({
          where: { id: row.id },
        }),
      ).toMatchObject({ status: "UNRESOLVED", verifiedVinHash: null });
    });
    it("does not trust uploaded legacy data as VIR-derived history", async () => {
      const job = await service.createHistory(owner, {
        start: month,
        end: today,
        stations: [hash],
        mode: "FILE",
        timezoneConfirmed: true,
      });
      const w = (await service.listHistory(owner, job)).windows[0];
      await service.uploadHistory(owner, {
        jobId: job,
        windowId: w.id,
        body: `Inspection ID,VIN,Test Date,Result,Payment Status,Retest Status\nx,${vin},${month}T10:00:00,Pass,PAID,INITIAL`,
        format: "CSV",
        total: 1,
        reference: "Legacy fixture",
      });
      await service.controlHistory(owner, job, "START");
      await service.nextHistoryBatch(owner, job);
      expect(await db.stationRecord.count()).toBe(1);
      expect(await report()).toMatchObject({
        identifiableVehicles: 0,
        rate: null,
        historyStart: null,
      });
    });
    it("quarantines OCR uncertainty and conflicting VINs without plate-only or missing-state guessing", async () => {
      await capture([raw("old", older)], older, older);
      await capture([
        raw("a", month, { "License Plate": "CHANGED" }),
        raw("b", month, { VIN: otherVin }),
        raw("plate", month, { VIN: "" }),
        raw("no-state", month, { VIN: "", "Plate State": "" }),
        {
          ...raw("ocr", month),
          extraction: { method: "OCR", confidence: "UNCERTAIN" },
        },
      ]);
      expect(await report()).toMatchObject({
        returning: 1,
        firstObserved: 1,
        unmatchedRecords: 3,
        rate: 0.5,
      });
      const evidence = await db.stationInspectionEvidence.findFirstOrThrow({
        where: { sourceId: "ocr" },
      });
      expect(evidence).toMatchObject({
        vinHash: null,
        plateHash: null,
        identityStatus: "NEEDS_REVIEW",
        extractionMethod: "OCR",
      });
      expect((await service.listHistory(owner)).windows[0]).toMatchObject({
        retrievalComplete: true,
        status: "PARTIAL",
        identityReview: 2,
      });
    });
    it("keeps unknown payment distinct from completion and applies same-day retest rules", async () => {
      const businessCounts = () =>
        Promise.all([
          db.financeEntry.count(),
          db.certificateMovement.count(),
          db.dailyEmission.count(),
          db.automationJob.count(),
        ]);
      const before = await businessCounts();
      await capture([raw("old", older)], older, older);
      await capture([
        raw("free", month, {
          "Test Date": `${month}T09:00:00`,
          "Retest Status": "FREE_RETEST",
        }),
        raw("paid-retest", month, { "Retest Status": "PAID_RETEST" }),
        raw("unknown", month, {
          "Test Date": `${month}T11:00:00`,
          "Payment Status": "",
          "Retest Status": "",
        }),
      ]);
      const r = await report();
      expect(r).toMatchObject({
        returning: 0,
        rate: null,
        excludedRecords: 3,
        unknownStatusRecords: 0,
      });
      expect(
        await db.stationInspectionEvidence.findFirstOrThrow({
          where: { sourceId: "unknown" },
        }),
      ).toMatchObject({ payment: "UNKNOWN", completion: "COMPLETED" });
      expect(r.coverage.missingMonths).toBeGreaterThan(20);
      expect(r.coverage.label).toContain("partial coverage");
      expect(await businessCounts()).toEqual(before);
    });
    it("automatically splits oversized retrieval windows without claiming missing rows are zero", async () => {
      const job = await create();
      provider.fetch.mockRejectedValue(
        new Error("Station report exceeds the safe 2 MB limit"),
      );
      await service.controlHistory(owner, job, "START");
      await service.nextHistoryBatch(owner, job);
      const view = await service.listHistory(owner, job);
      expect(view.selected!.status).toBe("RUNNING");
      expect(view.windows).toHaveLength(2);
      expect(
        view.windows.every(
          (w) => w.sourceTotal === null && !w.retrievalComplete,
        ),
      ).toBe(true);
      expect(view.windows[0].startDate).toBe(month);
      expect(view.windows[1].endDate).toBe(today);
      expect(
        Temporal.PlainDate.from(view.windows[0].endDate)
          .add({ days: 1 })
          .toString(),
      ).toBe(view.windows[1].startDate);
    });
    it("retains older than two-year VIR history and protects original source reads with fresh permissions", async () => {
      const date = Temporal.PlainDate.from(month)
        .subtract({ months: 36 })
        .toString();
      await capture([raw("older", date)], date, date);
      const view = await service.listHistory(owner);
      const body = await service.historySourceReport(
        owner,
        view.selected!.id,
        view.windows[0].id,
      );
      expect(body).toContain(vin);
      expect((await report()).historyStart).toBe(date);
      expect(
        (await returning(owner, { start: date, end: date, stations: [hash] }))
          .identifiableVehicles,
      ).toBe(1);
      await db.user.update({ where: { id: owner }, data: { role: "ADMIN" } });
      await expect(
        service.historySourceReport(
          owner,
          view.selected!.id,
          view.windows[0].id,
        ),
      ).rejects.toThrow(/owner/);
    });
  },
);
