import Link from "next/link";
import { ScheduleRow } from "./schedule-row";
import { toggleCollectionsAction } from "@/app/collections-actions";
import { readCollections } from "@/modules/collections/accounts";
import { collectionPolicy } from "@/modules/collections/ledger";
import { collectionSenderReady } from "@/modules/collections/mail";
import { localHour } from "@/modules/collections/rules";
import type { ReactNode } from "react";
import { requireRole } from "@/lib/require-role";
import { scheduleOverview } from "@/modules/schedules/overview";
import { SchedulesBoard } from "./schedules-board";
import { HourlyAutomationControl } from "./hourly-automation-control";
import { automationSettings } from "@/modules/automation/service";
import {
  briefCollectionTiming,
  briefDiagnostics,
  isBriefOperator,
} from "@/modules/georgia-brief/service";
import { certificateEmailSettings } from "@/modules/automation/certificate-email-settings";
import { lowVolumeSettings } from "@/modules/automation/low-volume";
import { Empty, PageHeader } from "@/components/shared";
import { Badge, fmtInstant, jobTone } from "@/components/phase5";
import { ForecastForm, RetryForm } from "@/components/phase5-forms";
import "./schedules.css";
import { currentScope } from "@/lib/tenancy/scope";
import { QUICK_PASS_BUSINESS_ID } from "@/modules/setup/branding";
import { ReminderSettings } from "./reminder-settings";

function ScheduleDetails({
  title,
  children,
  contentId,
  open,
}: {
  title: string;
  children: ReactNode;
  contentId?: string;
  open?: boolean;
}) {
  return (
    <details className="schedule-details" open={open}>
      <summary>{title}</summary>
      <div className="schedule-details-body" id={contentId}>
        {children}
      </div>
    </details>
  );
}

