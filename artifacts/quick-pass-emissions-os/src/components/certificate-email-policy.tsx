import Link from "next/link";
import type { ReactNode } from "react";
import { ActionForm } from "./action-form";
import { ReminderForm, ReminderRecipientFields } from "./reminder-form";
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
  const { policy, recipients, configured } = settings;
  const enabled = policy?.active ?? false;

  return (
    <section
      className="reminder-certificate-section reminder-email-section"
      aria-labelledby="certificate-email-title"
    >
      <div className="reminder-section-heading">
        <div>
          <h3 id="certificate-email-title">Send certificate emails</h3>
          <p>
            Standalone notices for reorder or stale-stock incidents, to selected
            recipients.
          </p>
        </div>
      </div>

      <div className="reminder-check-status" role="status">
        <span className={`reminder-status ${enabled ? "is-on" : "is-off"}`}>
          Saved {enabled ? "On" : "Off"}
        </span>
        {enabled && !configured ? (
          <div className="reminder-status-copy">
            <strong>Setup required</strong>
            <span>
              Email alerts are enabled, but a public HTTPS app URL is required
              for certificate links. Add it to the app&apos;s email settings
              before delivery.
            </span>
          </div>
        ) : (
          <div className="reminder-status-copy">
            <strong>
              {enabled ? "Certificate sender" : "Email alerts are off"}:{" "}
              {settings.senderEmail}
            </strong>
            <span>
              The app checks the connected Gmail account before sending and
              checks Gmail Sent before retrying. Gmail acceptance does not
              confirm inbox delivery.
            </span>
          </div>
        )}
      </div>

      <ReminderForm
        action={saveCertificateEmailAction}
        submit="Save email settings"
        kind="email"
      >
        <input type="hidden" name="revision" value={policy?.revision ?? 0} />
        <label className="reminder-check-label">
          <input
            type="checkbox"
            role="switch"
            name="active"
            value="true"
            defaultChecked={enabled}
          />
          <span>Email alerts</span>
        </label>
        <ReminderRecipientFields>
          <div className="reminder-recipient-list">
            {recipients.map((user) => (
              <label className="reminder-recipient-option" key={user.id}>
                <input
                  type="checkbox"
                  name="recipients"
                  value={user.id}
                  defaultChecked={policy?.recipients.includes(user.id) ?? false}
                />
                <span>{user.name}</span>
                <small>{user.role === "ADMIN" ? "Manager" : "Owner"}</small>
              </label>
            ))}
          </div>
        </ReminderRecipientFields>
      </ReminderForm>

      <p className="reminder-inline-note">
        One email per recipient per reorder or stale-stock incident. Stale-stock
        emails wait for business operating hours in {TIMEZONE}; forecasts remain
        in Daily Owner Email.
      </p>
    </section>
  );
}

