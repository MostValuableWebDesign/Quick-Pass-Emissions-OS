import { currentScope } from "@/lib/tenancy/scope";
import { readAsActor } from "@/lib/read-as-actor";
import { dueInstant } from "@/lib/time";
import { ownerEmailReadiness } from "../automation/owner-email";
import { businessFeaturePolicy } from "../business-features/policy";
import { readCertificatePortalStatusFrom } from "../certificates/portal";
import { QUICK_PASS_BUSINESS_ID } from "../setup/branding";
import { nextCertificateCheck } from "../automation/certificate-monitor-schedule";
import { allDays, nextLocalRun } from "./calendar";
import { defaultTiming, nextInvoiceDue } from "./workspace";
import { readHourlyRunnerFrom } from "../automation/hourly-control";

export async function scheduleOverview(actorId: string, now = new Date()) {
  const scope = await currentScope();
  return readAsActor(actorId, ["OWNER"], async (tx) => {
    const policy = await businessFeaturePolicy(tx, now);
    const [
      schedules,
      history,
      ownerEmail,
      emailOwners,
      lastEmail,
      personal,
      cert,
      portal,
      station,
      closures,
      hourlyAutomation,
    ] = await Promise.all([
      tx.workspaceJobSchedule.findMany(),
      tx.workspaceJobRun.findMany({ orderBy: { startedAt: "desc" }, take: 50 }),
      policy.features.dailyOwnerEmail
        ? tx.ownerEmailSetting.findUnique({ where: { id: "daily" } })
        : null,
      policy.features.dailyOwnerEmail
        ? tx.user.findMany({
            where: { active: true, role: "OWNER" },
            select: { id: true, name: true, email: true },
            orderBy: { name: "asc" },
          })
        : [],
      policy.features.dailyOwnerEmail
        ? tx.ownerSummaryEmail.findFirst({
            where: {
              OR: [
                { status: "ACCEPTED" },
                { status: "FAILED" },
                { status: "REVIEW" },
                { status: "PENDING", failure: { not: null } },
              ],
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: {
              status: true,
              createdAt: true,
              acceptedAt: true,
              firstAttemptAt: true,
            },
          })
        : null,
      tx.personalSummarySchedule.findUnique({ where: { userId: actorId } }),
      scope.certificateAccess
        ? tx.certificateAlertSchedule.findUnique({
            where: { id: "certificate-alerts" },
          })
        : null,
      scope.certificateAccess ? readCertificatePortalStatusFrom(tx, now) : null,
      scope.activeStationId
        ? tx.station.findFirst({
            where: { id: scope.activeStationId, active: true },
            select: { id: true, name: true },
          })
        : null,
      tx.closure.findMany({ select: { date: true } }),
      readHourlyRunnerFrom(tx, now),
    ]);
    const closed = new Set(closures.map(({ date }) => date));
    const monthly = schedules.find(({ kind }) => kind === "INVOICES");
    const nativeInvoiceSchedule = policy.features.dealershipBilling
      ? await tx.monthlyInvoiceSchedule.findUnique({
          where: { id: "monthly" },
          select: { enabled: true },
        })
      : null;
    const lead = policy.features.dealershipBilling
      ? await nextInvoiceDue(
          tx,
          monthly?.time ?? defaultTiming.INVOICES.time,
          monthly?.businessDay ?? 1,
          now,
        )
      : null;
    return {
      now,
      hourlyAutomation,
      features: policy.features,
      readiness: policy.status,
      schedules,
      history,
      personal,
      lastEmail,
      certificate:
        portal?.connected && station
          ? {
              schedule: cert,
              station,
              nextDueAt: cert?.enabled
                ? (cert.nextDueAt ??
                  nextCertificateCheck(
                    now,
                    cert.time,
                    cert.intervalHours,
                    closed,
                  ))
                : null,
            }
          : null,
      ownerEmail,
      emailOwners,
      ownerEmailMissing: ownerEmailReadiness(
        scope.businessId === QUICK_PASS_BUSINESS_ID &&
          scope.environmentIntegrations,
        ownerEmail,
        emailOwners,
      ).missing,
      emailNext: ownerEmail?.active
        ? (ownerEmail.nextDueAt ??
          nextLocalRun(
            dueInstant(ownerEmail.nextDate, "00:00"),
            ownerEmail.time,
            ownerEmail.weekdays.length ? ownerEmail.weekdays : allDays,
            true,
          ))
        : null,
      lead,
      nativeInvoiceSchedule,
      staffingDefaultEnabled:
        scope.businessId === QUICK_PASS_BUSINESS_ID &&
        scope.environmentIntegrations,
    };
  });
}