export default async function Automation({
  searchParams,
}: {
  searchParams: Promise<{ history?: string; deliveryPage?: string }>;
}) {
  const user = await requireRole(["OWNER"]);
  const canEditBrief = isBriefOperator(user.id);
  const [
    s,
    scheduleData,
    params,
    briefControl,
    collections,
    scope,
    senderReady,
  ] = await Promise.all([
    automationSettings(user.id),
    scheduleOverview(user.id),
    searchParams,
    canEditBrief
      ? briefDiagnostics()
      : briefCollectionTiming().then((collection) => ({
          collection,
          due: null,
        })),
    readCollections(user.id, collectionPolicy),
    currentScope(),
    collectionSenderReady(),
  ]);
  const isQuickPass = scope.businessId === QUICK_PASS_BUSINESS_ID;
  const [certificateAlerts, staffingAlerts] = await Promise.all([
    certificateEmailSettings(user.id),
    scheduleData.features.staffingAlerts ? lowVolumeSettings(user.id) : null,
  ]);
  const certificateForecast = s.forecasts
    .filter(({ key }) => key === "certificates")
    .sort((a, b) => b.revision - a.revision)[0];
  return (
    <>
      <PageHeader
        title="Automated Schedules"
        eyebrow={false}
        className="schedule-page-heading"
        description="Control when scheduled work runs, then manage the reminder rules and recipients those runs use."
      />
      <HourlyAutomationControl initial={scheduleData.hourlyAutomation} />
      <SchedulesBoard
        data={scheduleData}
        reminderPolicies={s.policies}
        certificateAlerts={{
          connected: certificateAlerts.connected,
          configured:
            certificateAlerts.connected &&
            certificateAlerts.configured &&
            !!certificateAlerts.policy?.recipients.length,
          policy: certificateAlerts.policy,
        }}
        staffingAlerts={
          staffingAlerts
            ? {
                configured:
                  !!staffingAlerts.settings && !!staffingAlerts.policy,
                enabled: staffingAlerts.settings?.active ?? false,
                employeeName: staffingAlerts.policy?.employeeName ?? null,
              }
            : null
        }
        briefControl={{
          collection: briefControl.collection,
          due: briefControl.due,
          canEdit: canEditBrief,
        }}
      />
      <ReminderSettings
        userId={user.id}
        deliveryPage={Number(params.deliveryPage ?? 1)}
        historyOpen={params.deliveryPage !== undefined}
      />
      <section
        className="schedule-section"
        id="dealer-collections"
        aria-label="Dealer collections"
      >
        {!senderReady && collections.row?.enabled && (
          <p className="notice">
            The collections sender is not configured. The hourly runner will not
            prepare or send dealership emails.
          </p>
        )}
        {isQuickPass && senderReady && collections.row?.enabled && (
          <p className="notice">
            Quick Pass sends each proposed dealership email to
            qpemissions@gmail.com first. Reply exactly YES or NO to that email;
            replies are checked during the hourly run. Approved dealership
            emails are also sent from this address.
          </p>
        )}
        <ScheduleRow
          title="Automated collections"
          description={
            isQuickPass
              ? "Checks once an hour. Quick Pass sends each eligible email from qpemissions@gmail.com, with a YES or NO approval required before dealership delivery."
              : "Checks once an hour. Eligible dealership emails wait for an owner or business-wide manager to approve each message."
          }
          cadence={`Hourly · After ${localHour(collections.policy.hour)} ${collections.policy.timeZone}`}
          status={collections.row?.enabled ? "On" : "Off"}
          workspacePaused={!scheduleData.hourlyAutomation.enabled}
          toggle={{
            enabled: collections.row?.enabled ?? false,
            action: toggleCollectionsAction,
            fields: {
              version: collections.row?.version ?? 0,
              enabled: String(!collections.row?.enabled),
            },
          }}
          links={
            <>
              <Link href="/invoices/collections/policy">
                Collections policy
              </Link>
              {!senderReady && (
                <span className="muted">Email sender setup required</span>
              )}
            </>
          }
        />
      </section>
      <ScheduleDetails title="Inventory forecast policies">
        <ForecastForm
          k="certificates"
          name="Certificates"
          current={certificateForecast}
        />
      </ScheduleDetails>
      <ScheduleDetails
        title="Scheduled run history"
        contentId="hourly-run-history"
        open={params.history === "hourly" || undefined}
      >
        {!scheduleData.history.length ? (
          <p>No runs recorded yet.</p>
        ) : (
          <div>
            {scheduleData.history.map((run) => (
              <div key={run.id} className="list-row">
                <div>
                  <strong>{run.kind.replaceAll("_", " ").toLowerCase()}</strong>
                  <p>
                    {run.detail ?? run.status} · {fmtInstant(run.startedAt)}
                  </p>
                </div>
                <div>
                  {run.status}
                  {run.completedAt
                    ? ` · ${Math.round((run.completedAt.getTime() - run.startedAt.getTime()) / 1000)}s`
                    : ""}
                </div>
              </div>
            ))}
          </div>
        )}
      </ScheduleDetails>
      <ScheduleDetails title="Job history">
        <p className="muted">
          Failed jobs stay failed until you authorize a retry.
        </p>
        {s.jobs.length === 0 ? (
          <Empty
            title="No jobs yet"
            text="Jobs are created by active schedules."
          />
        ) : (
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label="Automation jobs"
          >
            <table>
              <caption className="sr-only">Automation jobs</caption>
              <thead>
                <tr>
                  {[
                    "Kind",
                    "Occurrence",
                    "Due",
                    "Status",
                    "Attempts",
                    "Next attempt",
                    "Failure",
                    "Action",
                  ].map((h) => (
                    <th scope="col" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.jobs.map((j) => (
                  <tr key={j.id}>
                    <td>{j.kind}</td>
                    <td>{j.occurrenceDate ?? "None"}</td>
                    <td>{fmtInstant(j.dueAt)}</td>
                    <td>
                      <Badge tone={jobTone(j.status)}>
                        {j.status.toLowerCase()}
                      </Badge>
                    </td>
                    <td>{j.attempts}</td>
                    <td>{fmtInstant(j.nextAttemptAt)}</td>
                    <td>{j.failure ?? ""}</td>
                    <td>
                      {j.status === "FAILED" ? <RetryForm id={j.id} /> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ScheduleDetails>
      <ScheduleDetails title="Delivery history">
        {s.deliveries.length === 0 ? (
          <Empty
            title="No deliveries yet"
            text="Deliveries are recorded when summaries or reminders are created."
          />
        ) : (
          <div
            className="table-scroll"
            tabIndex={0}
            role="region"
            aria-label="Deliveries"
          >
            <table>
              <caption className="sr-only">Deliveries</caption>
              <thead>
                <tr>
                  {["Delivered", "Recipient", "Type", "Status", "Failure"].map(
                    (h) => (
                      <th scope="col" key={h}>
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {s.deliveries.map((d) => (
                  <tr key={d.id}>
                    <td>{fmtInstant(d.deliveredAt)}</td>
                    <td>
                      {s.recipients.find((u) => u.id === d.userId)?.name ??
                        d.userId}
                    </td>
                    <td>{d.summaryId ? "Summary" : "Reminder"}</td>
                    <td>
                      <Badge tone={jobTone(d.status)}>
                        {d.status.toLowerCase()}
                      </Badge>
                    </td>
                    <td>{d.failure ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ScheduleDetails>
    </>
  );
}
