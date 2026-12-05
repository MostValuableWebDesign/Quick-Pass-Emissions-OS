import { requireRole } from "@/lib/require-role";
import Link from "next/link";
import { automationSettings } from "@/modules/automation/service";
import { reminderKinds } from "@/modules/automation/rules";
import { PageHeader } from "@/components/shared";
import { ReminderPolicyForm } from "@/components/reminder-policy-form";
import { ReminderForm, ReminderField } from "@/components/reminder-form";
import { ReminderSetupLink } from "@/components/reminder-setup-link";
import { lowVolumeSettings } from "@/modules/automation/low-volume";
import { saveLowVolumeAlert } from "@/app/low-volume-actions";
import { formatDate } from "@/lib/time";
import { staffingSchedule } from "@/modules/automation/staffing-job";
import { certificateEmailSettings } from "@/modules/automation/certificate-email-settings";
import { CertificateEmailPolicy } from "@/components/certificate-email-policy";
import { certificateMonitorScheduleSettings } from "@/modules/automation/certificate-monitor-schedule";
import { CertificateMonitorSchedule } from "@/components/certificate-monitor-schedule";
import { LOW_VOLUME_PAID_TEST_THRESHOLD } from "@/modules/automation/low-volume-rules";
import "./reminder-policies.css";

export default async function AutomationReminders({
  searchParams,
}: {
  searchParams: Promise<{ deliveryPage?: string }>;
}) {
  const user = await requireRole(["OWNER"]);
  const query = await searchParams;
  const settings = await automationSettings(user.id);
  const staffing = await lowVolumeSettings(user.id);
  const certificateEmails = await certificateEmailSettings(
    user.id,
    Number(query.deliveryPage ?? 1),
  );
  const certificateSchedule = await certificateMonitorScheduleSettings(user.id);

  return (
    <div className="reminder-page">
      <PageHeader
        title="Reminder policies"
        description="A clear read on certificate stock, alert delivery and due-date reminders."
      />
      <section className="reminder-certificate-card" aria-labelledby="certificate-monitor-title">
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
      </section>

      <section className="reminder-staffing-card" aria-labelledby="staffing-alert-title">
        <div className="reminder-staffing-heading">
          <div>
            <p className="reminder-eyebrow">Daily operation</p>
            <h2 id="staffing-alert-title">2 PM staffing alert</h2>
            <p className="reminder-rule-summary">
              At <strong>{LOW_VOLUME_PAID_TEST_THRESHOLD} or fewer paid tests</strong>, consider
              sending Clinton home. Free retests and aborted tests are excluded.
            </p>
          </div>
          <span
            className={`reminder-status ${staffing.settings?.active ? "is-on" : "is-off"}`}
            role="status"
          >
            {staffing.settings?.active ? "Saved On" : "Off"}
          </span>
        </div>
        <div className="reminder-staffing-meta">
          <p>2:00 PM Eastern · Operating days only · Closures respected</p>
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
            <strong>{staffing.latest ? "Schedule unverified." : "Setup required."}</strong>{" "}
            {staffing.latest
              ? "A recorded check does not confirm a recurring schedule."
              : "No background check has been recorded."}{" "}
            <ReminderSetupLink target="staffing-job-setup">
              Review staffing job setup
            </ReminderSetupLink>
            .
          </p>
        )}
        <details className="reminder-disclosure">
          <summary>
            <span>Edit alert</span>
            <span className="reminder-disclosure-action">Edit</span>
          </summary>
          <div className="reminder-disclosure-body">
            <p className="muted">
              Saving alert preferences does not confirm a background check is scheduled. Checks can
              retry until 2:15 PM using data through 2:00 PM. Missing, stale or incomplete data
              never counts as zero.
            </p>
            <ReminderForm action={saveLowVolumeAlert} submit="Save staffing alert" kind="staffing">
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
              Sender: qpemissions@gmail.com. Texts and calls are not connected. This does not
              contact Clinton or change employee pay.
            </p>
          </div>
        </details>
        <details className="reminder-disclosure reminder-schedule-details">
          <summary id="staffing-job-setup">
            <span>Background job setup</span>
            <span className="reminder-disclosure-action">View steps</span>
          </summary>
          <div className="reminder-disclosure-body">
            <p>
              Use a separate Scheduled deployment in Publishing. Do not replace the web deployment;
              saving alert settings does not activate a scheduler.
            </p>
            <dl className="reminder-job-facts">
              <dt>Schedule</dt>
              <dd>
                <code>{staffingSchedule.cron}</code>
              </dd>
              <dt>Time zone</dt>
              <dd>{staffingSchedule.timezone}</dd>
              <dt>Build command</dt>
              <dd>
                <code>{staffingSchedule.build}</code>
              </dd>
              <dt>Run command</dt>
              <dd>
                <code>{staffingSchedule.run}</code>
              </dd>
            </dl>
            <p className="muted">
              Use the same business database and Gmail connection as the app. Confirm a completed
              check here before relying on alerts.
            </p>
          </div>
        </details>
      </section>

      <section className="reminder-policy-list" aria-label="Due-date reminder policies">
        {reminderKinds.map((kind) => {
          const current = settings.policies.find((policy) => policy.kind === kind);
          const label = kind.charAt(0) + kind.slice(1).toLowerCase();
          return (
            <details className="reminder-policy-row" key={kind}>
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
