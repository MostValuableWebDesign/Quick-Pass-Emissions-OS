import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/shared";
import { requireRole } from "@/lib/require-role";
import {
  generateLatestPayrollReportAction,
  emailPayrollReportAction,
} from "@/app/payroll-report-actions";
import { latestCompletedPayrollWeek, weeklyPayrollReports } from "@/modules/payroll/weekly-report";

function shortDate(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(`${value}T12:00:00.000Z`));
}

function weekDate(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(`${value}T12:00:00.000Z`));
}

function dateTime(value: Date) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(value);
}

const emailStatusText: Record<string, string> = {
  PENDING: "Email is queued for retry.",
  RUNNING: "Email is being processed.",
  FAILED: "The provider did not confirm acceptance. Check your inbox before retrying.",
  REVIEW: "Check provider history and your inbox before any further attempt.",
  CANCELLED: "The owner account changed. Download the PDF and send it manually if needed.",
};

export default async function WeeklyPayrollReports() {
  const actor = await requireRole(["OWNER"]);
  const data = await weeklyPayrollReports(actor.id);
  const period = latestCompletedPayrollWeek();
  const latest = data.reports.find((report) => report.weekStart === period.start);
  const emailConfigured =
    data.emailReady.providerKeySet &&
    data.emailReady.senderAddressFormatValid &&
    data.emailReady.publicHttpsUrlSet;

  return (
    <>
      <PageHeader
        title="Weekly payroll reports"
        description="Review the Monday–Sunday employee presence and commission breakdown before deciding pay."
      />
      <section className="card card-body">
        <h2>Latest completed week</h2>
        <p className="payroll-week-highlight">
          <strong>Pay week:</strong> {weekDate(period.start)} - {weekDate(period.end)}
        </p>
        <p className="muted">
          A report is generated Sunday after 6:30 PM Eastern when the scheduled job is active.
          Generate it manually if the weekly job has not run. Reports are estimates only and never
          approve payroll or issue payments.
        </p>
        {latest ? (
          <p role="status">
            The saved report for this week was generated {dateTime(latest.generatedAt)}.
          </p>
        ) : (
          <ActionForm
            action={generateLatestPayrollReportAction}
            submit="Generate latest weekly PDF"
          />
        )}
        <p className="muted">
          Optional email goes only to the signed-in owner account: <strong>{actor.email}</strong>.
          The app will not email it automatically.
        </p>
        {!emailConfigured && (
          <p className="notice">
            Owner email sending is not configured yet. PDF downloads are still available.
          </p>
        )}
      </section>

      {data.reports.length > 0 ? (
        <section className="space-top" aria-labelledby="payroll-report-history">
          <h2 id="payroll-report-history">Saved weekly PDFs</h2>
          <div className="stack">
            {data.reports.map((report) => {
              const delivery = report.delivery;
              const canEmail =
                emailConfigured &&
                (!delivery ||
                  (delivery.status === "FAILED" && delivery.attempts < 4) ||
                  delivery.status === "PENDING");
              return (
                <article className="card card-body" key={report.id}>
                  <h3>
                    {shortDate(report.weekStart)} – {shortDate(report.weekEnd)}
                  </h3>
                  <p className="muted">
                    Generated {dateTime(report.generatedAt)} ·{" "}
                    {report.source === "SCHEDULED" ? "Sunday schedule" : "Manual"}
                  </p>
                  <p>
                    {report.payload.employeeCount} employees ·{" "}
                    {report.payload.incompleteEmployeeCount > 0
                      ? `${report.payload.incompleteEmployeeCount} missing pay inputs`
                      : "pay totals calculated"}
                  </p>
                  <p className="muted">
                    Downloads use test-based attendance: days with no test activity are absent and
                    unpaid. Previously emailed copies are not replaced or resent.
                  </p>
                  <div className="form-footer">
                    <Link
                      className="button"
                      href={`/payroll/reports/${report.id}/pdf`}
                      prefetch={false}
                    >
                      Download PDF
                    </Link>
                    {emailConfigured && canEmail && (
                      <ActionForm
                        action={emailPayrollReportAction}
                        submit={
                          delivery && ["FAILED", "PENDING"].includes(delivery.status)
                            ? "Retry email"
                            : "Email PDF to me"
                        }
                        className="form-grid"
                        footerClassName="form-footer"
                      >
                        <input type="hidden" name="reportId" value={report.id} />
                      </ActionForm>
                    )}
                  </div>
                  {delivery?.status === "ACCEPTED" && (
                    <p className="success" role="status">
                      Email accepted for {delivery.toEmail} on{" "}
                      {delivery.acceptedAt ? dateTime(delivery.acceptedAt) : "the recorded date"}.
                      Provider acceptance does not confirm inbox delivery.
                    </p>
                  )}
                  {delivery && delivery.status !== "ACCEPTED" && (
                    <p className="muted" role="status">
                      {emailStatusText[delivery.status] ?? `Email status: ${delivery.status}.`}
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      ) : (
        <section className="card card-body space-top">
          <h2>No saved weekly PDFs yet</h2>
          <p className="muted">
            Generate a report for the latest completed Monday–Sunday week to start the report
            history.
          </p>
        </section>
      )}
    </>
  );
}
