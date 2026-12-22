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
import { setBriefVisibilityAction } from "@/app/georgia-brief-actions";
import { briefPath, briefVisibilityKind } from "@/modules/georgia-brief/rules";
import { addDays, dueInstant } from "@/lib/time";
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
import { StaffingAlertForm } from "./reminder-settings";
import type { lowVolumeSettings } from "@/modules/automation/low-volume";

type Overview = Awaited<ReturnType<typeof scheduleOverview>>;
type ReminderPolicy = Awaited<
  ReturnType<typeof automationSettings>
>["policies"][number];
type ReminderRecipients = Awaited<
  ReturnType<typeof automationSettings>
>["recipients"];
type BriefControl = Awaited<ReturnType<typeof briefScheduleOverview>>;
type CertificateAlerts = Awaited<ReturnType<typeof certificateEmailSettings>>;
type CertificateSettings = Awaited<
  ReturnType<typeof certificateMonitorScheduleSettings>
>;
type StaffingAlerts = Awaited<ReturnType<typeof lowVolumeSettings>>;
const weekdayNames = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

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
        <span>Saved status &amp; controls</span>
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
  staffingAlerts,
}: {
  data: Overview;
  kind: Exclude<EditableKind, "REMINDERS">;
  title: string;
  description: string;
  ready?: boolean;
  links?: ReactNode;
  staffingAlerts?: StaffingAlerts | null;
}) {
  const schedule = data.schedules.find((item) => item.kind === kind);
  const timing = schedule ?? defaultTiming[kind];
  const last = data.history.find((item) => item.kind === kind);
  const enabled =
    schedule?.enabled ??
    (kind === "INVOICES"
      ? (data.nativeInvoiceSchedule?.enabled ?? true)
      : kind === "STAFFING"
        ? data.staffingDefaultEnabled
        : true);
  const cadence =
    kind === "INVOICES"
      ? `Monthly on the ${timing.businessDay === 1 ? "first" : timing.businessDay === 5 ? "fifth" : "tenth"} non-holiday weekday at ${localTimeLabel(timing.time)} Eastern`
      : kind === "STAFFING"
        ? cadenceLabel(timing.time, timing.weekdays) +
          " · 15-minute retry window"
        : cadenceLabel(timing.time, timing.weekdays);
  return (
    <ScheduleItem
      title={title}
      description={description}
      cadence={cadence}
      status={enabled ? (ready ? "On" : "Setup required") : "Off"}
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
      next={schedule?.nextDueAt}
      nextUnavailable={
        !enabled
          ? "Off"
          : !ready
            ? "Awaiting setup"
            : !schedule?.nextDueAt
              ? "Awaiting first runner check"
              : undefined
      }
      statusDetails={
        <>
          {!ready && (
            <span>
              {data.readiness[
                kind === "STAFFING" ? "staffingAlerts" : "payrollTracking"
              ].reasons.join(" ")}
            </span>
          )}
          {staffingAlerts && (
            <span>
              My alerts:{" "}
              <strong>
                {!staffingAlerts.settings || !staffingAlerts.policy
                  ? "Setup required"
                  : staffingAlerts.settings.active
                    ? "On"
                    : "Off"}
              </strong>
            </span>
          )}
        </>
      }
      anchorId={kind === "STAFFING" ? "notification-policies" : undefined}
      editorAnchors={
        kind === "STAFFING"
          ? ["notification-policies", "staffing-policy-form"]
          : undefined
      }
      last={
        last &&
        `${last.detail ?? last.status} · ${timestampLabel(last.completedAt ?? last.startedAt)}`
      }
      links={links}
      editor={
        <div className={staffingAlerts ? "schedule-config-grid" : undefined}>
          <section
            className={staffingAlerts ? "schedule-config-panel" : undefined}
          >
            {staffingAlerts && <h3>Check schedule</h3>}
            <WorkspaceScheduleForm
              kind={kind}
              enabled={enabled}
              time={timing.time}
              weekdays={timing.weekdays}
              businessDay={timing.businessDay}
              version={schedule?.version ?? 0}
            />
          </section>
          {staffingAlerts && <StaffingAlertForm staffing={staffingAlerts} />}
        </div>
      }
    />
  );
}

