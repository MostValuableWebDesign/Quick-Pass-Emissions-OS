import Link from "next/link";
import { formatDate } from "@/lib/time";
import { saveCertificateMonitorScheduleAction } from "@/app/certificate-monitor-schedule-actions";
import type { certificateMonitorScheduleSettings } from "@/modules/automation/certificate-monitor-schedule";
import { ReminderForm, ReminderField } from "./reminder-form";
import { ReminderSetupLink } from "./reminder-setup-link";

export function CertificateMonitorSchedule({
  settings,
}: {
  settings: Awaited<ReturnType<typeof certificateMonitorScheduleSettings>>;
}) {
  const { schedule, threshold, portal } = settings;
  const enabled = schedule?.enabled ?? false;
  const intervalHours = schedule?.intervalHours ?? 1;
  const hasAttempt = !!schedule?.lastAttemptAt;
  const lastStockCheck = portal.checkedAt ?? schedule?.lastSuccessAt?.toISOString() ?? null;
  const intervalLabel =
    intervalHours === 1 ? "every hour" : intervalHours === 4 ? "every 4 hours" : "daily";

  return (
    <section className="reminder-certificate-section" aria-labelledby="certificate-check-title">
      <div className="reminder-section-heading">
        <div>
          <h3 id="certificate-check-title">Check certificate stock</h3>
          <p>Choose how often the background job checks GCAF.</p>
        </div>
      </div>

      <div className="reminder-check-status" role="status">
        <span className={`reminder-status ${enabled ? "is-on" : "is-off"}`}>
          Saved {enabled ? "On" : "Off"}
        </span>
        {enabled ? (
          hasAttempt ? (
            <div className="reminder-status-copy">
              <strong>Schedule unverified</strong>
              <span>
                Saved frequency: {intervalLabel}. A previous attempt is recorded, but recurring
                schedule configuration is not verified.{" "}
                <ReminderSetupLink target="background-job-setup">
                  Review background job setup
                </ReminderSetupLink>
                .
              </span>
            </div>
          ) : (
            <div className="reminder-status-copy">
              <strong>Setup required</strong>
              <span>
                The setting is enabled, but no background attempt is recorded. Configure the
                scheduled job before relying on recurring checks.{" "}
                <ReminderSetupLink target="background-job-setup">
                  Finish background job setup
                </ReminderSetupLink>
                .
              </span>
            </div>
          )
        ) : (
          <div className="reminder-status-copy">
            <strong>Background checks are off</strong>
            <span>Opening the app can still refresh certificate stock.</span>
          </div>
        )}
      </div>

      {lastStockCheck ? (
        <p className="reminder-last-check">
          <strong>Last successful stock check</strong>
          <span>{formatDate(new Date(lastStockCheck))}</span>
          {portal.error && (
            <span className="reminder-inline-error">Latest issue: {portal.error}</span>
          )}
        </p>
      ) : (
        <p className="reminder-last-check" role="status">
          <strong>Last successful stock check</strong>
          <span>No successful check recorded</span>
          {portal.error && (
            <span className="reminder-inline-error">Latest issue: {portal.error}</span>
          )}
        </p>
      )}

      <ReminderForm
        action={saveCertificateMonitorScheduleAction}
        submit="Save stock check settings"
        kind="stock"
      >
        <input type="hidden" name="revision" value={schedule?.revision ?? 0} />
        <ReminderField name="enabled" label="Background checks">
          <select name="enabled" defaultValue={String(enabled)}>
            <option value="true">On</option>
            <option value="false">Off</option>
          </select>
        </ReminderField>
        <ReminderField name="intervalHours" label="Check frequency">
          <select name="intervalHours" defaultValue={String(intervalHours)}>
            <option value="1">Every hour</option>
            <option value="4">Every 4 hours</option>
            <option value="24">Daily</option>
          </select>
        </ReminderField>
        <p className="muted reminder-inline-note">
          Low-stock email uses the saved reorder threshold of{" "}
          <strong>{threshold} certificates</strong>. Update it in{" "}
          <Link href="/settings">Settings → Low certificate alert</Link>. This frequency does not
          turn on email alerts.
        </p>
      </ReminderForm>

      {schedule?.lastAttemptAt && (
        <div className="reminder-attempt-facts" aria-label="Background check record">
          <p>
            <strong>Last background attempt</strong>
            <span>{formatDate(schedule.lastAttemptAt)}</span>
          </p>
          {schedule.lastSuccessAt && (
            <p>
              <strong>Last background success</strong>
              <span>{formatDate(schedule.lastSuccessAt)}</span>
            </p>
          )}
          {schedule.lastError && (
            <p className="reminder-inline-error">
              <strong>Latest issue</strong>
              <span>{schedule.lastError}</span>
            </p>
          )}
        </div>
      )}

      <details className="reminder-disclosure reminder-setup-disclosure">
        <summary id="background-job-setup">
          <span>Background job setup</span>
          <span className="reminder-disclosure-action">View setup steps</span>
        </summary>
        <div className="reminder-disclosure-body">
          <p>
            Configure a Replit Scheduled Deployment for the published app. Run this command once per
            hour in UTC; the saved frequency determines when it contacts GCAF.
          </p>
          <dl className="reminder-job-facts">
            <dt>Schedule</dt>
            <dd>
              <code>0 * * * *</code>
            </dd>
            <dt>Time zone</dt>
            <dd>UTC</dd>
            <dt>Build command</dt>
            <dd>
              <code>pnpm --filter @workspace/quick-pass-emissions-os run db:generate</code>
            </dd>
            <dt>Run command</dt>
            <dd>
              <code>
                pnpm --filter @workspace/quick-pass-emissions-os run certificate-check-job
              </code>
            </dd>
          </dl>
          <p className="muted">
            Use the production database and GCAF login settings. Saving this form does not create or
            start a deployment. Keep the current Autoscale website unchanged; verify that a separate
            scheduled job can use its production database before configuring it.
          </p>
        </div>
      </details>
    </section>
  );
}
