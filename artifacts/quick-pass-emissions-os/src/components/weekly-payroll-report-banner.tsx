import Link from "next/link";
import { CalendarDays, Download } from "lucide-react";

type WeeklyPayrollReportNotice = {
  id: string | null;
  weekStart: string;
  weekEnd: string;
};

const dateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
  year: "numeric",
});

function formatDate(date: string) {
  return dateFormat.format(new Date(`${date}T12:00:00Z`));
}

export function WeeklyPayrollReportBanner({
  report,
}: {
  report: WeeklyPayrollReportNotice | null;
}) {
  if (!report) return null;
  const ready = report.id !== null;

  return (
    <section
      className="payday-banner payday-banner--payroll-report"
      role="status"
      aria-label={ready ? "Weekly payroll review ready" : "Weekly payroll review pending"}
      data-testid="banner-weekly-payroll-report"
      data-status={ready ? "ready" : "pending"}
    >
      <CalendarDays size={22} aria-hidden="true" />
      <div className="payday-banner-content">
        <strong>{ready ? "Weekly payroll review ready" : "Weekly payroll review pending"}</strong>
        <span>
          {" "}
          · {formatDate(report.weekStart)}–{formatDate(report.weekEnd)}
        </span>
        <small>
          {ready
            ? "Review only. It is not approved payroll or confirmation of payment."
            : "The saved copy is pending. This creates a fresh review PDF from current records without saving or approving payroll."}
        </small>
      </div>
      <div className="payday-banner-actions">
        <Link
          href={
            report.id
              ? `/payroll/reports/${encodeURIComponent(report.id)}/pdf`
              : `/payroll/pdf?start=${encodeURIComponent(report.weekStart)}&end=${encodeURIComponent(report.weekEnd)}`
          }
          className="payday-banner-button"
        >
          <Download size={16} aria-hidden="true" />{" "}
          {ready ? "Download weekly PDF" : "Generate and download weekly PDF"}
        </Link>
      </div>
    </section>
  );
}
