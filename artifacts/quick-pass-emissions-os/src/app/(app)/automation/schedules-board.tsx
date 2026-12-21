import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { ReminderPolicyForm } from "@/components/reminder-policy-form";
import { reminderKinds } from "@/modules/automation/rules";
import {
  CertificateEmailPolicy,
  CertificateEmailHistory,
} from "@/components/certificate-email-policy";
import type { certificateEmailSettings } from "@/modules/automation/certificate-email-settings";
import type { certificateMonitorScheduleSettings } from "@/modules/automation/certificate-monitor-schedule";
import { OwnerEmailForm } from "@/components/owner-email-forms";
import { WorkspaceScheduleForm } from "@/components/workspace-schedule-form";
import { saveCertificateMonitorScheduleAction } from "@/app/certificate-monitor-schedule-actions";
import { setPersonalSummaryScheduleEnabledAction } from "@/app/phase5-actions";
import {
  saveWorkspaceScheduleAction,
  setWorkspaceScheduleEnabledAction,
} from "@/app/workspace-schedule-actions";
import { setOwnerEmailEnabledAction } from "@/app/owner-email-actions";
import { pauseTemplate } from "@/app/actions";
import { setPlanActive } from "@/app/phase3-actions";
import { setBriefVisibilityAction } from "@/app/georgia-brief-actions";
import { briefPath, briefVisibilityKind } from "@/modules/georgia-brief/rules";
import { addDays, dueInstant } from "@/lib/time";
import {
  followingHour,
  hourlyPickup,
} from "@/modules/automation/hourly-timing";
import {
  allDays,
  cadenceLabel,
  localTimeLabel,
  nextLocalRun,
  timestampLabel,
} from "@/modules/schedules/calendar";
import {
  defaultTiming,
  type EditableKind,
} from "@/modules/schedules/workspace";
import type { scheduleOverview } from "@/modules/schedules/overview";
import type { briefScheduleOverview } from "@/modules/georgia-brief/service";
import type { automationSettings } from "@/modules/automation/service";
import { ScheduleRow } from "./schedule-row";
import { HourlyAutomationControl } from "./hourly-automation-control";

type Overview = Awaited<ReturnType<typeof scheduleOverview>>;
type ReminderPolicy = Awaited<
  ReturnType<typeof automationSettings>
>["policies"][number];
type BriefControl = Awaited<ReturnType<typeof briefScheduleOverview>>;
type CertificateAlerts = Awaited<ReturnType<typeof certificateEmailSettings>>;
type CertificateSettings = Awaited<
  ReturnType<typeof certificateMonitorScheduleSettings>
>;
type StaffingAlerts = {
  configured: boolean;
  enabled: boolean;
  employeeName: string | null;
};
const weekdayNames = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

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
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="schedule-section" aria-labelledby={id}>
      <div className="schedule-section-title">
        <h2 id={id}>{title}</h2>
      </div>
      <ScheduleList>{children}</ScheduleList>
    </section>
  );
}

