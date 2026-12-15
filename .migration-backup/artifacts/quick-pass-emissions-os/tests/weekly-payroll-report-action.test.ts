import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WeeklyPayrollReportAction } from "../src/components/weekly-payroll-report-action";

describe("weekly payroll report action", () => {
  it("downloads the saved weekly PDF", () => {
    const html = renderToStaticMarkup(
      createElement(WeeklyPayrollReportAction, {
        report: { id: "report-123", weekStart: "2026-11-30", weekEnd: "2026-12-06" },
      }),
    );
    expect(html).toContain('href="/payroll/reports/report-123/pdf"');
    expect(html).toContain("Download weekly PDF");
  });

  it("generates the current review PDF when the scheduled copy is pending", () => {
    const html = renderToStaticMarkup(
      createElement(WeeklyPayrollReportAction, {
        report: { id: null, weekStart: "2026-11-30", weekEnd: "2026-12-06" },
      }),
    );
    expect(html).toContain('href="/payroll/pdf?start=2026-11-30&amp;end=2026-12-06"');
    expect(html).toContain("Download weekly PDF");
  });
});
