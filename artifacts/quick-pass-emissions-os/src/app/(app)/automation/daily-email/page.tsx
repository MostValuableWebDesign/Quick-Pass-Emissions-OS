import Link from "next/link";
import { requireRole } from "@/lib/require-role";
import { ownerEmailSettings } from "@/modules/automation/owner-email";
import { PageHeader } from "@/components/shared";
import { OwnerEmailForm, OwnerEmailRetry } from "@/components/owner-email-forms";
import { fmtInstant } from "@/components/phase5";
import { cadenceLabel, allDays } from "@/modules/schedules/calendar";
export default async function DailyEmail({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const user = await requireRole(["OWNER"]);
  const s = await ownerEmailSettings(user.id, Number((await searchParams).page ?? 1));
  const missing: string[] = [];
  if (!s.connectionAvailable) missing.push("business-specific email connection");
  if (!s.emailSetup.providerKeySet) missing.push("Resend API key");
  if (!s.emailSetup.senderAddressFormatValid) missing.push("valid sender address");
  if (!s.emailSetup.publicHttpsUrlSet) missing.push("published HTTPS app URL");
  const statusRows = [
    {
      item: "Business-owned email connection",
      status: s.connectionAvailable
        ? "Available for this business"
        : "Not connected for this business",
    },
    {
      item: "Resend API key",
      status: s.emailSetup.providerKeySet ? "Saved privately in Replit Secrets" : "Not supplied",
    },
    {
      item: "Sender address",
      status: s.emailSetup.senderAddressFormatValid
        ? "Saved; address hidden"
        : "Missing or invalid",
    },
    {
      item: "Resend domain verification",
      status: "Not checked by this app; confirm directly in Resend",
    },
    {
      item: "Published HTTPS app URL",
      status: s.emailSetup.publicHttpsUrlSet
        ? "Valid HTTPS origin saved"
        : "Waiting for publication",
    },
    {
      item: "Daily owner report",
      status: !s.setting?.active
        ? "Paused; no automatic sends"
        : s.configured
          ? "Enabled"
          : "Blocked by incomplete provider setup",
    },
    { item: "Deployment trigger", status: "Managed separately in Replit" },
    {
      item: "Schedule",
      status: cadenceLabel(
        s.setting?.time ?? "18:30",
        s.setting?.weekdays.length ? s.setting.weekdays : allDays,
      ),
    },
  ];
  return (
    <>
      <PageHeader
        title="Daily owner email"
        description="Current-day business report. The default is 6:30 p.m. Eastern every day."
      />
      <section className="card card-body">
        <h2>Current setup status</h2>
        <p role="status" aria-live="polite">
          {s.configured
            ? s.setting?.active
              ? "Delivery is enabled. The independent job must be running to pick up the saved schedule."
              : "Delivery is paused. Enable it explicitly when ready."
            : `Delivery is on hold. Still needed: ${missing.join(", ")}.`}
        </p>
        <div className="table-scroll" role="region" aria-label="Email setup status" tabIndex={0}>
          <table>
            <caption className="sr-only">Daily owner email setup checklist</caption>
            <thead>
              <tr>
                <th scope="col">Setup item</th>
                <th scope="col">Current status</th>
              </tr>
            </thead>
            <tbody>
              {statusRows.map(({ item, status }) => (
                <tr key={item}>
                  <th scope="row">{item}</th>
                  <td>{status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted">
          Verify the sender domain in Resend. Replit manages deployment timing separately. The owner
          email job must be triggered at or after the saved time.
        </p>
        <details>
          <summary>Edit schedule and recipients</summary>
          <OwnerEmailForm setting={s.setting} owners={s.owners} configured={s.configured} />
        </details>
        <p className="muted">
          Measure deployment runtime, CPU and memory use, scheduled and retry runs, and included
          credits before estimating a monthly cost.{" "}
          <a
            href="https://docs.replit.com/billing/deployment-pricing"
            target="_blank"
            rel="noopener noreferrer"
          >
            Current Replit deployment pricing
          </a>
        </p>
      </section>
      <section className="card card-body space-top">
        <h2>Report preview</h2>
        <p className="muted">
          Live preview using saved business data. Previewing does not send email. At the scheduled
          run, the report and email copy are saved permanently.
        </p>
        <details>
          <summary>Preview today’s owner report</summary>
          <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontFamily: "inherit" }}>
            {s.preview}
          </pre>
        </details>
      </section>
      <section className="card card-body space-top">
        <h2>Email history</h2>
        <p className="muted">
          {s.total} emails · 15 per page · Page {s.page} of {s.pages}. Failed attempts retain their
          original report and delivery key. Expired retries require provider review.
        </p>
        {s.deliveries.length ? (
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Owner email history">
            <table>
              <caption className="sr-only">Owner email history</caption>
              <thead>
                <tr>
                  {[
                    "Report date",
                    "Recipient",
                    "Status",
                    "Attempts",
                    "Provider accepted",
                    "Details",
                    "Action",
                  ].map((h) => (
                    <th scope="col" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.deliveries.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <Link href={`/automation/daily-email/reports/${d.reportId}`}>
                        {d.reportDate}
                      </Link>
                    </td>
                    <td>{d.toEmail}</td>
                    <td>{d.status.toLowerCase()}</td>
                    <td>{d.attempts}</td>
                    <td>{d.acceptedAt ? fmtInstant(d.acceptedAt) : "—"}</td>
                    <td>{d.failure ?? "—"}</td>
                    <td>{d.status === "FAILED" ? <OwnerEmailRetry id={d.id} /> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>No emails queued yet.</p>
        )}
        <nav aria-label="Email history pagination" className="heading-actions">
          {s.page > 1 ? <Link href={`?page=${s.page - 1}`}>Previous</Link> : null}
          {s.page < s.pages ? <Link href={`?page=${s.page + 1}`}>Next</Link> : null}
        </nav>
      </section>
    </>
  );
}
