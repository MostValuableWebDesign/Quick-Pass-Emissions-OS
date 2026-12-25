import { registerManagedStation } from "./managed-station-fixture";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Temporal } from "@js-temporal/polyfill";
import { businessDate } from "../src/lib/time";
import { digest } from "../src/modules/station/report";
import type { RawInspection } from "../src/modules/station/history/rules";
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
      service: typeof import("../src/modules/station/history/service");
    let returning: typeof import("../src/modules/station/history/report").readReturningVehicles,
      owner: string;
    beforeAll(async () => {
      db = (await import("../src/lib/db")).db;
      service = await import("../src/modules/station/history/service");
      returning = (await import("../src/modules/station/history/report"))
        .readReturningVehicles;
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
      ).toEqual([]);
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
