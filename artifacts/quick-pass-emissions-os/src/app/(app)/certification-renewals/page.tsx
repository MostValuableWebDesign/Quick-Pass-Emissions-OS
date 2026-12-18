import Link from "next/link";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/shared";
import { RecordLink } from "@/components/record-link";
import { manager } from "@/lib/access";
import {
  confirmCertificationRenewalDate,
  recordCertificationApplicationSubmitted,
  saveCertificationRenewalProgress,
} from "@/app/actions";
import {
  readCertificationRenewals,
  type CertificationRenewalItem,
} from "@/modules/renewals/service";
import { renewalDateStatusLabel } from "@/modules/renewals/rules";
import "./renewals.css";

const timestampFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  dateStyle: "medium",
  timeStyle: "short",
});

function expirationBadge(status: string) {
  if (status === "EXPIRED") return "danger";
  if (status === "FILING_DEADLINE_PASSED") return "danger";
  if (status === "DUE_SOON" || status === "FILING_DEADLINE_APPROACHING")
    return "amber";
  if (status === "CURRENT" || status === "APPLICATION_SUBMITTED")
    return "green";
  return "neutral";
}

function formatDate(value: string | null) {
  return value || "Expiration date missing";
}

function formatCompactExpirationDate(value: string | null) {
  return value?.trim() || "—";
}

function statusLabel(item: CertificationRenewalItem) {
  if (item.isGeorgia && item.dateStatus === "EXPIRED") return "Expired";
  return renewalDateStatusLabel(item.dateStatus, item.daysRemaining);
}

