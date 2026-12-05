import { formatDate } from "@/lib/time";
import { saveCertificateMonitorScheduleAction } from "@/app/certificate-monitor-schedule-actions";
import type { certificateMonitorScheduleSettings } from "@/modules/automation/certificate-monitor-schedule";
import { ReminderForm, ReminderField } from "./reminder-form";

export function CertificateMonitorSchedule({
  settings,
}: {
  settings: Awaited<ReturnType<typeof certificateMonitorScheduleSettings>>;
}) {
  const { schedule, portal } = settings;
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
                checks are not confirmed.
              </span>
            </div>
          ) : (
            <div className="reminder-status-copy">
              <strong>Setup required</strong>
              <span>This setting is enabled, but no automatic check has been recorded yet.</span>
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
        <ReminderField
          as="select"
          name="enabled"
          label="Background checks"
          defaultValue={String(enabled)}
        >
          <option value="true">On</option>
          <option value="false">Off</option>
        </ReminderField>
        <ReminderField
          as="select"
          name="intervalHours"
          label="Check frequency"
          defaultValue={String(intervalHours)}
        >
          <option value="1">Every hour</option>
          <option value="4">Every 4 hours</option>
          <option value="24">Daily</option>
        </ReminderField>
        <p className="muted reminder-inline-note">
          Low-stock alerts use the reorder threshold shown above. This frequency does not turn on
          email alerts. Checks run Monday–Friday, 8 AM–6 PM, and Saturday, 8 AM–5 PM. Sundays and
          recorded closed days are skipped (Eastern Time).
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
    </section>
  );
}
