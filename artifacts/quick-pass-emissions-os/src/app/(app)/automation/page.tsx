import { StationReports } from "@/components/station-reports";
import { independentReports, reportView } from "@/modules/gcaf/retrieval/view";
import { ScheduleRow } from "./schedule-row";
import { toggleCollectionsAction } from "@/app/collections-actions";
import { readCollections } from "@/modules/collections/accounts";
import { collectionPolicy } from "@/modules/collections/ledger";
import { collectionSenderReady } from "@/modules/collections/mail";
import { summaryZoneLabel } from "@/modules/automation/hourly-timing";
import { localTimeLabel } from "@/modules/schedules/calendar";
import { localHour } from "@/modules/collections/rules";
import { requireRole } from "@/lib/require-role";
import { scheduleOverview } from "@/modules/schedules/overview";
import { CertificateActivity, SchedulesBoard } from "./schedules-board";
import { automationSettings } from "@/modules/automation/service";
import { briefScheduleOverview } from "@/modules/georgia-brief/service";
import { certificateMonitorScheduleSettings } from "@/modules/automation/certificate-monitor-schedule";
import { certificateEmailSettings } from "@/modules/automation/certificate-email-settings";
import { lowVolumeSettings } from "@/modules/automation/low-volume";
import { PageHeader } from "@/components/shared";
import {
  automationActivity,
  activityFilter,
  activityPage,
} from "@/modules/automation/activity";
import { AutomationActivity } from "./automation-activity";
import "./schedules.css";
import { currentScope } from "@/lib/tenancy/scope";
import { QUICK_PASS_BUSINESS_ID } from "@/modules/setup/branding";

export default async function Automation({
  searchParams,
}: {
  searchParams: Promise<{
    stationId?: string;
    history?: string;
    deliveryPage?: string;
    activity?: string;
    activityPage?: string;
  }>;
}) {
  const user = await requireRole(["OWNER"]);
  const [s, scheduleData, params, briefControl, scope] = await Promise.all([
    automationSettings(user.id),
    scheduleOverview(user.id),
    searchParams,
    briefScheduleOverview(),
    currentScope(),
  ]);
  const stationData = independentReports(user)
    ? await reportView(user.id, { stationId: params.stationId })
    : undefined;
  const [collections, senderReady] = scheduleData.features.dealershipBilling
    ? await Promise.all([
        readCollections(user.id, collectionPolicy),
        collectionSenderReady(),
      ])
    : [null, false];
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
  return (
    <>
      <PageHeader
        title="Automated Schedules"
        eyebrow={false}
        className="schedule-page-heading"
        description="Manage scheduled checks, reports, and alert delivery for your workspace."
      />
      {stationData !== undefined && (
        <StationReports mode="schedules" data={stationData} />
      )}
      <SchedulesBoard
        data={scheduleData}
        reminderPolicies={s.policies}
        reminderRecipients={s.recipients}
        collectionsRow={
          collections && (
            <ScheduleRow
              title="Dealership collections"
              anchorId="dealer-collections"
              hourlyControlled
              description={
                isQuickPass
                  ? "Prepares invoice payment emails for approval by a YES or NO reply to qpemissions@gmail.com."
                  : "Prepares invoice payment emails for approval by an owner or business-wide manager."
              }
              cadence={`Hourly · New proposals after ${localTimeLabel(localHour(collections.policy.hour))} ${summaryZoneLabel(collections.policy.timeZone)}`}
              status={collections.row?.enabled ? "On" : "Off"}
              toggle={{
                enabled: collections.row?.enabled ?? false,
                action: toggleCollectionsAction,
                fields: {
                  version: collections.row?.version ?? 0,
                  enabled: String(!collections.row?.enabled),
                },
              }}
              nextUnavailable={
                collections.row?.enabled && !senderReady
                  ? "Sender setup required"
                  : undefined
              }
              configureLink={{
                href: "/invoices/collections/policy",
                label: "Collections policy",
              }}
              statusDetails={
                !senderReady &&
                !collections.row?.enabled && (
                  <span>Email sender setup required</span>
                )
              }
            />
          )
        }
        certificateAlerts={certificateAlerts}
        certificateSettings={certificateSettings}
        staffingAlerts={staffingAlerts}
        briefControl={briefControl}
      />
      <AutomationActivity feed={activity} deliveryPage={params.deliveryPage}>
        {stationData !== undefined &&
          ["all", "jobs"].includes(activity.filter) && (
            <StationReports mode="activity" data={stationData} />
          )}
        <CertificateActivity
          data={scheduleData}
          certificateAlerts={certificateAlerts}
          certificateSettings={certificateSettings}
          certificateHistoryOpen={params.deliveryPage !== undefined}
        />
      </AutomationActivity>
    </>
  );
}
