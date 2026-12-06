import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WeeklyPayrollReportBanner } from "../src/components/weekly-payroll-report-banner";

describe("weekly payroll report banner", () => {
  it("links the current report directly to its PDF and keeps review status clear", () => {
    const html = renderToStaticMarkup(
      createElement(WeeklyPayrollReportBanner, {
        report: { id: "report-123", weekStart: "2026-11-30", weekEnd: "2026-12-06" },
      }),
    );
    expect(html).toContain('data-testid="banner-weekly-payroll-report"');
    expect(html).toContain("Weekly payroll review ready");
    expect(html).toContain("Nov 30, 2026–Dec 6, 2026");
    expect(html).toContain('href="/payroll/reports/report-123/pdf"');
    expect(html).toContain("Download weekly PDF");
    expect(html).toContain("not approved payroll or confirmation of payment");
  });

  it("shows the week while its PDF is pending, without a broken download link", () => {
    const html = renderToStaticMarkup(
      createElement(WeeklyPayrollReportBanner, {
        report: { id: null, weekStart: "2026-11-30", weekEnd: "2026-12-06" },
      }),
    );
    expect(html).toContain('data-status="pending"');
    expect(html).toContain("Weekly payroll review pending");
    expect(html).toContain("Nov 30, 2026–Dec 6, 2026");
    expect(html).toContain("The saved copy is pending");
    expect(html).toContain('href="/payroll/pdf?start=2026-11-30&amp;end=2026-12-06"');
    expect(html).toContain("Generate and download weekly PDF");
  });
});
