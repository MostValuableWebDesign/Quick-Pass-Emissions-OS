import Link from "next/link";
import { CalendarDays, Download } from "lucide-react";

type WeeklyPayrollReportNotice = {
  id: string;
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

  return (
    <section
      className="payday-banner payday-banner--payroll-report"
      role="status"
      aria-label="Weekly payroll review ready"
      data-testid="banner-weekly-payroll-report"
    >
      <CalendarDays size={22} aria-hidden="true" />
      <div className="payday-banner-content">
        <strong>Weekly payroll review ready</strong>
        <span>
          {" "}
          · {formatDate(report.weekStart)}–{formatDate(report.weekEnd)}
        </span>
        <small>Review only. It is not approved payroll or confirmation of payment.</small>
      </div>
      <div className="payday-banner-actions">
        <Link
          href={`/payroll/reports/${encodeURIComponent(report.id)}/pdf`}
          className="payday-banner-button"
        >
          <Download size={16} aria-hidden="true" /> Download weekly PDF
        </Link>
      </div>
    </section>
  );
}
