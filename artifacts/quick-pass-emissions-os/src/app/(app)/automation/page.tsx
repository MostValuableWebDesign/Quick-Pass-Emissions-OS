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
import { automationSettings } from "@/modules/automation/service";
import { briefScheduleOverview } from "@/modules/georgia-brief/service";
import { certificateMonitorScheduleSettings } from "@/modules/automation/certificate-monitor-schedule";
import { certificateEmailSettings } from "@/modules/automation/certificate-email-settings";
import { lowVolumeSettings } from "@/modules/automation/low-volume";
import { PageHeader } from "@/components/shared";
import { ForecastForm } from "@/components/phase5-forms";
import {
  automationActivity,
  activityFilter,
  activityPage,
} from "@/modules/automation/activity";
import { AutomationActivity } from "./automation-activity";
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
  searchParams: Promise<{
    history?: string;
    deliveryPage?: string;
    activity?: string;
    activityPage?: string;
  }>;
}) {
  const user = await requireRole(["OWNER"]);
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
    briefScheduleOverview(),
    readCollections(user.id, collectionPolicy),
    currentScope(),
    collectionSenderReady(),
  ]);
  const isQuickPass = scope.businessId === QUICK_PASS_BUSINESS_ID;
  const [certificateAlerts, certificateSettings, staffingAlerts, activity] =
    await Promise.all([
      certificateEmailSettings(
        user.id,
        Math.max(1, Number(params.deliveryPage) || 1),
      ),
      certificateMonitorScheduleSettings(user.id),
      scheduleData.features.staffingAlerts ? lowVolumeSettings(user.id) : null,
      automationActivity(
        user.id,
        activityFilter(
          params.activity ?? (params.history === "hourly" ? "runs" : undefined),
        ),
        activityPage(params.activityPage),
      ),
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
      <SchedulesBoard
        data={scheduleData}
        reminderPolicies={s.policies}
        reminderRecipients={s.recipients}
        collectionsRow={
          <ScheduleRow
            title="Dealership collections"
            anchorId="dealer-collections"
            description={
              isQuickPass
                ? "Checks once an hour. Quick Pass sends each eligible email from qpemissions@gmail.com, with a YES or NO approval required before dealership delivery."
                : "Checks once an hour. Eligible dealership emails wait for an owner or business-wide manager to approve each message."
            }
            cadence={`Hourly · After ${localHour(collections.policy.hour)} ${collections.policy.timeZone}`}
            status={collections.row?.enabled ? "On" : "Off"}
            toggle={{
              enabled: collections.row?.enabled ?? false,
              action: toggleCollectionsAction,
              fields: {
                version: collections.row?.version ?? 0,
                enabled: String(!collections.row?.enabled),
              },
            }}
            notice={
              collections.row?.enabled &&
              (!senderReady ? (
                <p className="notice">
                  The collections sender is not configured. The hourly runner
                  will not prepare or send dealership emails.
                </p>
              ) : isQuickPass ? (
                <p className="notice">
                  Quick Pass sends each proposed dealership email to
                  qpemissions@gmail.com first. Reply exactly YES or NO to that
                  email; replies are checked during the hourly run. Approved
                  dealership emails are also sent from this address.
                </p>
              ) : null)
            }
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
        }
        certificateAlerts={certificateAlerts}
        certificateSettings={certificateSettings}
        certificateHistoryOpen={params.deliveryPage !== undefined}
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
        briefControl={briefControl}
      />
      <ReminderSettings userId={user.id} />
      <ScheduleDetails title="Inventory forecast policies">
        <ForecastForm
          k="certificates"
          name="Certificates"
          current={certificateForecast}
        />
      </ScheduleDetails>
      <AutomationActivity
        feed={activity}
        open={
          params.activity !== undefined ||
          params.activityPage !== undefined ||
          params.history === "hourly"
        }
        deliveryPage={params.deliveryPage}
      />
    </>
  );
}
