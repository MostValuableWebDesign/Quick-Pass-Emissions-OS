import Link from "next/link";
import { Download } from "lucide-react";

export type WeeklyPayrollReportNotice = {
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

export function formatWeeklyPayrollPeriod(report: WeeklyPayrollReportNotice) {
  const start = dateFormat.format(new Date(`${report.weekStart}T12:00:00Z`));
  const end = dateFormat.format(new Date(`${report.weekEnd}T12:00:00Z`));
  return `${start}–${end}`;
}

export function WeeklyPayrollReportAction({
  report,
  className = "payday-banner-button",
}: {
  report: WeeklyPayrollReportNotice;
  className?: string;
}) {
  return (
    <Link
      href={
        report.id
          ? `/payroll/reports/${encodeURIComponent(report.id)}/pdf`
          : `/payroll/pdf?start=${encodeURIComponent(report.weekStart)}&end=${encodeURIComponent(report.weekEnd)}`
      }
      className={className}
    >
      <Download size={16} aria-hidden="true" /> Download weekly PDF
    </Link>
  );
}
