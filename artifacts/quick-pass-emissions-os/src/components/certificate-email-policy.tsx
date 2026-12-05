import { ActionForm, Field } from "./action-form";
import {
  saveCertificateEmailAction,
  retryCertificateEmailAction,
} from "@/app/certificate-email-actions";
import type { certificateEmailSettings } from "@/modules/automation/certificate-email-settings";
import { formatDate, TIMEZONE } from "@/lib/time";

export function CertificateEmailPolicy({
  settings,
}: {
  settings: Awaited<ReturnType<typeof certificateEmailSettings>>;
}) {
  const { policy, recipients, configured, deliveries } = settings;
  return (
    <section className="card card-body space-bottom" aria-labelledby="certificate-email-title">
      <h2 id="certificate-email-title">Certificate alert emails</h2>
      <p>
        Opt in to one standalone email per reorder or stale-stock incident, per selected recipient,
        for GA102539 / HT111411. Forecast warnings remain in Daily Owner Email only.
      </p>
      <p role="status">
        {policy?.active
          ? "Standalone certificate emails enabled."
          : "Standalone certificate emails disabled. No live alert email will be sent until you enable them."}
      </p>
      {!configured && (
        <p className="notice warning">
          Existing email setup is incomplete. Complete the provider, verified sender and public
          HTTPS app URL setup in Daily Owner Email before enabling.
        </p>
      )}
      <ActionForm action={saveCertificateEmailAction} submit="Save certificate email policy">
        <input type="hidden" name="revision" value={policy?.revision ?? 0} />
        <Field label="Standalone certificate emails">
          <select
            name="active"
            aria-label="Standalone certificate emails"
            defaultValue={String(policy?.active ?? false)}
          >
            <option value="false">Disabled</option>
            <option value="true">Enabled for selected recipients</option>
          </select>
        </Field>
        <p className="muted">
          A GCAF balance is considered up to date for five minutes after a successful check. After
          five minutes without a successful update, Dashboard says “Verify certificate stock.” This
          does not schedule a new check.
        </p>
        <fieldset>
          <legend>Opted-in certificate email recipients</legend>
          {recipients.map((user) => (
            <label key={user.id} style={{ display: "block" }}>
              <input
                type="checkbox"
                name="recipients"
                value={user.id}
                defaultChecked={policy?.recipients.includes(user.id) ?? false}
              />{" "}
              {user.name} ({user.role === "ADMIN" ? "Manager" : "Owner"})
            </label>
          ))}
        </fieldset>
      </ActionForm>
      <p className="muted">
        Stale alerts wait for configured business operating hours in {TIMEZONE}, including closed
        days and closures. If stock still needs checking after hours, the email waits until the next
        opening. If no successful stock check has ever been recorded, the app waits five minutes
        before sending a verification email. Reorder emails use up-to-date counts only.
      </p>
      <details>
        <summary>Background checks and safe retries</summary>
        <p>
          The existing authenticated jobs endpoint and{" "}
          <code>pnpm --filter @workspace/quick-pass-emissions-os run jobs</code> evaluate these
          alerts without an open browser when an external scheduler runs them. No unattended
          schedule is configured now. If you add one, run it every five minutes for timely opening
          checks. That schedule is separate from the five-minute stock-age rule.
        </p>
        <p>
          The daily-owner-email command also evaluates certificate alerts, but a once-daily schedule
          alone cannot provide timely reorder or opening checks. Existing GCAF credentials and
          provider throttling are reused. No automatic certificate purchases occur.
        </p>
        <p>
          Provider-accepted emails are never sent again for the same incident/recipient. Retries use
          the same frozen body and key for up to 23 hours. After that, review provider history; no
          automatic resend occurs. Acceptance is not proof of inbox delivery.
        </p>
      </details>
      <h3>Recent certificate email deliveries</h3>
      {deliveries.length ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Incident</th>
                <th scope="col">Recipient</th>
                <th scope="col">Status</th>
                <th scope="col">Delivery</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((email) => (
                <tr key={email.id}>
                  <td>
                    {email.incident.kind === "REORDER" ? "Reorder now" : "Verify certificate stock"}
                    <small>
                      {email.incident.closedAt ? "Resolved" : "Open"} ·{" "}
                      {formatDate(email.incident.openedAt)}
                    </small>
                  </td>
                  <td>{email.toEmail}</td>
                  <td>
                    {email.status} · {email.attempts} attempts
                    {email.failure && <small>{email.failure}</small>}
                  </td>
                  <td>
                    {email.acceptedAt && `Provider accepted ${formatDate(email.acceptedAt)}`}
                    {email.status === "FAILED" && !email.incident.closedAt && (
                      <ActionForm
                        action={retryCertificateEmailAction}
                        submit="Retry certificate email"
                      >
                        <input type="hidden" name="id" value={email.id} />
                      </ActionForm>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>No standalone certificate email deliveries recorded.</p>
      )}
    </section>
  );
}
