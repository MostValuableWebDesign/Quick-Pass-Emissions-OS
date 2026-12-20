import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/shared";
import { requireRole } from "@/lib/require-role";
import {
  payrollReportWeek,
  weeklyPayrollReports,
} from "@/modules/payroll/weekly-report";
import { createCorrectedPayrollReportAction } from "@/app/payroll-report-actions";

const generatedFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  dateStyle: "medium",
  timeStyle: "short",
});

export default async function WeeklyPayrollReports() {
  const actor = await requireRole(["OWNER"]);
  const { reports } = await weeklyPayrollReports(actor.id);
  const currentWeekStart = payrollReportWeek(new Date()).start;
  const latestRevisionByWeek = new Map<string, number>();
  const correctedWeeks = new Set<string>();

  for (const report of reports) {
    latestRevisionByWeek.set(
      report.weekStart,
      Math.max(
        latestRevisionByWeek.get(report.weekStart) ?? 0,
        report.revision,
      ),
    );
    if (report.source === "CORRECTED") correctedWeeks.add(report.weekStart);
  }

  return (
    <>
      <PageHeader
        title="Weekly payroll reports"
        description="Saved PDF versions stay in history. A corrected copy uses current payroll records and never changes the prior report."
      >
        <Link className="button button-outline" href="/payroll">
          Back to payroll
        </Link>
      </PageHeader>
      <p className="notice">
        Creating a corrected copy does not approve payroll or send an email. The
        original PDF stays available.
      </p>
      {reports.length === 0 ? (
        <section className="card card-body">
          <p className="muted">No saved weekly payroll reports yet.</p>
        </section>
      ) : (
        <div className="stack">
          {reports.map((report) => {
            const isCorrected = report.source === "CORRECTED";
            const canCorrect =
              report.weekStart === currentWeekStart &&
              !isCorrected &&
              !correctedWeeks.has(report.weekStart) &&
              report.revision === latestRevisionByWeek.get(report.weekStart);
            const generatedAt = generatedFormat.format(
              new Date(report.generatedAt),
            );
            return (
              <section
                className="card card-body stack"
                key={report.id}
                data-testid="weekly-report"
              >
                <div className="stack">
                  <h2>
                    {report.weekStart}–{report.weekEnd}
                  </h2>
                  <p className="muted">
                    {isCorrected
                      ? `Corrected copy · Version ${report.revision}`
                      : `Original report · Version ${report.revision}`}
                    {" · "}Generated {generatedAt} Eastern
                    {" · "}
                    {report.payload.employeeCount} employees
                  </p>
                  {isCorrected && (
                    <p className="notice">
                      This corrected copy is a new snapshot. The prior version
                      remains in history; no email was sent automatically.
                    </p>
                  )}
                </div>
                <div className="inline-form">
                  <Link
                    className="button button-outline"
                    href={`/payroll/reports/${encodeURIComponent(report.id)}/pdf`}
                  >
                    Download{" "}
                    {isCorrected
                      ? `corrected PDF v${report.revision}`
                      : "original PDF"}
                  </Link>
                  {canCorrect && (
                    <ActionForm
                      action={createCorrectedPayrollReportAction}
                      submit="Create corrected copy"
                      className="inline-form"
                      footerClassName="inline-form"
                      confirmEyebrow="Payroll report correction"
                      confirmTitle="Create a corrected weekly PDF?"
                      confirmConfirmLabel="Create corrected copy"
                      confirmCancelLabel="Keep existing report"
                      confirmOnSubmit="The app will create a new snapshot from current eligible Inspector payroll records. The original will remain unchanged. This will not approve payroll or email anyone."
                    >
                      <input type="hidden" name="reportId" value={report.id} />
                    </ActionForm>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
