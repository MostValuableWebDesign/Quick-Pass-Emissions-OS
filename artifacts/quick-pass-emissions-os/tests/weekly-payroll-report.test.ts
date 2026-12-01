import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import {
  latestCompletedPayrollWeek,
  scheduledPayrollWeek,
  weekEndingOnSunday,
} from "../src/modules/payroll/weekly-report";
import { createWeeklyPayrollPdf } from "../src/modules/payroll/weekly-report-pdf";
import {
  currentWeeklyPayrollPayload,
  weeklyPayrollReportPayloadSchema,
} from "../src/modules/payroll/weekly-report-schema";

describe("weekly payroll report timing", () => {
  it("waits until Sunday at 6:30 PM Eastern and uses the Monday through Sunday week", () => {
    const before = new Date("2026-12-06T23:29:59.000Z");
    const due = new Date("2026-12-06T23:30:00.000Z");
    expect(scheduledPayrollWeek(before)).toBeNull();
    expect(latestCompletedPayrollWeek(before)).toEqual({
      start: "2026-11-23",
      end: "2026-11-29",
    });
    expect(scheduledPayrollWeek(due)).toEqual({
      start: "2026-11-30",
      end: "2026-12-06",
    });
  });

  it("uses the most recent completed Sunday on weekdays and follows daylight saving time", () => {
    expect(latestCompletedPayrollWeek(new Date("2026-12-07T12:00:00.000Z"))).toEqual({
      start: "2026-11-30",
      end: "2026-12-06",
    });
    expect(scheduledPayrollWeek(new Date("2026-03-08T22:30:00.000Z"))).toEqual({
      start: "2026-03-02",
      end: "2026-03-08",
    });
  });

  it("rejects periods that do not end on Sunday", () => {
    expect(() => weekEndingOnSunday("2026-12-07")).toThrow("end on Sunday");
  });
});

describe("weekly payroll PDF", () => {
  it("creates a readable PDF for recorded and unconfirmed payroll data", async () => {
    const payload = weeklyPayrollReportPayloadSchema.parse({
      version: 1,
      generatedAt: "2026-12-06T23:30:00.000Z",
      period: { start: "2026-11-30", end: "2026-12-06" },
      employeeCount: 1,
      recordedGrossCents: 1500,
      incompleteEmployeeCount: 1,
      employees: [
        {
          id: "employee-1",
          name: "Jose\u0301 Rivera",
          totals: {
            presentDays: 1,
            absentDays: 0,
            unconfirmedDays: 5,
            testsTotal: 1,
            testsRecordedDays: 1,
            baseCents: 1500,
            commissionCents: 0,
            totalCents: 1500,
            complete: false,
          },
          days: [
            {
              date: "2026-11-30",
              status: "PRESENT",
              source: "Testing activity",
              tests: 1,
              shopCars: 50,
              baseCents: 1500,
              commissionCents: 200,
              totalCents: 1700,
            },
            {
              date: "2026-12-01",
              status: "UNCONFIRMED",
              source: "Unconfirmed",
              tests: null,
              shopCars: null,
              baseCents: null,
              commissionCents: null,
              totalCents: null,
            },
            {
              date: "2026-12-06",
              status: "CLOSED",
              source: "Sunday",
              tests: null,
              shopCars: null,
              baseCents: 0,
              commissionCents: 0,
              totalCents: 0,
            },
          ],
        },
      ],
    });
    const bytes = await createWeeklyPayrollPdf(payload);
    const recalculated = currentWeeklyPayrollPayload(payload);
    expect(recalculated.employees[0].days[1]).toMatchObject({
      status: "ABSENT",
      tests: 0,
      baseCents: 0,
      commissionCents: 0,
      totalCents: 0,
    });
    expect(recalculated.employees[0].totals).toMatchObject({
      presentDays: 1,
      absentDays: 1,
      closedDays: 1,
      totalCents: 1700,
      complete: true,
    });
    expect(payload.employees[0].days[1].status).toBe("UNCONFIRMED");
    const retryBytes = await createWeeklyPayrollPdf(payload);
    const document = await PDFDocument.load(bytes);
    expect(document.getPageCount()).toBeGreaterThan(0);
    expect(document.getTitle()).toContain("weekly payroll review");
    expect(Buffer.from(retryBytes).equals(Buffer.from(bytes))).toBe(true);
  });
});
