import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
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
import { ScheduleRow } from "./schedule-row";

type Overview = Awaited<ReturnType<typeof scheduleOverview>>;

function ScheduleSection({
  id,
  title,
  link,
  children,
}: {
  id: string;
  title: string;
  link?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="schedule-section" aria-labelledby={id}>
      <div className="schedule-section-title">
        <h2 id={id}>{title}</h2>
        {link}
      </div>
      <div className="schedule-list">
        <div className="schedule-list-heading" aria-hidden="true">
          <span>Schedule</span>
          <span>Cadence</span>
          <span>Next run</span>
          <span>Controls</span>
        </div>
        {children}
      </div>
    </section>
  );
}

function ScheduleItem({
  next,
  timeZone,
  now,
  ...row
}: Omit<ComponentProps<typeof ScheduleRow>, "next"> & {
  next?: Date | null;
  timeZone?: string;
  now?: Date;
}) {
  const nextLabel = next && row.status !== "Setup required" ? timestampLabel(next, timeZone) : null;
  return (
    <ScheduleRow
      {...row}
      next={nextLabel && next && now && next < now ? `Due since ${nextLabel}` : nextLabel}
    />
  );
}

function WorkspaceRow({
  data,
  kind,
  title,
  description,
  ready = true,
  links,
}: {
  data: Overview;
  kind: Exclude<EditableKind, "REMINDERS">;
  title: string;
  description: string;
  ready?: boolean;
  links: ReactNode;
}) {
  const schedule = data.schedules.find((item) => item.kind === kind);
  const timing = schedule ?? defaultTiming[kind];
  const last = data.history.find((item) => item.kind === kind);
  const cadence =
    kind === "INVOICES"
      ? `Monthly on the ${timing.businessDay === 1 ? "first" : timing.businessDay === 5 ? "fifth" : "tenth"} non-holiday weekday at ${localTimeLabel(timing.time)} Eastern`
      : cadenceLabel(timing.time, timing.weekdays);
  return (
    <ScheduleItem
      title={title}
      description={description}
      cadence={cadence}
      status={!ready ? "Setup required" : schedule?.enabled === false ? "Paused" : "Active"}
      now={data.now}
      next={
        schedule?.nextDueAt ??
        (kind === "INVOICES"
          ? data.lead
          : nextLocalRun(data.now, timing.time, timing.weekdays, true))
      }
      last={
        last &&
        `${last.detail ?? last.status} · ${timestampLabel(last.completedAt ?? last.startedAt)}`
      }
      links={links}
      editor={
        <WorkspaceScheduleForm
          kind={kind}
          enabled={schedule?.enabled ?? true}
          time={timing.time}
          weekdays={timing.weekdays}
          businessDay={timing.businessDay}
          version={schedule?.version ?? 0}
        />
      }
    />
  );
}

function HourlySchedules({ data }: { data: Overview }) {
  const reminders = data.schedules.find(({ kind }) => kind === "REMINDERS");
  const enabled = reminders?.enabled ?? true;
  const reminderNext =
    reminders?.nextDueAt && reminders.nextDueAt > data.now
      ? hourlyPickup(reminders.nextDueAt)
      : followingHour(data.now);
  const reminderLast = data.history.find(({ kind }) => kind === "REMINDERS");
  return (
    <ScheduleSection
      id="hourly-jobs"
      title="Hourly reminders & summaries"
      link={<Link href="/summaries">Open Summary archive</Link>}
    >
      <ScheduleItem
        title="Automated reminders"
        description="Checks for due and overdue reminders."
        cadence="Every hour"
        status={enabled ? "On" : "Off"}
        workspacePaused={!data.hourlyAutomation.enabled}
        next={reminderNext}
        last={reminderLast?.detail}
        toggle={{
          enabled,
          action: saveWorkspaceScheduleAction,
          fields: {
            kind: "REMINDERS",
            enabled: String(!enabled),
            time: "00:00",
            weekdays: 1,
            version: reminders?.version ?? 0,
          },
        }}
        editor={
          <>
            <p>A new alert may appear on the next hourly run.</p>
            <div className="schedule-links">
              <Link href="/automation/reminders">
                Edit lead times, escalation rules, and recipients
              </Link>
            </div>
          </>
        }
      />
      {(["daily", "weekly"] as const).map((kind) => {
        const title = kind === "daily" ? "Daily summary" : "Weekly summary";
        const schedule = data.summaries.find(({ key }) => key === kind);
        const occurrence =
          schedule &&
          nextSummaryOccurrence(
            schedule.nextDate,
            schedule,
            schedule.openDaysOnly ? data : undefined,
          );
        const next = occurrence
          ? occurrence.pickup > data.now
            ? occurrence.pickup
            : followingHour(data.now)
          : null;
        const last = schedule && data.nativeJobs.find((job) => job.scheduleId === schedule.id);
        return (
          <ScheduleItem
            key={kind}
            title={title}
            description={
              kind === "daily"
                ? "Reports on the previous day."
                : "Reports on the previous seven days."
            }
            cadence={
              schedule && summaryCadence(schedule.time, summaryDays(schedule), schedule.timeZone)
            }
            status={!schedule ? "Setup required" : schedule.active ? "On" : "Off"}
            workspacePaused={!data.hourlyAutomation.enabled}
            next={next}
            timeZone={schedule?.timeZone}
            last={
              last?.completedAt
                ? `Last run ${timestampLabel(last.completedAt, schedule?.timeZone)}`
                : null
            }
            toggle={
              schedule && {
                enabled: schedule.active,
                action: setSummaryScheduleEnabledAction,
                fields: {
                  key: kind,
                  revision: schedule.revision,
                  enabled: String(!schedule.active),
                },
              }
            }
            setupAction={!schedule}
            editor={<ScheduleForm k={kind} current={schedule} owners={data.owners} />}
          />
        );
      })}
    </ScheduleSection>
  );
}

