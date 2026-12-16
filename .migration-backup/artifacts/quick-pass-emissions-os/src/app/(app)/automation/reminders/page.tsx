import { requireRole } from "@/lib/require-role";
import Link from "next/link";
import { automationSettings } from "@/modules/automation/service";
import { reminderKinds } from "@/modules/automation/rules";
import { PageHeader } from "@/components/shared";
import { ReminderPolicyForm } from "@/components/reminder-policy-form";
import { ReminderForm, ReminderField } from "@/components/reminder-form";
import { lowVolumeSettings } from "@/modules/automation/low-volume";
import { saveLowVolumeAlert } from "@/app/low-volume-actions";
import { formatDate } from "@/lib/time";
import { certificateEmailSettings } from "@/modules/automation/certificate-email-settings";
import { CertificateEmailPolicy } from "@/components/certificate-email-policy";
import { certificateMonitorScheduleSettings } from "@/modules/automation/certificate-monitor-schedule";
import { CertificateMonitorSchedule } from "@/components/certificate-monitor-schedule";
import { businessFeaturePolicy } from "@/modules/business-features/policy";
import { currentBusinessId } from "@/lib/tenancy/scope";
import { cadenceLabel } from "@/modules/schedules/calendar";
import { defaultTiming } from "@/modules/schedules/workspace";
import { db } from "@/lib/db";
import "./reminder-policies.css";
export const metadata = { title: "Automated reminders" };

