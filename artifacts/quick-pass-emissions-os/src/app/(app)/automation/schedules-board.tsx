import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { ScheduleForm } from "@/components/phase5-forms";
import { WorkspaceScheduleForm } from "@/components/workspace-schedule-form";
import { saveCertificateMonitorScheduleAction } from "@/app/certificate-monitor-schedule-actions";
import {
  setPersonalSummaryScheduleEnabledAction,
  setReminderPolicyEnabledAction,
  setSummaryScheduleEnabledAction,
} from "@/app/phase5-actions";
import {
  saveWorkspaceScheduleAction,
  setWorkspaceScheduleEnabledAction,
} from "@/app/workspace-schedule-actions";
import { setOwnerEmailEnabledAction } from "@/app/owner-email-actions";
import { setCertificateEmailEnabledAction } from "@/app/certificate-email-actions";
import { setLowVolumeAlertEnabledAction } from "@/app/low-volume-actions";
import { pauseTemplate } from "@/app/actions";
import { setPlanActive } from "@/app/phase3-actions";
import { saveBriefCollectionAction } from "@/app/georgia-brief-actions";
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
import type { briefDiagnostics } from "@/modules/georgia-brief/service";
import type { automationSettings } from "@/modules/automation/service";
import { ScheduleRow } from "./schedule-row";

type Overview = Awaited<ReturnType<typeof scheduleOverview>>;
type ReminderPolicy = Awaited<ReturnType<typeof automationSettings>>["policies"][number];
type BriefControl = Pick<Awaited<ReturnType<typeof briefDiagnostics>>, "collection" | "due"> & {
  canEdit: boolean;
};
type CertificateAlerts = {
  connected: boolean;
  configured: boolean;
  policy: { revision: number; active: boolean; recipients: string[] } | null;
};
type StaffingAlerts = { configured: boolean; enabled: boolean; employeeName: string | null };
const weekdayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function taskCadence(schedule: Overview["taskSchedules"][number]) {
  const at = `${localTimeLabel(schedule.dueTime)} Eastern`;
  switch (schedule.frequency) {
    case "ONCE":
      return `Once on ${schedule.startDate} at ${at}`;
    case "DAILY":
      return `Daily at ${at}`;
    case "WEEKLY":
      return `Weekly on ${schedule.weekdays.map((day) => weekdayNames[day - 1]).join(", ")} at ${at}`;
    case "MONTHLY":
      return `Monthly on day ${Number(schedule.startDate.slice(8))} at ${at}`;
    case "QUARTERLY":
      return `Every 3 months from ${schedule.startDate.slice(5)} at ${at}`;
    case "ANNUAL":
      return `Yearly on ${schedule.startDate.slice(5)} at ${at}`;
  }
}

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
  const enabled = schedule?.enabled ?? true;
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
      toggle={{
        enabled,
        action: setWorkspaceScheduleEnabledAction,
        fields: {
          kind,
          version: schedule?.version ?? 0,
          enabled: String(!enabled),
        },
        disabled: !ready && !enabled,
        disabledReason:
          !ready && !enabled ? "Complete setup before turning this schedule on." : undefined,
      }}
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

