import Link from "next/link";
import type { ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { ScheduleForm } from "@/components/phase5-forms";
import { WorkspaceScheduleForm } from "@/components/workspace-schedule-form";
import { saveCertificateMonitorScheduleAction } from "@/app/certificate-monitor-schedule-actions";
import { setSummaryScheduleEnabledAction } from "@/app/phase5-actions";
import { saveWorkspaceScheduleAction } from "@/app/workspace-schedule-actions";
import { addDays, dueInstant } from "@/lib/time";
import {
  followingHour,
  hourlyPickup,
  nextSummaryOccurrence,
  summaryCadence,
  summaryDays,
} from "@/modules/automation/hourly-timing";
import {
  allDays,
  cadenceLabel,
  localTimeLabel,
  nextLocalRun,
  timestampLabel,
} from "@/modules/schedules/calendar";
import { defaultTiming, type EditableKind } from "@/modules/schedules/workspace";
import type { scheduleOverview } from "@/modules/schedules/overview";
import "./schedules.css";

type Overview = Awaited<ReturnType<typeof scheduleOverview>>;

function ScheduleCard({
  title,
  description,
  cadence,
  status,
  next,
  timeZone,
  last,
  children,
}: {
  title: string;
  description: string;
  cadence: string;
  status: "Active" | "On" | "Off" | "Paused" | "Setup required";
  next?: Date | null;
  timeZone?: string;
  last?: string | null;
  children?: ReactNode;
}) {
  const enabled = status === "Active" || status === "On";
  return (
    <article className="card card-body schedule-card">
      <header>
        <h3>{title}</h3>
        <span className={`badge ${enabled ? "green" : ""}`}>{status}</span>
      </header>
      <p>{description}</p>
      <dl>
        <div>
          <dt>Cadence</dt>
          <dd>{cadence}</dd>
        </div>
        <div>
          <dt>Next expected</dt>
          <dd>{enabled && next ? timestampLabel(next, timeZone) : "—"}</dd>
        </div>
        <div>
          <dt>Last result</dt>
          <dd>{last ?? "No run recorded"}</dd>
        </div>
      </dl>
      {children}
    </article>
  );
}

function WorkspaceCard({
  data,
  kind,
  title,
  description,
  ready = true,
  link,
}: {
  data: Overview;
  kind: EditableKind;
  title: string;
  description: string;
  ready?: boolean;
  link?: ReactNode;
}) {
  const schedule = data.schedules.find((item) => item.kind === kind);
  const timing = schedule ?? defaultTiming[kind];
  const last = data.history.find((item) => item.kind === kind);
  const cadence =
    kind === "REMINDERS"
      ? "Once an hour · on the hour"
      : kind === "INVOICES"
        ? `Monthly on the ${timing.businessDay === 1 ? "first" : timing.businessDay === 5 ? "fifth" : "tenth"} non-holiday weekday at ${localTimeLabel(timing.time)} Eastern`
        : cadenceLabel(timing.time, timing.weekdays);
  return (
    <ScheduleCard
      title={title}
      description={description}
      cadence={cadence}
      status={
        !ready
          ? "Setup required"
          : kind === "REMINDERS"
            ? schedule?.enabled === false
              ? "Off"
              : "On"
            : schedule?.enabled === false
              ? "Paused"
              : "Active"
      }
      next={
        kind === "REMINDERS"
          ? schedule?.nextDueAt && schedule.nextDueAt > data.now
            ? hourlyPickup(schedule.nextDueAt)
            : followingHour(data.now)
          : (schedule?.nextDueAt ??
            (kind === "INVOICES"
              ? data.lead
              : nextLocalRun(data.now, timing.time, timing.weekdays, true)))
      }
      last={
        last &&
        `${last.detail ?? last.status} · ${timestampLabel(last.completedAt ?? last.startedAt)}`
      }
    >
      {link}
      {kind === "REMINDERS" ? (
        <ActionForm
          action={saveWorkspaceScheduleAction}
          submit={
            schedule?.enabled === false
              ? "Turn on automated reminders"
              : "Turn off automated reminders"
          }
          submitClassName="button-outline"
        >
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="enabled" value={String(schedule?.enabled === false)} />
          <input type="hidden" name="time" value="00:00" />
          <input type="hidden" name="weekdays" value="1" />
          <input type="hidden" name="version" value={schedule?.version ?? 0} />
        </ActionForm>
      ) : (
        <details className="schedule-editor">
          <summary>Edit schedule</summary>
          <WorkspaceScheduleForm
            kind={kind}
            enabled={schedule?.enabled ?? true}
            time={timing.time}
            weekdays={timing.weekdays}
            businessDay={timing.businessDay}
            version={schedule?.version ?? 0}
            explanation={description}
          />
        </details>
      )}
    </ScheduleCard>
  );
}

export function SchedulesBoard({ data }: { data: Overview }) {
  const cert = data.certificate;
  const personal = data.personal;
  const email = data.ownerEmail;
  return (
    <>
      <section className="schedule-group" aria-labelledby="station-jobs">
        <h2 id="station-jobs">Station operations</h2>
        <div className="schedule-grid">
          <WorkspaceCard
            data={data}
            kind="REMINDERS"
            title="Automated reminders"
            description="Checked once an hour. A new alert may appear on the next hourly run."
            link={
              <p>
                <Link href="/automation/reminders">Automated reminders</Link> sets lead times,
                escalation rules, and recipients.
              </p>
            }
          />
          <ScheduleCard
            title="Recurring duties"
            description="Follows the cadence saved on each duty or template."
            cadence="Per task · Eastern"
            status={data.task ? "Active" : "Setup required"}
            next={data.task?.dueAt}
            last={data.task?.title}
          >
            <Link href="/operations">Edit duties in Operations manager</Link>
            <Link href="/tasks/templates">Edit task templates</Link>
          </ScheduleCard>
          <ScheduleCard
            title="Recurring maintenance"
            description="Prepares maintenance occurrences from each active plan."
            cadence="Per maintenance plan · Eastern"
            status={data.plan ? "Active" : "Setup required"}
            next={data.plan?.dueAt}
            last={data.plan?.title}
          >
            <Link href="/maintenance/plans">Edit maintenance plans</Link>
          </ScheduleCard>
          {cert && (
            <ScheduleCard
              title="Certificate stock checks"
              cadence={`Every ${cert.schedule?.intervalHours ?? 1} hour(s) · Eastern`}
              status={cert.schedule?.enabled ? "Active" : "Paused"}
              next={cert.nextDueAt}
              last={
                cert.schedule?.lastError ??
                (cert.schedule?.lastSuccessAt
                  ? `Balance verified · ${timestampLabel(cert.schedule.lastSuccessAt)}`
                  : null)
              }
              description="Checks the verified station’s balance during the provider window. Reorder alerts follow the separate alert rules and threshold."
            >
              <details className="schedule-editor">
                <summary>Edit schedule</summary>
                <ActionForm
                  action={saveCertificateMonitorScheduleAction}
                  submit="Save certificate schedule"
                >
                  <input type="hidden" name="revision" value={cert.schedule?.revision ?? 0} />
                  <label className="field">
                    <span>Verified station</span>
                    <select name="stationId">
                      <option value={cert.station.id}>{cert.station.name}</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Check frequency</span>
                    <select name="intervalHours" defaultValue={cert.schedule?.intervalHours ?? 1}>
                      <option value="1">Hourly</option>
                      <option value="4">Every 4 hours</option>
                      <option value="24">Daily</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>First check (Eastern, optional)</span>
                    <input
                      type="time"
                      name="time"
                      min="08:00"
                      max="16:59"
                      defaultValue={cert.schedule?.time ?? ""}
                    />
                  </label>
                  <label className="field">
                    <span>Schedule status</span>
                    <select name="enabled" defaultValue={String(cert.schedule?.enabled ?? false)}>
                      <option value="true">Active</option>
                      <option value="false">Paused</option>
                    </select>
                  </label>
                  <p className="muted">
                    Checks only within the provider window and skips closures. Pausing stops balance
                    checks without changing alert rules.
                  </p>
                </ActionForm>
              </details>
            </ScheduleCard>
          )}
          {data.features.staffingAlerts && (
            <WorkspaceCard
              data={data}
              kind="STAFFING"
              title="Low-volume staffing alert"
              ready={data.readiness.staffingAlerts.ready}
              description="Checks once a minute during a 15-minute window, subject to station hours and closures. Stops after a verified result and records a missed window without sending stale advice."
              link={
                <Link href="/automation/reminders">
                  Manage the staffing rule and alert recipients
                </Link>
              }
            />
          )}
        </div>
      </section>
      <section className="schedule-group" aria-labelledby="report-jobs">
        <h2 id="report-jobs">Reports</h2>
        <div className="schedule-grid">
          {(["daily", "weekly"] as const).map((kind) => {
            const schedule = data.summaries.find(({ key }) => key === kind);
            const occurrence =
              schedule &&
              nextSummaryOccurrence(
                schedule.nextDate,
                schedule,
                schedule.openDaysOnly ? data : undefined,
              );
            const next =
              occurrence && occurrence.pickup > data.now
                ? occurrence.pickup
                : occurrence
                  ? followingHour(data.now)
                  : null;
            const last = data.nativeJobs.find((row) => row.scheduleId === schedule?.id);
            return (
              <ScheduleCard
                key={kind}
                title={kind === "daily" ? "Daily summary schedule" : "Weekly summary schedule"}
                description="Choose the days and hour your summary is due."
                status={!schedule ? "Setup required" : schedule.active ? "On" : "Off"}
                cadence={
                  schedule
                    ? summaryCadence(schedule.time, summaryDays(schedule), schedule.timeZone)
                    : "Choose days, an hour, and a time zone"
                }
                next={next}
                timeZone={schedule?.timeZone}
                last={
                  last &&
                  `${last.status.toLowerCase()}${last.completedAt ? ` · ${timestampLabel(last.completedAt)}` : ""}`
                }
              >
                <Link href="/summaries">Open Summary archive</Link>
                {schedule && (
                  <ActionForm
                    action={setSummaryScheduleEnabledAction}
                    submit={`Turn ${schedule.active ? "off" : "on"} ${kind} summary`}
                    submitClassName="button-outline"
                  >
                    <input type="hidden" name="key" value={kind} />
                    <input type="hidden" name="revision" value={schedule.revision} />
                    <input type="hidden" name="enabled" value={String(!schedule.active)} />
                  </ActionForm>
                )}
                <details className="schedule-editor">
                  <summary>Edit schedule</summary>
                  <ScheduleForm k={kind} current={schedule} owners={data.owners} />
                </details>
              </ScheduleCard>
            );
          })}
          <WorkspaceCard
            data={data}
            kind="BRIEF_DELIVERY"
            title="Georgia Weekly Brief"
            description="Releases the shared issue in this workspace after official sources are verified. Quiet weeks are published after a complete check. The platform operator controls source collection separately."
            link={<Link href="/emissions/georgia-weekly-brief">Open Georgia Weekly Brief</Link>}
          />
          <ScheduleCard
            title="Personal Notes summaries"
            description="Each user manages their own schedule. Saved summaries appear in Notes & Tasks."
            status={!personal ? "Setup required" : personal.enabled ? "Active" : "Paused"}
            cadence={
              personal
                ? `Every ${personal.intervalDays} days at ${localTimeLabel(personal.time)} Eastern`
                : "Every 14 days by default · Eastern"
            }
            last={personal?.lastRunAt ? timestampLabel(personal.lastRunAt) : null}
            next={
              personal?.enabled
                ? (personal.nextDueAt ??
                  dueInstant(addDays(personal.nextDate, personal.intervalDays), personal.time))
                : null
            }
          >
            <Link href="/notes?view=summaries">Edit your personal schedule</Link>
          </ScheduleCard>
          {data.features.dailyOwnerEmail && (
            <ScheduleCard
              title="Daily owner email"
              description="Saves a current-day business report and sends it to selected owners when enabled and delivery is ready."
              status={!data.emailReady ? "Setup required" : email?.active ? "Active" : "Paused"}
              cadence={cadenceLabel(
                email?.time ?? "18:30",
                email?.weekdays.length ? email.weekdays : allDays,
              )}
              next={data.emailNext}
              last={
                data.lastEmail
                  ? `${data.lastEmail.status.toLowerCase()} · ${timestampLabel(data.lastEmail.createdAt)}`
                  : null
              }
            >
              <Link href="/automation/daily-email">Configure daily owner email</Link>
            </ScheduleCard>
          )}
        </div>
      </section>
      {(data.features.dealershipBilling || data.features.payrollTracking) && (
        <section className="schedule-group" aria-labelledby="billing-jobs">
          <h2 id="billing-jobs">Billing &amp; payroll</h2>
          <div className="schedule-grid">
            {data.features.dealershipBilling && (
              <WorkspaceCard
                data={data}
                kind="INVOICES"
                title="Dealership invoice drafts"
                description="Prepares drafts for the preceding service month. Sending or charging a dealer requires a separate action."
                link={<Link href="/invoices">Review dealership invoices</Link>}
              />
            )}
            {data.features.payrollTracking && (
              <WorkspaceCard
                data={data}
                kind="PAYROLL"
                title="Weekly payroll review PDF"
                ready={data.readiness.payrollTracking.ready}
                description="Generates the review PDF for the latest completed payroll week. Approval and payment are separate actions."
                link={<Link href="/payroll/reports">Open payroll reports</Link>}
              />
            )}
          </div>
        </section>
      )}
      <p className="muted">
        Personal events follow their own due timestamps.{" "}
        <Link href="/reminders">Events &amp; reminders</Link>
      </p>
    </>
  );
}
