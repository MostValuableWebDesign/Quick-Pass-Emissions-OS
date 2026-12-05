import Link from "next/link";
import { formatDate } from "@/lib/time";
import { saveCertificateMonitorScheduleAction } from "@/app/certificate-monitor-schedule-actions";
import type { certificateMonitorScheduleSettings } from "@/modules/automation/certificate-monitor-schedule";
import { ActionForm, Field } from "./action-form";

export function CertificateMonitorSchedule({
  settings,
}: {
  settings: Awaited<ReturnType<typeof certificateMonitorScheduleSettings>>;
}) {
  const { schedule, threshold } = settings;
  const enabled = schedule?.enabled ?? false;
  const intervalHours = schedule?.intervalHours ?? 1;
  return (
    <section className="card card-body space-bottom" aria-labelledby="certificate-monitor-title">
      <h2 id="certificate-monitor-title">Background certificate checks</h2>
      <p>
        Choose how often the background job checks GCAF when nobody is using the app. Daily means
        once every 24 hours. Opening the app can also refresh the balance.
      </p>
      <p role="status">
        {enabled
          ? `Saved check interval: ${intervalHours === 1 ? "every hour" : intervalHours === 4 ? "every 4 hours" : "daily"}. It will run after the background job is configured.`
          : "Background checks are off until you save an enabled interval."}
      </p>
      <p>
        Low-stock email uses the existing reorder threshold:{" "}
        <strong>{threshold} certificates</strong>. Change it in{" "}
        <Link href="/settings">Settings → Low certificate alert</Link>.
      </p>
      {schedule?.lastSuccessAt && (
        <p className="muted">
          Last successful GCAF check: {formatDate(schedule.lastSuccessAt)}
          {schedule.lastError && ` · Latest issue: ${schedule.lastError}`}
        </p>
      )}
      {schedule?.lastError && !schedule.lastSuccessAt && (
        <p className="notice warning">Latest check issue: {schedule.lastError}</p>
      )}
      <ActionForm action={saveCertificateMonitorScheduleAction} submit="Save background schedule">
        <input type="hidden" name="revision" value={schedule?.revision ?? 0} />
        <Field label="Background checks">
          <select name="enabled" defaultValue={String(enabled)}>
            <option value="true">On</option>
            <option value="false">Off</option>
          </select>
        </Field>
        <Field label="How often to check GCAF">
          <select name="intervalHours" defaultValue={String(intervalHours)}>
            <option value="24">Daily</option>
            <option value="4">Every 4 hours</option>
            <option value="1">Every hour</option>
          </select>
        </Field>
      </ActionForm>
      <p className="muted">
        This setting controls how often the job checks the GCAF balance. It does not turn on email.
        Certificate alert emails have a separate opt-in below.
      </p>
      <details>
        <summary>Background job setup</summary>
        <p>
          The app includes a command for scheduled checks. To activate them in the published app,
          configure a Replit Scheduled Deployment to run this command once per hour in UTC:
        </p>
        <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          pnpm --filter @workspace/quick-pass-emissions-os run certificate-check-job
        </pre>
        <p>
          The job uses your saved interval to decide when to contact GCAF. An hourly runner supports
          all three choices; daily and four-hour settings skip GCAF refreshes until due. Saving this
          form does not create or start a scheduled deployment. Configure the job with access to the
          production database and GCAF login settings; the command checks database identity before
          it runs.
        </p>
      </details>
    </section>
  );
}