export function SchedulesBoard({
  data,
  briefControl,
  reminderPolicies,
  certificateAlerts,
  staffingAlerts,
}: {
  data: Overview;
  briefControl?: BriefControl | null;
  reminderPolicies: ReminderPolicy[];
  certificateAlerts: CertificateAlerts;
  staffingAlerts: StaffingAlerts | null;
}) {
  const cert = data.certificate;
  const personal = data.personal;
  const email = data.ownerEmail;
  const ownerEmailReady = data.emailReady && !!email?.recipients.length;
  return (
    <>
      <HourlySchedules data={data} />
      <ScheduleSection id="station-jobs" title="Station operations">
        {data.taskSchedules.length || data.maintenanceSchedules.length ? (
          <>
            {data.taskSchedules.map((schedule) => (
              <ScheduleItem
                key={`task-${schedule.id}`}
                title={schedule.title}
                description={`${schedule.area.replaceAll("_", " ")} duty · Assigned to ${schedule.employeeName}${schedule.employeeActive ? "" : " (inactive employee)"}`}
                cadence={taskCadence(schedule)}
                status={schedule.active ? "Active" : "Paused"}
                next={schedule.nextAt}
                now={data.now}
                toggle={{
                  enabled: schedule.active,
                  action: pauseTemplate,
                  fields: {
                    id: schedule.id,
                    version: schedule.version,
                    active: String(!schedule.active),
                  },
                }}
                links={<Link href="/tasks/templates">Edit duty schedules</Link>}
              />
            ))}
            {data.maintenanceSchedules.map((schedule) => (
              <ScheduleItem
                key={`maintenance-${schedule.id}`}
                title={schedule.title}
                description={`Equipment: ${schedule.equipmentName} · Assigned to ${schedule.employeeName}`}
                cadence={`Every ${schedule.intervalDays} days at ${localTimeLabel(schedule.dueTime)} Eastern`}
                status={schedule.active ? "Active" : "Paused"}
                next={schedule.nextAt}
                now={data.now}
                toggle={{
                  enabled: schedule.active,
                  action: setPlanActive,
                  fields: {
                    id: schedule.id,
                    version: schedule.version,
                    active: String(!schedule.active),
                  },
                  disabled:
                    !schedule.active && (!schedule.employeeActive || !schedule.equipmentActive),
                  disabledReason:
                    !schedule.active && (!schedule.employeeActive || !schedule.equipmentActive)
                      ? "Choose active equipment and an active employee before resuming."
                      : undefined,
                }}
                links={<Link href="/maintenance/plans">Edit maintenance schedules</Link>}
              />
            ))}
          </>
        ) : (
          <ScheduleItem
            title="Recurring work"
            description="No recurring duty or maintenance schedules are set up."
            status="Setup required"
            links={
              <>
                <Link href="/tasks/templates">Task templates</Link>
                <Link href="/maintenance/plans">Maintenance plans</Link>
              </>
            }
          />
        )}
        {data.task && (
          <ScheduleItem
            title="Next duty occurrence"
            description="Next scheduled duty currently due for staff."
            cadence="Task due time · Eastern"
            status="Active"
            next={data.task.dueAt}
            now={data.now}
            last={data.task.title}
            links={<Link href="/operations">Open operations manager</Link>}
          />
        )}
        {data.plan && (
          <ScheduleItem
            title="Next maintenance occurrence"
            description="Next maintenance ticket currently due."
            cadence="Plan due time · Eastern"
            status="Active"
            next={data.plan.dueAt}
            now={data.now}
            last={data.plan.title}
            links={<Link href="/maintenance">Open maintenance</Link>}
          />
        )}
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
            toggle={{
              enabled: cert.schedule?.enabled ?? false,
              action: saveCertificateMonitorScheduleAction,
              fields: {
                revision: cert.schedule?.revision ?? 0,
                stationId: cert.station.id,
                intervalHours: cert.schedule?.intervalHours ?? 1,
                time: cert.schedule?.time ?? "",
                enabled: String(!(cert.schedule?.enabled ?? false)),
              },
            }}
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
            title="Low-volume staffing checks"
            ready={data.readiness.staffingAlerts.ready}
            description="Checks during the staffing window; alert delivery is controlled below."
            links={
              <Link href="/automation/reminders">
                Manage the staffing rule and alert recipients
              </Link>
            }
          />
        )}
      </ScheduleSection>
      <ScheduleSection id="report-jobs" title="Other reports">
        {briefControl && (
          <ScheduleItem
            title="Georgia Weekly Brief source collection"
            description={
              briefControl.canEdit
                ? "Collects and verifies the shared weekly news sources."
                : "Shared weekly source collection schedule; changes are restricted to authorized operators."
            }
            cadence={`Every ${weekdayNames[briefControl.collection.weekday - 1]} at ${localTimeLabel(briefControl.collection.time)} Eastern`}
            status={briefControl.collection.enabled ? "Active" : "Paused"}
            now={data.now}
            next={
              briefControl.collection.enabled
                ? briefControl.due
                  ? dueInstant(briefControl.due, briefControl.collection.time)
                  : nextLocalRun(
                      data.now,
                      briefControl.collection.time,
                      [briefControl.collection.weekday],
                      true,
                    )
                : null
            }
            toggle={
              briefControl.canEdit
                ? {
                    enabled: briefControl.collection.enabled,
                    action: saveBriefCollectionAction,
                    fields: {
                      version: briefControl.collection.version,
                      weekday: briefControl.collection.weekday,
                      time: briefControl.collection.time,
                      enabled: String(!briefControl.collection.enabled),
                    },
                  }
                : undefined
            }
            links={
              briefControl.canEdit ? (
                <Link href="/emissions/georgia-weekly-brief/status">Source collection status</Link>
              ) : (
                <Link href="/emissions/georgia-weekly-brief">Open Georgia Weekly Brief</Link>
              )
            }
          />
        )}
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
          toggle={{
            enabled: personal?.enabled ?? false,
            action: setPersonalSummaryScheduleEnabledAction,
            fields: { enabled: String(!(personal?.enabled ?? false)) },
          }}
          links={<Link href="/notes?view=summaries">Personal summary settings</Link>}
        />
        {data.features.dailyOwnerEmail && (
          <ScheduleItem
            title="Daily owner email"
            description={
              ownerEmailReady
                ? "Emails the current-day business report to selected Owners."
                : "Configure delivery and select owner recipients before enabling."
            }
            status={!ownerEmailReady ? "Setup required" : email?.active ? "Active" : "Paused"}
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
            toggle={{
              enabled: email?.active ?? false,
              action: setOwnerEmailEnabledAction,
              fields: {
                revision: email?.revision ?? 0,
                active: String(!(email?.active ?? false)),
              },
              disabled: !ownerEmailReady && !email?.active,
              disabledReason:
                !ownerEmailReady && !email?.active
                  ? "Finish email setup before turning this schedule on."
                  : undefined,
            }}
            links={<Link href="/automation/daily-email">Configure daily owner email</Link>}
          />
        )}
      </ScheduleSection>
      <ScheduleSection id="notification-policies" title="Reminder and alert controls">
        {(data.features.dealershipBilling
          ? ["MAINTENANCE", "CERTIFICATION", "DEALER"]
          : ["MAINTENANCE", "CERTIFICATION"]
        ).map((kind) => {
          const current = reminderPolicies.find((policy) => policy.kind === kind);
          const title =
            kind === "MAINTENANCE"
              ? "Maintenance due-date reminders"
              : kind === "CERTIFICATION"
                ? "Certification due-date reminders"
                : "Dealership invoice reminders";
          const ready =
            !!current && current.recipients.length > 0 && current.escalationRecipients.length > 0;
          const active = current?.active ?? false;
          return (
            <ScheduleItem
              key={kind}
              title={title}
              description="Turning this off closes open reminders of this type. Saved days and recipients stay unchanged."
              cadence="Uses the automated reminders schedule above."
              status={!ready ? "Setup required" : active ? "Active" : "Paused"}
              toggle={{
                enabled: active,
                action: setReminderPolicyEnabledAction,
                fields: {
                  kind,
                  revision: current?.revision ?? 0,
                  active: String(!active),
                  advanceDays: current?.advanceDays ?? 0,
                  escalationDays: current?.escalationDays ?? 0,
                  recipients: current?.recipients ?? [],
                  escalationRecipients: current?.escalationRecipients ?? [],
                },
                disabled: !active && !ready,
                disabledReason:
                  !active && !ready
                    ? "Configure alert recipients before enabling this reminder rule."
                    : undefined,
              }}
              links={
                <Link href={`/automation/reminders#policy-${kind.toLowerCase()}`}>
                  Edit recipients and timing
                </Link>
              }
            />
          );
        })}
        {data.features.staffingAlerts && (
          <ScheduleItem
            title="Low-volume staffing alerts"
            description={`Controls in-app and email alerts${staffingAlerts?.employeeName ? ` for ${staffingAlerts.employeeName}` : ""}. The staffing check schedule is controlled separately above.`}
            cadence="Triggered by the staffing check schedule above."
            status={
              !staffingAlerts?.configured
                ? "Setup required"
                : staffingAlerts.enabled
                  ? "Active"
                  : "Paused"
            }
            toggle={{
              enabled: staffingAlerts?.enabled ?? false,
              action: setLowVolumeAlertEnabledAction,
              fields: { active: String(!(staffingAlerts?.enabled ?? false)) },
              disabled: !staffingAlerts?.configured && !staffingAlerts?.enabled,
              disabledReason:
                !staffingAlerts?.configured && !staffingAlerts?.enabled
                  ? "Complete staffing alert setup before enabling it."
                  : undefined,
            }}
            links={
              <Link href="/automation/reminders#staffing-policy-form">Edit staffing alert</Link>
            }
          />
        )}
        <ScheduleItem
          title="Certificate incident emails"
          description="Sends emails for reorder and stale-stock incidents. Turning off cancels queued certificate emails."
          cadence="After a reorder or stale-stock incident."
          status={
            certificateAlerts.policy?.active &&
            (!certificateAlerts.connected || !certificateAlerts.configured)
              ? "Setup required"
              : certificateAlerts.policy?.active
                ? "Active"
                : certificateAlerts.connected && certificateAlerts.configured
                  ? "Paused"
                  : "Setup required"
          }
          toggle={{
            enabled: certificateAlerts.policy?.active ?? false,
            action: setCertificateEmailEnabledAction,
            fields: {
              revision: certificateAlerts.policy?.revision ?? 0,
              active: String(!(certificateAlerts.policy?.active ?? false)),
            },
            disabled:
              !(certificateAlerts.policy?.active ?? false) &&
              (!certificateAlerts.connected ||
                !certificateAlerts.configured ||
                !certificateAlerts.policy?.recipients.length),
            disabledReason:
              !(certificateAlerts.policy?.active ?? false) &&
              (!certificateAlerts.connected ||
                !certificateAlerts.configured ||
                !certificateAlerts.policy?.recipients.length)
                ? "Connect GCAF and Gmail, set the public app link, and select recipients before enabling."
                : undefined,
          }}
          links={
            <Link href="/automation/reminders#certificate-email-title">
              Edit certificate email recipients
            </Link>
          }
        />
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
              description="Prepares the weekly PDF and emails each active Owner with an activated account when email delivery is configured."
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