export default async function CertificationRenewalsPage() {
  const actor = await manager();
  const data = await readCertificationRenewals(actor.id);
  return (
    <>
      <PageHeader
        title="Certification & Renewals"
        description={
          data.inspectorCertificationEnabled
            ? data.isGeorgia
              ? "Track Georgia station authorization and inspector renewals, including filing deadlines."
              : "Track station authorization and active staff certification renewals."
            : "Station authorization remains visible. Inspector certification tracking is turned off."
        }
      />
      {!data.inspectorCertificationEnabled && actor.role === "OWNER" && (
        <section className="card card-body">
          <p>
            Inspector certification records are hidden while that feature is
            off.
          </p>
          <Link href="/settings">Open Business Features</Link>
        </section>
      )}
      {!data.isGeorgia && (
        <section
          className="card card-body"
          aria-label="Georgia filing deadline unavailable"
        >
          <p>
            <strong>No Georgia filing deadline is shown.</strong> This station
            has neither a verified GCAF connection nor an owner-confirmed
            Georgia emissions program. The app does not infer the program from
            the station name, address or number.
          </p>
          <p className="muted">
            An owner can confirm the active station’s program in Business
            settings. Until then, “File by” stays blank and Georgia filing
            warnings are not created.
          </p>
          <Link href="/settings#station-emissions-program">
            Confirm station emissions program
          </Link>
        </section>
      )}
      <section className="renewal-summary" aria-label="Renewal alert timing">
        <p>
          {data.isGeorgia
            ? `Georgia filing deadlines are 30 calendar days before expiration. Needs Attention starts ${data.advanceDays} days before expiration (60 by default). Automated reminders can start warnings earlier; a later preference cannot move a filing warning past the File by date.`
            : `Dashboard alerts include expired records and dates within ${data.advanceDays} days. This follows the existing Certification reminder policy; when no policy is set, Dashboard uses its 30-day window.`}
        </p>
        {data.isGeorgia && (
          <nav
            className="renewal-instructions"
            aria-label="Official GCAF renewal instructions"
          >
            <a
              href="https://cleanairforce.com/stations/owners-managers/recertify-your-station"
              target="_blank"
              rel="noreferrer"
            >
              Station authorization renewal instructions
            </a>
            {data.inspectorCertificationEnabled && (
              <a
                href="https://cleanairforce.com/stations/inspectors/renew-your-certification"
                target="_blank"
                rel="noreferrer"
              >
                Inspector certification renewal instructions
              </a>
            )}
          </nav>
        )}
        {actor.role === "OWNER" && (
          <Link href="/automation#notification-policies">
            View automated reminder policies
          </Link>
        )}
      </section>

      {data.items.length ? (
        <section
          className="renewal-list"
          aria-label="Certification and renewal records"
        >
          {data.items.map((item) => (
            <article className="card renewal-card" id={item.key} key={item.key}>
              <div className="renewal-row">
                <div className="renewal-identity">
                  <p className="renewal-kind">
                    {item.source === "STATION_AUTHORIZATION"
                      ? "Station authorization"
                      : "Inspector certification"}
                  </p>
                  <h2>{item.title}</h2>
                </div>
                <div className="renewal-field renewal-field-filing">
                  <span className="renewal-field-label">File by</span>
                  <strong>
                    {formatCompactExpirationDate(item.fileByDate)}
                  </strong>
                </div>
                <div className="renewal-field renewal-field-date">
                  <span className="renewal-field-label">Expires on</span>
                  <strong>
                    {formatCompactExpirationDate(item.expirationDate)}
                  </strong>
                </div>
                <div className="renewal-field renewal-field-status">
                  <span className="renewal-field-label">Renewal status</span>
                  <span className={`badge ${expirationBadge(item.dateStatus)}`}>
                    {statusLabel(item)}
                  </span>
                  {item.applicationSubmittedOn && (
                    <span className="renewal-submission-note">
                      Complete application submitted{" "}
                      {item.applicationSubmittedOn}
                    </span>
                  )}
                </div>
                <div className="renewal-field renewal-field-owner">
                  <span className="renewal-field-label">Renewal owner</span>
                  <strong>{item.ownerName || "Unassigned"}</strong>
                </div>
                <details className="renewal-edit">
                  <summary className="button button-outline renewal-edit-toggle">
                    <span className="renewal-edit-label renewal-edit-label-closed">
                      Edit
                    </span>
                    <span className="renewal-edit-label renewal-edit-label-open">
                      Close
                    </span>
                  </summary>
                  <div className="renewal-edit-panel">
                    {item.editable ? (
                      <div className="renewal-actions">
                        <section
                          aria-label={`Assign renewal owner and progress for ${item.title}`}
                        >
                          <h3>Renewal owner and progress</h3>
                          <ActionForm
                            action={saveCertificationRenewalProgress}
                            submit="Save renewal details"
                            className="renewal-form"
                          >
                            <input
                              type="hidden"
                              name="source"
                              value={item.source}
                            />
                            {item.employeeId && (
                              <input
                                type="hidden"
                                name="employeeId"
                                value={item.employeeId}
                              />
                            )}
                            <Field label="Renewal owner">
                              <select
                                name="ownerId"
                                defaultValue={item.ownerId || ""}
                              >
                                <option value="">Unassigned</option>
                                {data.managers.map((user) => (
                                  <option
                                    value={user.id}
                                    key={user.id}
                                    disabled={
                                      !user.active && user.id !== item.ownerId
                                    }
                                  >
                                    {user.name}
                                    {!user.active ? " · inactive" : ""}
                                  </option>
                                ))}
                              </select>
                            </Field>
                            <Field label="Renewal progress">
                              <select
                                name="progress"
                                defaultValue={item.progress}
                              >
                                {!item.applicationSubmittedOn && (
                                  <option value="NOT_STARTED">
                                    Not started
                                  </option>
                                )}
                                <option value="IN_PROGRESS">In progress</option>
                              </select>
                            </Field>
                          </ActionForm>
                        </section>

                        {item.isGeorgia && actor.role === "OWNER" && (
                          <section
                            aria-label={`Record a complete application submission for ${item.title}`}
                          >
                            <h3>Complete application submitted</h3>
                            <p className="muted">
                              Recording submission clears filing reminders but
                              does not change the current expiration. Keep it
                              visible until the renewal is confirmed.
                            </p>
                            <ActionForm
                              action={recordCertificationApplicationSubmitted}
                              submit={
                                item.applicationSubmittedOn
                                  ? "Update submission date"
                                  : "Record submitted application"
                              }
                              className="renewal-form"
                            >
                              <input
                                type="hidden"
                                name="source"
                                value={item.source}
                              />
                              {item.employeeId && (
                                <input
                                  type="hidden"
                                  name="employeeId"
                                  value={item.employeeId}
                                />
                              )}
                              <Field label="Complete application submitted on">
                                <input
                                  name="submittedOn"
                                  type="date"
                                  defaultValue={
                                    item.applicationSubmittedOn ?? data.today
                                  }
                                  max={data.today}
                                  required
                                />
                              </Field>
                            </ActionForm>
                          </section>
                        )}

                        <section
                          aria-label={`Record a confirmed expiration date for ${item.title}`}
                        >
                          <h3>
                            {item.expirationDate
                              ? "Confirm a renewed expiration date"
                              : "Record expiration date"}
                          </h3>
                          <p className="muted">
                            {item.expirationDate
                              ? "Enter the new date only after the renewal is confirmed. The prior date and update history will be kept."
                              : "Enter the expiration date shown on the authorization or certification. Missing dates are not treated as current."}
                          </p>
                          <ActionForm
                            action={confirmCertificationRenewalDate}
                            submit="Save confirmed expiration"
                            className="renewal-form renewal-date-form"
                            confirmOnSubmit="This replaces the current expiration date. The previous date and who recorded the change will remain in renewal history."
                            confirmEyebrow="Confirm renewal date"
                            confirmTitle="Save this expiration date?"
                            confirmConfirmLabel="Save confirmed date"
                            confirmCancelLabel="Go back"
                          >
                            <input
                              type="hidden"
                              name="source"
                              value={item.source}
                            />
                            {item.employeeId && (
                              <input
                                type="hidden"
                                name="employeeId"
                                value={item.employeeId}
                              />
                            )}
                            <Field label="New expiration date">
                              <input
                                name="expirationDate"
                                type="date"
                                min={
                                  item.expirationDate ? data.today : undefined
                                }
                                required
                              />
                            </Field>
                          </ActionForm>
                        </section>
                      </div>
                    ) : (
                      <p className="renewal-access-note">
                        An owner must update renewals for this privileged staff
                        account.
                      </p>
                    )}

                    {item.employeeId && (
                      <p className="renewal-staff-link">
                        <RecordLink href={`/employees/${item.employeeId}`}>
                          View employee record
                        </RecordLink>
                      </p>
                    )}

                    <details className="renewal-history">
                      <summary>Renewal history ({item.history.length})</summary>
                      {item.history.length ? (
                        <ol>
                          {item.history.map((event) => (
                            <li key={event.id}>
                              <div>
                                <strong>
                                  {formatDate(event.previousExpiration)} →{" "}
                                  {formatDate(event.newExpiration)}
                                </strong>
                                <span>
                                  Progress:{" "}
                                  {event.previousProgress?.replaceAll(
                                    "_",
                                    " ",
                                  ) || "—"}{" "}
                                  →{" "}
                                  {event.newProgress?.replaceAll("_", " ") ||
                                    "—"}
                                </span>
                                {(event.previousApplicationSubmittedOn ||
                                  event.newApplicationSubmittedOn) && (
                                  <span>
                                    Complete application submitted:{" "}
                                    {event.previousApplicationSubmittedOn ||
                                      "—"}{" "}
                                    → {event.newApplicationSubmittedOn || "—"}
                                  </span>
                                )}
                                {(event.previousOwnerName ||
                                  event.newOwnerName) && (
                                  <span>
                                    Owner:{" "}
                                    {event.previousOwnerName || "Unassigned"} →{" "}
                                    {event.newOwnerName || "Unassigned"}
                                  </span>
                                )}
                              </div>
                              <p>
                                Recorded by {event.actorName} ·{" "}
                                <time dateTime={event.createdAt}>
                                  {timestampFormat.format(
                                    new Date(event.createdAt),
                                  )}
                                </time>
                              </p>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p className="muted">
                          No renewal changes have been recorded.
                        </p>
                      )}
                    </details>
                  </div>
                </details>
              </div>
            </article>
          ))}
        </section>
      ) : (
        <section className="card renewal-empty">
          <h2>No active certifications to track</h2>
          <p>
            Add inspector expiration dates in the employee records. Station
            authorization remains listed even when its expiration date has not
            been entered.
          </p>
        </section>
      )}
    </>
  );
}