function HourlySchedules({
  data,
  reminderPolicies,
  reminderRecipients,
  collectionsRow,
}: {
  data: Overview;
  reminderPolicies: ReminderPolicy[];
  reminderRecipients: ReminderRecipients;
  collectionsRow: ReactNode;
}) {
  const reminders = data.schedules.find(({ kind }) => kind === "REMINDERS");
  const enabled = reminders?.enabled ?? true;
  const reminderLast = data.history.find(({ kind }) => kind === "REMINDERS");
  const hasActiveRules = reminderPolicies.some(
    ({ kind, active }) =>
      active && ["MAINTENANCE", "CERTIFICATION"].includes(kind),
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
      </div>
      <ScheduleList>
        <ScheduleItem
          title="Maintenance, certification & station authorization alerts"
          anchorId="reminder-enable-controls"
          editorAnchors={[
            "reminder-enable-controls",
            "policy-maintenance",
            "policy-certification",
          ]}
          description="Checks open maintenance tickets, employee certification dates, and station authorization deadlines. Creates in-app reminders for eligible owners and admins."
          cadence="Every hour"
          status={enabled ? "On" : "Off"}
          nextUnavailable={
            enabled && !hasActiveRules ? "No active reminder rules" : undefined
          }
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
          statusDetails={
            <span>
              {
                reminderPolicies.filter(
                  ({ active, kind }) =>
                    active && reminderKinds.some((allowed) => allowed === kind),
                ).length
              }{" "}
              active rules
            </span>
          }
          links={
            collectionsRow && (
              <Link href="#dealer-collections">
                Dealer-facing emails · Dealership collections
              </Link>
            )
          }
          editor={
            <div className="schedule-config-grid">
              {reminderKinds.map((kind) => {
                const current = reminderPolicies.find(
                  (policy) => policy.kind === kind,
                );
                return (
                  <section
                    className="schedule-config-panel reminder-policy-form"
                    key={kind}
                    id={`policy-${kind.toLowerCase()}`}
                  >
                    <h3>
                      {kind === "MAINTENANCE"
                        ? "Maintenance due-date reminders"
                        : "Certification due-date reminders"}
                    </h3>
                    <ReminderPolicyForm
                      kind={kind}
                      current={current}
                      recipients={reminderRecipients}
                    />
                  </section>
                );
              })}
            </div>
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
        reminderRecipients={reminderRecipients}
        collectionsRow={collectionsRow}
      />
      <ScheduleSection id="station-jobs" title="Station monitoring">
        {data.features.staffingAlerts ? (
          <WorkspaceRow
            data={data}
            kind="STAFFING"
            title="Low-volume staffing checks"
            staffingAlerts={staffingAlerts}
            ready={data.readiness.staffingAlerts.ready}
            description="Checks paid-test volume on operating days. Configure the check and your own alert preferences together."
          />
        ) : (
          <ScheduleRow
            title="Low-volume staffing checks"
            description="Checks paid-test volume on operating days."
            status="Off"
            nextUnavailable="Workspace feature disabled"
            configureLink={{ href: "/settings", label: "Business settings" }}
            anchorId="notification-policies"
          />
        )}
        <ScheduleItem
          title="Certificate monitoring"
          anchorId="certificate-monitoring"
          description="Scheduled stock checks and incident-based email delivery."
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
          statusDetails={
            certificateConnected && (
              <>
                <span>
                  Stock checks:{" "}
                  <strong>{certificateChecksEnabled ? "On" : "Off"}</strong>
                </span>
                <span>
                  Incident emails:{" "}
                  <strong>
                    {certificateAlerts.policy?.active ? "On" : "Off"}
                  </strong>
                </span>
                {certificateAlerts.policy?.active &&
                  !certificateChecksEnabled && (
                    <span>
                      Stock checks paused. Pending email retries remain
                      eligible.
                    </span>
                  )}
                {certificateAlerts.policy?.active &&
                  !certificateAlerts.configured && (
                    <span>Public HTTPS app URL required for emails.</span>
                  )}
              </>
            )
          }
          next={cert?.nextDueAt}
          nextUnavailable={
            !certificateConnected
              ? "Awaiting setup"
              : !certificateChecksEnabled
                ? "Stock checks off"
                : undefined
          }
          nextFieldLabel="Next stock check"
          editorLabel="Configure"
          configureLink={
            !certificateConnected
              ? { href: "/settings/gcaf", label: "Connect GCAF" }
              : undefined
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
        />
      </ScheduleSection>
      {(data.features.dealershipBilling ||
        data.features.payrollTracking ||
        data.features.dailyOwnerEmail) && (
        <ScheduleSection id="billing-jobs" title="Billing & business reports">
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
          {data.features.dailyOwnerEmail && (
            <ScheduleItem
              title="Daily owner email"
              anchorId="daily-owner-email"
              editorAnchors={["daily-owner-email"]}
              description="Emails the current-day business report to selected Owners."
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
              nextUnavailable={
                !email?.active
                  ? "Off"
                  : !ownerEmailReady
                    ? "Setup required"
                    : undefined
              }
              last={
                data.lastEmail
                  ? data.lastEmail.acceptedAt
                    ? `Provider accepted · ${timestampLabel(data.lastEmail.acceptedAt)}`
                    : `${data.lastEmail.status === "REVIEW" ? "Needs provider review" : data.lastEmail.status === "PENDING" ? "Retry pending" : "Delivery failed"} · ${data.lastEmail.firstAttemptAt ? "first attempt" : "queued"} ${timestampLabel(data.lastEmail.firstAttemptAt ?? data.lastEmail.createdAt)}`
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
                    ? "Complete delivery setup first."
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
                    Delivery on hold. Missing:{" "}
                    {data.ownerEmailMissing.join(", ")}.{" "}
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
      )}
      <ScheduleSection id="report-jobs" title="Briefs & personal summaries">
        <ScheduleItem
          title="Georgia Weekly Brief"
          description="Workspace delivery preference for the shared Georgia publication."
          nextFieldLabel="Next publication"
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
          nextUnavailable={
            briefEnabled && !briefControl.collection.enabled
              ? "Shared publication paused"
              : undefined
          }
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
          description="Your own scheduled summary in Notes & Tasks."
          status={personal?.enabled ? "On" : "Off"}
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
          configureLink={{
            href: "/notes?view=summaries",
            label: "Summary settings",
          }}
        />
      </ScheduleSection>
      <p className="muted">
        Personal events follow their own due timestamps.{" "}
        <Link href="/reminders">Events &amp; reminders</Link>
      </p>
    </>
  );
}

export function CertificateActivity({
  data,
  certificateAlerts,
  certificateSettings,
  certificateHistoryOpen,
}: {
  data: Overview;
  certificateAlerts: CertificateAlerts;
  certificateSettings: CertificateSettings;
  certificateHistoryOpen: boolean;
}) {
  const cert = data.certificate;
  const certificateConnected =
    !!cert &&
    certificateAlerts.connected &&
    certificateSettings.portal.connected;
  return certificateConnected && cert ? (
    <CertificateEmailHistory
      settings={certificateAlerts}
      historyOpen={certificateHistoryOpen}
      stockHistory={
        <div className="reminder-attempt-facts">
          <p>
            <strong>Last successful stock check</strong>
            <span>
              {certificateSettings.portal.checkedAt
                ? timestampLabel(new Date(certificateSettings.portal.checkedAt))
                : cert.schedule?.lastSuccessAt
                  ? timestampLabel(cert.schedule.lastSuccessAt)
                  : "No successful check recorded"}
            </span>
          </p>
          {certificateSettings.portal.balance !== null && (
            <p>
              <strong>Last verified balance</strong>
              <span>{certificateSettings.portal.balance} certificates</span>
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
              <span>{timestampLabel(cert.schedule.lastSuccessAt)}</span>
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
  ) : null;
}