export function CertificateEmailHistory({
  settings,
  historyOpen = false,
  stockHistory,
}: {
  settings: Awaited<ReturnType<typeof certificateEmailSettings>>;
  historyOpen?: boolean;
  stockHistory: ReactNode;
}) {
  const {
    deliveries,
    latestDelivery: latest,
    deliveryPage,
    deliveryPages,
    deliveryCount,
  } = settings;
  return (
    <details
      className="reminder-disclosure reminder-history-disclosure"
      open={historyOpen || deliveryPage > 1}
    >
      <summary>
        <span id="certificate-delivery-history">
          Certificate checks &amp; email history
        </span>
        <span className="reminder-disclosure-action">
          {deliveryCount} email records
        </span>
      </summary>
      <div className="reminder-disclosure-body">
        {stockHistory}
        <div className="reminder-latest-delivery" aria-live="polite">
          <strong>Most recent email record</strong>
          {latest ? (
            <div className="reminder-delivery-summary">
              <span className="reminder-delivery-kind">
                {latest.incident.kind === "REORDER"
                  ? "Reorder"
                  : "Verify certificate stock"}
              </span>
              <span>{latest.toEmail}</span>
              <span>
                {latest.status} · {latest.attempts}{" "}
                {latest.attempts === 1 ? "attempt" : "attempts"}
              </span>
              <span>
                {latest.createdAt
                  ? formatDate(latest.createdAt)
                  : "Time unavailable"}
              </span>
              {latest.acceptedAt ? (
                <span className="reminder-delivery-note">
                  Provider accepted {formatDate(latest.acceptedAt)}; inbox
                  delivery is not confirmed.
                </span>
              ) : (
                <span className="reminder-delivery-note">
                  {latest.status === "REVIEW"
                    ? "Gmail may have sent this. Wait five minutes, then check Gmail Sent before retrying."
                    : latest.status === "FAILED"
                      ? "Gmail did not accept this attempt; check the connected account before retrying."
                      : "No Gmail acceptance is recorded yet."}
                </span>
              )}
            </div>
          ) : (
            <p className="muted">No certificate email records yet.</p>
          )}
        </div>

        <p className="muted">
          Stock counts are up to date for five minutes after a successful check.
          That freshness rule is separate from the check frequency. No
          certificate purchases are automatic. Gmail acceptance is not proof of
          inbox delivery. If Gmail does not confirm a send, the record pauses
          for five minutes. The retry action checks Gmail Sent for that exact
          alert before queuing another attempt; retries are available for 23
          hours after the first attempt.
        </p>
        {deliveries.length ? (
          <ul className="reminder-delivery-history">
            {deliveries.map((email) => (
              <li key={email.id} className="reminder-delivery-record">
                <div className="reminder-delivery-record-heading">
                  <strong>
                    {email.incident.kind === "REORDER"
                      ? "Reorder"
                      : "Verify certificate stock"}
                  </strong>
                  <span>{email.status}</span>
                </div>
                <dl>
                  <div>
                    <dt>Recipient</dt>
                    <dd>{email.toEmail}</dd>
                  </div>
                  <div>
                    <dt>Created</dt>
                    <dd>
                      {email.createdAt
                        ? formatDate(email.createdAt)
                        : "Time unavailable"}
                    </dd>
                  </div>
                  <div>
                    <dt>Incident</dt>
                    <dd>
                      {email.incident.closedAt ? "Resolved" : "Open"} · opened{" "}
                      {formatDate(email.incident.openedAt)}
                    </dd>
                  </div>
                  <div>
                    <dt>Attempts</dt>
                    <dd>{email.attempts}</dd>
                  </div>
                  {email.acceptedAt && (
                    <div>
                      <dt>Provider accepted</dt>
                      <dd>
                        {formatDate(email.acceptedAt)} · inbox not confirmed
                      </dd>
                    </div>
                  )}
                  {email.failure && (
                    <div>
                      <dt>Latest issue</dt>
                      <dd>{email.failure}</dd>
                    </div>
                  )}
                </dl>
                {(email.status === "FAILED" || email.status === "REVIEW") &&
                  !email.incident.closedAt && (
                    <ActionForm
                      action={retryCertificateEmailAction}
                      submit="Check Gmail Sent and retry"
                      className="reminder-retry-form"
                    >
                      <input type="hidden" name="id" value={email.id} />
                    </ActionForm>
                  )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No delivery history to show.</p>
        )}
        {deliveryPages > 1 && (
          <nav
            className="reminder-history-pagination"
            aria-label="Delivery history pages"
          >
            {deliveryPage > 1 && (
              <Link
                href={`?deliveryPage=${deliveryPage - 1}#certificate-delivery-history`}
                scroll={false}
              >
                Newer records
              </Link>
            )}
            <span>
              Page {deliveryPage} of {deliveryPages}
            </span>
            {deliveryPage < deliveryPages && (
              <Link
                href={`?deliveryPage=${deliveryPage + 1}#certificate-delivery-history`}
                scroll={false}
              >
                Older records
              </Link>
            )}
          </nav>
        )}
      </div>
    </details>
  );
}