export default async function AutomationReminders({
  searchParams,
}: {
  searchParams: Promise<{ deliveryPage?: string }>;
}) {
  const user = await requireRole(["OWNER"]);
  const query = await searchParams;
  const featurePolicy = await businessFeaturePolicy(db);
  const settings = await automationSettings(user.id);
  const staffing = featurePolicy.features.staffingAlerts ? await lowVolumeSettings(user.id) : null;
  const staffingTiming = staffing
    ? await db.workspaceJobSchedule.findUnique({
        where: { businessId_kind: { businessId: await currentBusinessId(), kind: "STAFFING" } },
      })
    : null;
  const certificateEmails = await certificateEmailSettings(
    user.id,
    Number(query.deliveryPage ?? 1),
  );
  const certificateSchedule = await certificateMonitorScheduleSettings(user.id);

  return (
    <div className="reminder-page">
      <PageHeader
        title="Automated reminders"
        description="Review this business’s rules for alerts and their delivery."
      />
      <section className="reminder-certificate-card" aria-labelledby="certificate-monitor-title">
        {!certificateSchedule.portal.connected ? (
          <div className="reminder-certificate-overview">
            <h2 id="certificate-monitor-title">GCAF not connected</h2>
            <p className="reminder-certificate-intro">
              This business has no verified GCAF connection. Certificate schedules, thresholds, and
              email delivery are unavailable.
            </p>
            <Link className="reminder-fact-link" href="/settings">
              Review business settings
            </Link>
          </div>
        ) : (
          <>
            <div className="reminder-certificate-overview">
              <h2 id="certificate-monitor-title">Certificate monitoring</h2>
              <p className="reminder-certificate-intro">
                Saved preferences and confirmed background activity are shown separately.
              </p>
              <div className="reminder-facts" aria-label="Certificate monitoring summary">
                <div className="reminder-fact">
                  <span>Background checks</span>
                  <strong>{certificateSchedule.schedule?.enabled ? "On" : "Off"}</strong>
                </div>
                <div className="reminder-fact">
                  <span>Email alerts</span>
                  <strong>{certificateEmails.policy?.active ? "On" : "Off"}</strong>
                </div>
                <div className="reminder-fact">
                  <span>Reorder at</span>
                  <strong>{certificateSchedule.threshold} certificates</strong>
                  <Link className="reminder-fact-link" href="/settings">
                    Settings → Low certificate alert
                  </Link>
                </div>
              </div>
            </div>
            <CertificateMonitorSchedule settings={certificateSchedule} />
            <CertificateEmailPolicy
              settings={certificateEmails}
              historyOpen={query.deliveryPage !== undefined}
            />
          </>
        )}
      </section>

      {staffing ? (
        <section className="reminder-staffing-card" aria-labelledby="staffing-alert-title">
          <div className="reminder-staffing-heading">
            <div>
              <p className="reminder-eyebrow">Daily operation</p>
              <h2 id="staffing-alert-title">Low-volume staffing alert</h2>
              <p className="reminder-rule-summary">
                {staffing.policy ? (
                  <>
                    At <strong>{staffing.policy.threshold} or fewer paid tests</strong>, review
                    coverage for <strong>{staffing.policy.employeeName}</strong>. Free retests and
                    aborted tests are excluded.
                  </>
                ) : (
                  <>
                    Staffing alert not configured.{" "}
                    <Link href="#staffing-policy-form">Set this business’s policy</Link>.
                  </>
                )}
              </p>
            </div>
            <span
              className={`reminder-status ${staffing.policy && staffing.settings?.active ? "is-on" : "is-off"}`}
              role="status"
            >
              {!staffing.policy ? "Not configured" : staffing.settings?.active ? "Saved On" : "Off"}
            </span>
          </div>
          {staffing.employees.length === 0 && (
            <p className="reminder-rule-summary">
              Add an active employee before choosing who this policy should cover.{" "}
              <Link href="/employees">Manage employees</Link>
            </p>
          )}
          <div className="reminder-staffing-meta">
            <p>
              {cadenceLabel(
                staffingTiming?.time ?? defaultTiming.STAFFING.time,
                staffingTiming?.weekdays ?? defaultTiming.STAFFING.weekdays,
              )}{" "}
              · Operating days only
            </p>
            <Link href="/automation">Edit staffing schedule</Link>
            {staffing.latest ? (
              <p role="status">
                <strong>Last check:</strong> {formatDate(staffing.latest.at)}
                {staffing.latest.details.status
                  ? ` · ${staffing.latest.details.status.replaceAll("_", " ").toLowerCase()}`
                  : ""}
                {staffing.latest.details.message ? ` · ${staffing.latest.details.message}` : ""}
              </p>
            ) : (
              <p role="status">
                <strong>Last check:</strong> No checks recorded
              </p>
            )}
          </div>
          {staffing.settings?.active && (
            <p className="reminder-inline-note">
              <strong>
                {staffing.latest ? "Schedule unverified." : "No automatic check recorded."}
              </strong>{" "}
              {staffing.latest
                ? "A previous check is recorded, but recurring checks are not confirmed."
                : "The alert is saved, but an automatic check has not run yet."}
            </p>
          )}
          <details className="reminder-disclosure" id="staffing-policy-form">
            <summary>
              <span>Edit alert</span>
              <span className="reminder-disclosure-action">Edit</span>
            </summary>
            <div className="reminder-disclosure-body">
              <p className="muted">
                Saving alert preferences does not confirm a background check is scheduled. Checks
                can retry within the 15-minute window using data through its scheduled start.
                Missing, stale or incomplete data never counts as zero.
              </p>
              <ReminderForm
                action={saveLowVolumeAlert}
                submit="Save staffing alert"
                kind="staffing"
              >
                <label className="field">
                  <span>Paid-test threshold</span>
                  <input
                    name="threshold"
                    type="number"
                    min={0}
                    max={10000}
                    step={1}
                    defaultValue={staffing.policy?.threshold ?? ""}
                    required
                  />
                </label>
                <label className="field">
                  <span>Employee for coverage review</span>
                  <select
                    name="employeeId"
                    defaultValue={staffing.policy?.employeeId ?? ""}
                    required
                  >
                    <option value="" disabled>
                      Select an active employee
                    </option>
                    {staffing.employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Staffing recommendation</span>
                  <select
                    name="recommendation"
                    defaultValue={staffing.policy?.recommendation ?? "REVIEW_COVERAGE"}
                    required
                  >
                    <option value="REVIEW_COVERAGE">Review coverage</option>
                    <option value="CONSIDER_EARLY_DEPARTURE">Consider an early departure</option>
                  </select>
                </label>
                {!staffing.employees.length && (
                  <p className="muted">Add an active employee before saving a staffing policy.</p>
                )}
                <ReminderField
                  label="Send alert email to"
                  type="email"
                  name="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  defaultValue={staffing.settings?.email ?? ""}
                  required
                  maxLength={254}
                />
                <label className="reminder-check-label">
                  <input
                    type="checkbox"
                    name="active"
                    defaultChecked={staffing.settings?.active ?? false}
                  />
                  <span>Enable in-app and automatic email alerts for my account</span>
                </label>
              </ReminderForm>
              <p className="muted reminder-fine-print">
                Saving this policy does not contact the selected employee or change employee pay.
                Automatic email requires a configured business email connection.
              </p>
            </div>
          </details>
        </section>
      ) : (
        <section className="reminder-staffing-card" aria-labelledby="staffing-alert-title">
          <h2 id="staffing-alert-title">Low-volume staffing alert</h2>
          <p>
            Staffing alerts are off for this business. Scheduled checks and email delivery are
            disabled.
          </p>
          <Link href="/settings">Enable Staffing alerts in Business Features</Link>
        </section>
      )}

      <section className="reminder-policy-list" aria-label="Due-date reminder rules">
        {reminderKinds.map((kind) => {
          const current = settings.policies.find((policy) => policy.kind === kind);
          const label = kind.charAt(0) + kind.slice(1).toLowerCase();
          return (
            <details className="reminder-policy-row" id={`policy-${kind.toLowerCase()}`} key={kind}>
              <summary>
                <span className="reminder-policy-name">{label}</span>
                <span className={`reminder-status ${current?.active ? "is-on" : "is-off"}`}>
                  {current?.active ? "On" : "Off"}
                </span>
                <span className="reminder-policy-note">
                  {current ? `Revision ${current.revision}` : "Not configured"}
                  {kind === "DEALER" ? " · Authorized recipients only" : " · Bookkeepers excluded"}
                </span>
                <span className="reminder-disclosure-action">Edit</span>
              </summary>
              <div className="reminder-policy-form">
                <ReminderPolicyForm
                  kind={kind}
                  current={current}
                  recipients={settings.recipients}
                />
              </div>
            </details>
          );
        })}
      </section>
      <p className="muted reminder-policy-footnote">
        Open a reminder row to edit its settings. Nothing changes until you save.
      </p>
    </div>
  );
}
