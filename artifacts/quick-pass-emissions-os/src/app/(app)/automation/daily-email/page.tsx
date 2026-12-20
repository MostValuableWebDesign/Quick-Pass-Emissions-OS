import Link from "next/link";
import { requireRole } from "@/lib/require-role";
import { ownerEmailSettings } from "@/modules/automation/owner-email";
import { PageHeader } from "@/components/shared";
import { OwnerEmailRetry } from "@/components/owner-email-forms";
import { fmtInstant } from "@/components/phase5";
export default async function DailyEmail({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; diagnostics?: string }>;
}) {
  const user = await requireRole(["OWNER"]);
  const params = await searchParams;
  const s = await ownerEmailSettings(user.id, Number(params.page ?? 1));
  const statusRows = [
    {
      item: "Business-owned email connection",
      status: s.connectionAvailable
        ? "Available for this business"
        : "Not connected for this business",
    },
    {
      item: "Resend API key",
      status: s.emailSetup.providerKeySet ? "Available to the app" : "Not supplied",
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
        : !s.missing.length
          ? "Enabled"
          : "Blocked by incomplete delivery setup",
    },
    {
      item: "Deployment trigger",
      status: "Managed outside the app; trigger activity is not verified here",
    },
  ];
  return (
    <>
      <PageHeader
        title="Daily owner email"
        description="Current-day business report, saved reports and email history."
      />
      <section className="card card-body space-top">
        <h2>Report preview</h2>
        <p className="muted">
          Live preview using saved business data. Previewing does not send email. At the scheduled
          run, the report and email copy are saved permanently.
        </p>
        <details>
          <summary>Preview today’s owner report</summary>
          <pre
            style={{
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
              fontFamily: "inherit",
            }}
          >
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
      <section className="card card-body space-top">
        <details id="delivery-diagnostics" open={params.diagnostics === "1" || undefined}>
          <summary>Delivery diagnostics</summary>
          <p role="status">
            {s.missing.length
              ? `Delivery is on hold. Still needed: ${s.missing.join(", ")}.`
              : s.setting?.active
                ? "Delivery is enabled. The independent job must pick up the saved schedule."
                : "Delivery is paused."}
          </p>
          <dl className="form-grid">
            {statusRows.map(({ item, status }) => (
              <div key={item}>
                <dt>
                  <strong>{item}</strong>
                </dt>
                <dd className="muted">{status}</dd>
              </div>
            ))}
          </dl>
        </details>
        <p>
          <Link href="/automation#daily-owner-email">Edit email schedule</Link>
        </p>
      </section>
    </>
  );
}