export function SchedulesBoard({ data }: { data: Overview }) {
  const cert = data.certificate;
  const personal = data.personal;
  const email = data.ownerEmail;
  return (
    <>
      <HourlySchedules data={data} />
      <ScheduleSection id="station-jobs" title="Station operations">
        <ScheduleItem
          title="Recurring duties"
          description="Creates duties from active templates."
          cadence="Per task · Eastern"
          status={data.task ? "Active" : "Setup required"}
          next={data.task?.dueAt}
          last={data.task?.title}
          links={
            <>
              <Link href="/operations">Operations manager</Link>
              <Link href="/tasks/templates">Task templates</Link>
            </>
          }
        />
        <ScheduleItem
          title="Recurring maintenance"
          description="Creates occurrences from active maintenance plans."
          cadence="Per maintenance plan · Eastern"
          status={data.plan ? "Active" : "Setup required"}
          next={data.plan?.dueAt}
          last={data.plan?.title}
          links={<Link href="/maintenance/plans">Maintenance plans</Link>}
        />
        {cert && (
          <ScheduleItem
            title="Certificate stock checks"
            cadence={`${cert.schedule?.intervalHours === 4 ? "Every 4 hours" : cert.schedule?.intervalHours === 24 ? "Daily" : "Every hour"} · Eastern`}
            status={cert.schedule?.enabled ? "Active" : "Paused"}
            next={cert.nextDueAt}
            last={
              cert.schedule?.lastError ??
              (cert.schedule?.lastSuccessAt
                ? `Balance verified · ${timestampLabel(cert.schedule.lastSuccessAt)}`
                : null)
            }
            description="Checks the verified station’s balance during the provider window."
            editor={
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
            }
          />
        )}
        {data.features.staffingAlerts && (
          <WorkspaceRow
            data={data}
            kind="STAFFING"
            title="Low-volume staffing alert"
            ready={data.readiness.staffingAlerts.ready}
            description="Checks once a minute within the 15-minute staffing window."
            links={
              <Link href="/automation/reminders">
                Manage the staffing rule and alert recipients
              </Link>
            }
          />
        )}
      </ScheduleSection>
      <ScheduleSection id="report-jobs" title="Other reports">
        <WorkspaceRow
          data={data}
          kind="BRIEF_DELIVERY"
          title="Georgia Weekly Brief"
          description="Releases the shared brief after official sources are verified."
          links={<Link href="/emissions/georgia-weekly-brief">Open Georgia Weekly Brief</Link>}
        />
        <ScheduleItem
          title="Personal Notes summaries"
          description="Delivers each user’s summary in Notes & Tasks."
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
          links={<Link href="/notes?view=summaries">Personal summary settings</Link>}
        />
        {data.features.dailyOwnerEmail && (
          <ScheduleItem
            title="Daily owner email"
            description="Emails the current-day business report to selected Owners."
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
            links={<Link href="/automation/daily-email">Configure daily owner email</Link>}
          />
        )}
      </ScheduleSection>
      {(data.features.dealershipBilling || data.features.payrollTracking) && (
        <ScheduleSection id="billing-jobs" title="Billing & payroll">
          {data.features.dealershipBilling && (
            <WorkspaceRow
              data={data}
              kind="INVOICES"
              title="Dealership invoice drafts"
              description="Prepares draft invoices for the previous service month."
              links={<Link href="/invoices">Review dealership invoices</Link>}
            />
          )}
          {data.features.payrollTracking && (
            <WorkspaceRow
              data={data}
              kind="PAYROLL"
              title="Weekly payroll review PDF"
              ready={data.readiness.payrollTracking.ready}
              description="Prepares a review PDF for the latest completed payroll week."
              links={<Link href="/payroll/reports">Open payroll reports</Link>}
            />
          )}
        </ScheduleSection>
      )}
      <p className="muted">
        Personal events follow their own due timestamps.{" "}
        <Link href="/reminders">Events &amp; reminders</Link>
      </p>
    </>
  );
}
