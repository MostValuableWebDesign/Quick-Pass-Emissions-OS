import { PDFDocument, PDFPage } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import {
  latestCompletedPayrollWeek,
  payrollReportWeek,
  scheduledPayrollWeek,
  weekEndingOnSunday,
} from "../src/modules/payroll/weekly-report";
import { createWeeklyPayrollPdf } from "../src/modules/payroll/weekly-report-pdf";
import {
  currentWeeklyPayrollPayload,
  weeklyPayrollReportPayloadSchema,
} from "../src/modules/payroll/weekly-report-schema";

async function pdfText(bytes: Uint8Array) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  try {
    const document = await task.promise;
    const pages = [];
    for (let index = 1; index <= document.numPages; index++) {
      const page = await document.getPage(index);
      const content = await page.getTextContent();
      pages.push(content.items.flatMap((item) => ("str" in item ? [item.str] : [])).join(" "));
    }
    return pages.join(" ");
  } finally {
    await task.destroy();
  }
}

describe("weekly payroll report timing", () => {
  it("waits until Sunday at 6:30 AM Eastern and uses the Monday through Sunday week", () => {
    const before = new Date("2026-12-06T11:29:59.000Z");
    const due = new Date("2026-12-06T11:30:00.000Z");
    expect(scheduledPayrollWeek(before)).toBeNull();
    expect(latestCompletedPayrollWeek(before)).toEqual({
      start: "2026-11-23",
      end: "2026-11-29",
    });
    expect(payrollReportWeek(before)).toEqual({
      start: "2026-11-30",
      end: "2026-12-06",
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
    expect(payrollReportWeek(new Date("2026-12-07T12:00:00.000Z"))).toEqual({
      start: "2026-11-30",
      end: "2026-12-06",
    });
    expect(scheduledPayrollWeek(new Date("2026-03-08T10:29:59.000Z"))).toBeNull();
    expect(scheduledPayrollWeek(new Date("2026-03-08T10:30:00.000Z"))).toEqual({
      start: "2026-03-02",
      end: "2026-03-08",
    });
  });

  it("rejects periods that do not end on Sunday", () => {
    expect(() => weekEndingOnSunday("2026-12-07")).toThrow("end on Sunday");
  });
});

describe("weekly payroll PDF", () => {
  it("keeps row text inside borders and aligns highlights across multiple pages", async () => {
    const textSpy = vi.spyOn(PDFPage.prototype, "drawText");
    const lineSpy = vi.spyOn(PDFPage.prototype, "drawLine");
    const rectangleSpy = vi.spyOn(PDFPage.prototype, "drawRectangle");
    try {
      const payload = weeklyPayrollReportPayloadSchema.parse({
        version: 1,
        generatedAt: "2026-12-01T12:00:00.000Z",
        period: { start: "2026-11-23", end: "2026-11-29" },
        employeeCount: 10,
        recordedGrossCents: 0,
        incompleteEmployeeCount: 0,
        employees: Array.from({ length: 10 }, (_, employee) => ({
          id: `employee-${employee}`,
          name: `Employee ${employee + 1}`,
          totals: {
            presentDays: 6,
            absentDays: 0,
            unconfirmedDays: 0,
            testsTotal: 60,
            testsRecordedDays: 6,
            baseCents: 138000,
            commissionCents: 12000,
            totalCents: 150000,
            complete: true,
          },
          days: Array.from({ length: 7 }, (_, day) => ({
            date: `2026-11-${23 + day}`,
            status: day === 6 ? "CLOSED" : "PRESENT",
            source: day === 6 ? "Sunday" : "Testing activity",
            tests: day === 6 ? 0 : 10,
            shopCars: day === 6 ? 0 : 98,
            baseCents: day === 6 ? 0 : 23000,
            commissionCents: day === 6 ? 0 : 2000,
            totalCents: day === 6 ? 0 : 25000,
          })),
        })),
      });
      const bytes = await createWeeklyPayrollPdf(payload);
      const document = await PDFDocument.load(bytes);
      expect(document.getPageCount()).toBeGreaterThan(1);
      for (const [index, [text, options]] of textSpy.mock.calls.entries()) {
        if (text.startsWith("Pay week:")) {
          const highlight = rectangleSpy.mock.calls.find(
            ([rect], rectIndex) =>
              rectangleSpy.mock.contexts[rectIndex] === textSpy.mock.contexts[index] &&
              rect?.y === 702,
          )?.[0];
          expect(highlight).toMatchObject({ x: 42, width: 528, height: 24 });
          expect(options!.x).toBe(52);
          expect(options!.y).toBe(711);
        }
        if (options?.size !== 7 || !text.startsWith("Employee ")) continue;
        const borders = lineSpy.mock.calls.flatMap(([segment], lineIndex) =>
          lineSpy.mock.contexts[lineIndex] === textSpy.mock.contexts[index] &&
          segment.start.x === 42 &&
          segment.end.x === 570 &&
          segment.start.y === segment.end.y
            ? [segment.start.y]
            : [],
        );
        expect(borders).toContain(options.y! + 12);
        expect(borders).toContain(options.y! - 6);
      }
    } finally {
      vi.restoreAllMocks();
    }
  });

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
      source: "No test activity",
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
    const text = await pdfText(bytes);
    expect(document.getPageCount()).toBeGreaterThan(0);
    expect(document.getTitle()).toContain("payroll review");
    expect(text).toContain("Pay week: Mon, Nov 30 - Sun, Dec 6");
    expect(text).toContain("PRESENCE / SOURCE");
    expect(text).toContain("SHOP CARS");
    expect(text).toContain("COMMISSION");
    expect(text).toContain("TOTAL");
    expect(text).toContain("Jose Rivera");
    expect(text).not.toContain("Review estimate only");
    expect(text).not.toContain("Gross is partial");
    expect(text).not.toContain("no employee tests");
    expect(Buffer.from(retryBytes).equals(Buffer.from(bytes))).toBe(true);
  });

  it("marks a corrected copy clearly in the PDF", async () => {
    const payload = weeklyPayrollReportPayloadSchema.parse({
      version: 1,
      generatedAt: "2026-12-06T23:30:00.000Z",
      period: { start: "2026-11-30", end: "2026-12-06" },
      employeeCount: 0,
      recordedGrossCents: 0,
      incompleteEmployeeCount: 0,
      employees: [],
    });
    const bytes = await createWeeklyPayrollPdf(payload, {
      revision: 2,
      correctedCopy: true,
    });
    const document = await PDFDocument.load(bytes);
    const text = await pdfText(bytes);

    expect(document.getTitle()).toContain("CORRECTED COPY (VERSION 2)");
    expect(text).toContain("WEEKLY PAYROLL REVIEW - CORRECTED COPY (VERSION 2)");
    expect(text).toContain("No payroll-eligible employees were included in this report.");
  });

  it("shows arbitrary selected dates rather than labeling them as a pay week", async () => {
    const payload = weeklyPayrollReportPayloadSchema.parse({
      version: 1,
      generatedAt: "2026-12-01T12:00:00.000Z",
      period: { start: "2026-11-30", end: "2026-12-02" },
      employeeCount: 0,
      recordedGrossCents: 0,
      incompleteEmployeeCount: 0,
      employees: [],
    });
    const bytes = await createWeeklyPayrollPdf(payload);
    const text = await pdfText(bytes);
    const document = await PDFDocument.load(bytes);

    expect(text).toContain("Selected dates: Mon, Nov 30, 2026 - Wed, Dec 2, 2026");
    expect(text).not.toContain("Pay week:");
    expect(document.getTitle()).toContain("2026-11-30 through 2026-12-02");
  });
});