function ScheduleList({ children }: { children: ReactNode }) {
  return (
    <div className="schedule-list">
      <div className="schedule-list-heading" aria-hidden="true">
        <span>Schedule</span>
        <span>Cadence</span>
        <span>Next run</span>
        <span>Controls</span>
      </div>
      {children}
    </div>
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
  const nextLabel =
    next && row.status !== "Setup required"
      ? timestampLabel(next, timeZone)
      : null;
  return (
    <ScheduleRow
      {...row}
      next={
        nextLabel && next && now && next < now
          ? `Due since ${nextLabel}`
          : nextLabel
      }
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
      status={
        !ready
          ? "Setup required"
          : schedule?.enabled === false
            ? "Paused"
            : "Active"
      }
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
          !ready && !enabled
            ? "Complete setup before turning this schedule on."
            : undefined,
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

function HourlySchedules({
  data,
  reminderPolicies,
  collectionsRow,
}: {
  data: Overview;
  reminderPolicies: ReminderPolicy[];
  collectionsRow: ReactNode;
}) {
  const reminders = data.schedules.find(({ kind }) => kind === "REMINDERS");
  const enabled = reminders?.enabled ?? true;
  const reminderNext =
    reminders?.nextDueAt && reminders.nextDueAt > data.now
      ? hourlyPickup(reminders.nextDueAt)
      : followingHour(data.now);
  const reminderLast = data.history.find(({ kind }) => kind === "REMINDERS");
  const hasActiveRules = reminderPolicies.some(
    ({ kind, active }) =>
      active && ["MAINTENANCE", "CERTIFICATION", "DEALER"].includes(kind),
  );
  return (
    <HourlyAutomationControl initial={data.hourlyAutomation}>
      <div className="schedule-hourly-jobs-heading">
        <div>
          <h3 id="hourly-jobs">Reminders &amp; collections</h3>
          <p className="muted">
            Each switch keeps its saved setting when hourly automation is
            paused.
          </p>
        </div>
        <Link href="/summaries">Archived operations reports</Link>
      </div>
      <ScheduleList>
        <ScheduleItem
          title="In-app due-date reminders"
          description="Checks active maintenance, certification, and unpaid invoice rules and creates reminders for your team in the app."
          cadence="Every hour"
          status={enabled ? "On" : "Off"}
          next={hasActiveRules ? reminderNext : null}
          nextUnavailable="No active reminder rules"
          last={hasActiveRules ? reminderLast?.detail : null}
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
          links={
            <>
              <Link href="/automation#reminder-enable-controls">
                Edit reminder policies
              </Link>
              <Link href="#dealer-collections">
                Dealer-facing emails · Dealership collections
              </Link>
            </>
          }
        />
        {collectionsRow}
      </ScheduleList>
    </HourlyAutomationControl>
  );
}

export function SchedulesBoard({
  data,
  briefControl,
  reminderPolicies,
  reminderRecipients,
  certificateAlerts,
  certificateSettings,
  certificateHistoryOpen,
  staffingAlerts,
  collectionsRow,
}: {
  data: Overview;
  briefControl: BriefControl;
  reminderPolicies: ReminderPolicy[];
  reminderRecipients: Awaited<
    ReturnType<typeof automationSettings>
  >["recipients"];
  certificateAlerts: CertificateAlerts;
  certificateSettings: CertificateSettings;
  certificateHistoryOpen: boolean;
  staffingAlerts: StaffingAlerts | null;
  collectionsRow: ReactNode;
}) {
  const briefPreference = data.schedules.find(
    ({ kind }) => kind === briefVisibilityKind,
  );
  const briefEnabled = briefPreference?.enabled ?? true;
  const cert = data.certificate;
  const personal = data.personal;
  const email = data.ownerEmail;
  const ownerEmailReady = data.ownerEmailMissing.length === 0;
  const certificateChecksEnabled = cert?.schedule?.enabled ?? false;
  const certificateIntervalLabel =
    cert?.schedule?.intervalHours === 4
      ? "Every 4 hours"
      : cert?.schedule?.intervalHours === 24
        ? "Daily"
        : "Every hour";
  const certificateConnected =
    !!cert &&
    certificateAlerts.connected &&
    certificateSettings.portal.connected;
  return (
    <>
      <HourlySchedules
        data={data}
        reminderPolicies={reminderPolicies}
        collectionsRow={collectionsRow}
      />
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
                    !schedule.active &&
                    (!schedule.employeeActive || !schedule.equipmentActive),
                  disabledReason:
                    !schedule.active &&
                    (!schedule.employeeActive || !schedule.equipmentActive)
                      ? "Choose active equipment and an active employee before resuming."
                      : undefined,
                }}
                links={
                  <Link href="/maintenance/plans">
                    Edit maintenance schedules
                  </Link>
                }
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
        {data.features.staffingAlerts && (
          <WorkspaceRow
            data={data}
            kind="STAFFING"
            title="Low-volume staffing checks"
            ready={data.readiness.staffingAlerts.ready}
            description="Checks during the staffing window; alert delivery is controlled below."
            links={
              <Link href="/automation#notification-policies">
                Manage the staffing rule and alert recipients
              </Link>
            }
          />
        )}
        <ScheduleItem
          title="Certificate monitoring"
          anchorId="certificate-monitoring"
          description={
            certificateConnected
              ? `Stock checks: ${certificateChecksEnabled ? "On" : "Off"} · Email alerts: ${certificateAlerts.policy?.active ? "On" : "Off"}`
              : "Connect GCAF to configure stock checks and email alerts."
          }
          cadence={
            certificateConnected
              ? `${certificateIntervalLabel}${cert?.schedule?.time ? ` · First check ${localTimeLabel(cert.schedule.time)} Eastern` : " · Provider window"}`
              : undefined
          }
          status={
            !certificateConnected
              ? "Setup required"
              : certificateChecksEnabled
                ? "On"
                : "Off"
          }
          hideStatus={certificateConnected}
          next={cert?.nextDueAt}
          editorLabel="Configure"
          links={
            !certificateConnected ? (
              <Link href="/settings/gcaf">Connect GCAF</Link>
            ) : undefined
          }
          editor={
            certificateConnected && cert ? (
              <>
                <p className="certificate-reorder-setting">
                  Reorder at{" "}
                  <strong>{certificateSettings.threshold} certificates</strong>{" "}
                  ·{" "}
                  <Link href="/settings#station-emissions-program">
                    Edit in Business Settings
                  </Link>
                </p>
                <div className="certificate-config-grid">
                  <section
                    className="reminder-certificate-section"
                    aria-labelledby="certificate-check-title"
                  >
                    <h3 id="certificate-check-title">
                      Check certificate stock
                    </h3>
                    <ActionForm
                      action={saveCertificateMonitorScheduleAction}
                      submit="Save certificate schedule"
                    >
                      <input
                        type="hidden"
                        name="revision"
                        value={cert.schedule?.revision ?? 0}
                      />
                      <input
                        type="hidden"
                        name="stationId"
                        value={cert.station.id}
                      />
                      <label className="reminder-check-label">
                        <input
                          type="checkbox"
                          role="switch"
                          name="enabled"
                          value="true"
                          defaultChecked={certificateChecksEnabled}
                        />
                        <span>Stock checks</span>
                      </label>
                      <label className="field">
                        <span>Check frequency</span>
                        <select
                          name="intervalHours"
                          defaultValue={cert.schedule?.intervalHours ?? 1}
                        >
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
                      <p className="muted">
                        Checks for {cert.station.name} run Monday–Friday, 8 AM–6
                        PM, and Saturday, 8 AM–5 PM Eastern. Sundays and
                        closures are skipped.
                      </p>
                    </ActionForm>
                  </section>
                  <CertificateEmailPolicy settings={certificateAlerts} />
                </div>
              </>
            ) : undefined
          }
          notice={
            certificateConnected && cert ? (
              <CertificateEmailHistory
                settings={certificateAlerts}
                historyOpen={certificateHistoryOpen}
                stockHistory={
                  <div className="reminder-attempt-facts">
                    <p>
                      <strong>Last successful stock check</strong>
                      <span>
                        {certificateSettings.portal.checkedAt
                          ? timestampLabel(
                              new Date(certificateSettings.portal.checkedAt),
                            )
                          : cert.schedule?.lastSuccessAt
                            ? timestampLabel(cert.schedule.lastSuccessAt)
                            : "No successful check recorded"}
                      </span>
                    </p>
                    {certificateSettings.portal.balance !== null && (
                      <p>
                        <strong>Last verified balance</strong>
                        <span>
                          {certificateSettings.portal.balance} certificates
                        </span>
                      </p>
                    )}
                    <p>
                      <strong>Last background attempt</strong>
                      <span>
                        {cert.schedule?.lastAttemptAt
                          ? timestampLabel(cert.schedule.lastAttemptAt)
                          : "No automatic check recorded yet"}
                      </span>
                    </p>
                    {cert.schedule?.lastSuccessAt && (
                      <p>
                        <strong>Last background success</strong>
                        <span>
                          {timestampLabel(cert.schedule.lastSuccessAt)}
                        </span>
                      </p>
                    )}
                    {certificateSettings.portal.error && (
                      <p className="reminder-inline-error">
                        Latest stock issue: {certificateSettings.portal.error}
                      </p>
                    )}
                    {cert.schedule?.lastError && (
                      <p className="reminder-inline-error">
                        Latest background check issue: {cert.schedule.lastError}
                      </p>
                    )}
                  </div>
                }
              />
            ) : undefined
          }
        />
      </ScheduleSection>
      <ScheduleSection id="report-jobs" title="Other reports">
        <ScheduleItem
          title="Georgia Weekly Brief"
          description="Checks official sources, verifies updates, and publishes one shared weekly issue. New issues appear as soon as publication succeeds."
          cadence={`Every ${weekdayNames[briefControl.collection.weekday - 1]} at ${localTimeLabel(briefControl.collection.time)} Eastern`}
          status={briefEnabled ? "On" : "Off"}
          now={data.now}
          next={
            briefEnabled && briefControl.collection.enabled
              ? briefControl.due
                ? dueInstant(
                    addDays(
                      briefControl.due,
                      briefControl.collection.weekday - 1,
                    ),
                    briefControl.collection.time,
                  )
                : nextLocalRun(data.now, briefControl.collection.time, [
                    briefControl.collection.weekday,
                  ])
              : null
          }
          nextUnavailable="Shared publication paused"
          last={
            briefEnabled && briefControl.latest?.publishedAt
              ? `Last publication · ${timestampLabel(briefControl.latest.publishedAt)}`
              : null
          }
          toggle={{
            label: "Show new Georgia Weekly Briefs",
            enabled: briefEnabled,
            action: setBriefVisibilityAction,
            fields: {
              enabled: String(!briefEnabled),
              version: briefPreference?.version ?? 0,
            },
          }}
          links={<Link href={briefPath}>Open Georgia Weekly Brief</Link>}
        />
        <ScheduleItem
          title="Personal Notes summaries"
          description="Delivers each user’s summary in Notes & Tasks."
          status={
            !personal
              ? "Setup required"
              : personal.enabled
                ? "Active"
                : "Paused"
          }
          cadence={
            personal
              ? `Every ${personal.intervalDays} days at ${localTimeLabel(personal.time)} Eastern`
              : "Every 14 days by default · Eastern"
          }
          last={personal?.lastRunAt ? timestampLabel(personal.lastRunAt) : null}
          next={
            personal?.enabled
              ? (personal.nextDueAt ??
                dueInstant(
                  addDays(personal.nextDate, personal.intervalDays),
                  personal.time,
                ))
              : null
          }
          toggle={{
            enabled: personal?.enabled ?? false,
            action: setPersonalSummaryScheduleEnabledAction,
            fields: { enabled: String(!(personal?.enabled ?? false)) },
          }}
          links={
            <Link href="/notes?view=summaries">Personal summary settings</Link>
          }
        />
        {data.features.dailyOwnerEmail && (
          <ScheduleItem
            title="Daily owner email"
            anchorId="daily-owner-email"
            description={
              ownerEmailReady
                ? "Emails the current-day business report to selected Owners."
                : "Configure delivery and select owner recipients before enabling."
            }
            status={
              !ownerEmailReady
                ? "Setup required"
                : email?.active
                  ? "Active"
                  : "Paused"
            }
            cadence={cadenceLabel(
              email?.time ?? "18:30",
              email?.weekdays.length ? email.weekdays : allDays,
            )}
            next={data.emailNext}
            last={
              data.lastEmail
                ? data.lastEmail.acceptedAt
                  ? `Provider accepted · ${timestampLabel(data.lastEmail.acceptedAt)}`
                  : `${data.lastEmail.status === "REVIEW" ? "Needs provider review" : "Delivery failed"} · ${data.lastEmail.firstAttemptAt ? "first attempt" : "queued"} ${timestampLabel(data.lastEmail.firstAttemptAt ?? data.lastEmail.createdAt)}`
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
            links={
              <Link href="/automation/daily-email">
                Preview report &amp; view history
              </Link>
            }
            notice={
              !ownerEmailReady && (
                <p className="notice">
                  Delivery on hold. Missing: {data.ownerEmailMissing.join(", ")}
                  .{" "}
                  <Link href="/automation/daily-email?diagnostics=1#delivery-diagnostics">
                    Delivery diagnostics
                  </Link>
                </p>
              )
            }
            editor={
              <OwnerEmailForm setting={email} owners={data.emailOwners} />
            }
          />
        )}
      </ScheduleSection>
      <ScheduleSection
        id="reminder-enable-controls"
        title="Station operations reminders"
      >
        {reminderKinds
          .filter(
            (kind) => data.features.dealershipBilling || kind !== "DEALER",
          )
          .map((kind) => {
            const current = reminderPolicies.find(
              (policy) => policy.kind === kind,
            );
            const title =
              kind === "MAINTENANCE"
                ? "Maintenance due-date reminders"
                : kind === "CERTIFICATION"
                  ? "Certification due-date reminders"
                  : "Dealership invoice reminders";
            const ready =
              !!current &&
              current.recipients.length > 0 &&
              current.escalationRecipients.length > 0;
            const active = current?.active ?? false;
            return (
              <ScheduleItem
                key={kind}
                title={title}
                anchorId={`policy-${kind.toLowerCase()}`}
                description={
                  kind === "DEALER"
                    ? "Internal in-app reminders for unpaid dealership invoices."
                    : "Internal in-app reminders for upcoming and overdue dates."
                }
                cadence={
                  current
                    ? `${current.advanceDays} days before due · Escalate after ${current.escalationDays} days overdue`
                    : "Uses the hourly reminder check above."
                }
                status={
                  !ready && active ? "Setup required" : active ? "On" : "Off"
                }
                editorLabel="Configure"
                editor={
                  <div className="reminder-policy-form">
                    <ReminderPolicyForm
                      kind={kind}
                      current={current}
                      recipients={reminderRecipients}
                    />
                  </div>
                }
                links={
                  kind === "DEALER" ? (
                    <Link href="/invoices/collections/policy">
                      Dealer-facing emails · Collections policy
                    </Link>
                  ) : undefined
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
            links={
              <Link href="/automation#staffing-policy-form">
                Edit staffing alert
              </Link>
            }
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
