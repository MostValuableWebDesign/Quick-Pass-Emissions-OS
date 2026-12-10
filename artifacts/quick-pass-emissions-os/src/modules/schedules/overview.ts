import { currentScope } from "@/lib/tenancy/scope";
import { readAsActor } from "@/lib/read-as-actor";
import { addDays, businessDate, dueInstant } from "@/lib/time";
import { ownerEmailConfig } from "@/lib/email/owner-summary";
import {
  emissionsPlanWhere,
  emissionsTaskWhere,
  emissionsTemplateWhere,
} from "@/lib/product-scope";
import { businessFeaturePolicy } from "../business-features/policy";
import { readCertificatePortalStatusFrom } from "../certificates/portal";
import { QUICK_PASS_BUSINESS_ID } from "../setup/branding";
import { nextCertificateCheck } from "../automation/certificate-monitor-schedule";
import { allDays, nextLocalRun } from "./calendar";
import { defaultTiming, nextInvoiceDue } from "./workspace";
import { occursOn } from "../tasks/recurrence";
import { hourMs, hourlyRunnerKind } from "../automation/hourly-timing";

export async function scheduleOverview(actorId: string, now = new Date()) {
  const scope = await currentScope();
  return readAsActor(actorId, ["OWNER"], async (tx) => {
    const policy = await businessFeaturePolicy(tx, now);
    const today = businessDate(now);
    const [
      schedules,
      history,
      setting,
      ownerEmail,
      lastEmail,
      summaries,
      owners,
      personal,
      cert,
      portal,
      station,
      templates,
      task,
      maintenance,
      ticket,
      closures,
      nativeJobs,
      lastHourlyRun,
    ] = await Promise.all([
      tx.workspaceJobSchedule.findMany(),
      tx.workspaceJobRun.findMany({ orderBy: { startedAt: "desc" }, take: 50 }),
      tx.businessSetting.findUnique({ where: { id: "business" } }),
      policy.features.dailyOwnerEmail
        ? tx.ownerEmailSetting.findUnique({ where: { id: "daily" } })
        : null,
      policy.features.dailyOwnerEmail
        ? tx.ownerSummaryEmail.findFirst({
            orderBy: { createdAt: "desc" },
            select: { status: true, createdAt: true },
          })
        : null,
      tx.summarySchedule.findMany({ orderBy: { revision: "desc" }, distinct: ["key"] }),
      tx.user.findMany({
        where: { active: true, role: "OWNER" },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      tx.personalSummarySchedule.findUnique({ where: { userId: actorId } }),
      scope.certificateAccess
        ? tx.certificateAlertSchedule.findUnique({ where: { id: "certificate-alerts" } })
        : null,
      scope.certificateAccess ? readCertificatePortalStatusFrom(tx, now) : null,
      scope.activeStationId
        ? tx.station.findFirst({
            where: { id: scope.activeStationId, active: true },
            select: { id: true, name: true },
          })
        : null,
      tx.taskTemplate.findMany({
        where: { ...emissionsTemplateWhere, active: true, employee: { user: { active: true } } },
        select: {
          title: true,
          area: true,
          managerTask: true,
          frequency: true,
          startDate: true,
          endDate: true,
          weekdays: true,
          dueTime: true,
        },
      }),
      tx.taskInstance.findFirst({
        where: {
          ...emissionsTaskWhere,
          dueAt: { gte: now },
          status: { notIn: ["COMPLETED", "CANCELLED"] },
        },
        orderBy: { dueAt: "asc" },
        select: { title: true, dueAt: true },
      }),
      tx.maintenancePlan.findFirst({
        where: { AND: [emissionsPlanWhere, { equipment: { active: true } }], active: true },
        orderBy: [{ nextDueDate: "asc" }, { dueTime: "asc" }],
        select: { title: true, nextDueDate: true, dueTime: true },
      }),
      tx.maintenanceTicket.findFirst({
        where: {
          planId: { not: null },
          dueAt: { gte: now },
          status: { notIn: ["COMPLETED", "CANCELLED"] },
        },
        orderBy: { dueAt: "asc" },
        select: { title: true, dueAt: true },
      }),
      tx.closure.findMany({ select: { date: true } }),
      tx.automationJob.findMany({
        orderBy: { createdAt: "desc" },
        take: 100,
        select: { scheduleId: true, status: true, completedAt: true },
      }),
      tx.workspaceJobRun.findFirst({
        where: { kind: hourlyRunnerKind, status: "SUCCESS", completedAt: { not: null } },
        orderBy: { startedAt: "desc" },
        select: { completedAt: true },
      }),
    ]);
    const closed = new Set(closures.map(({ date }) => date));
    let plannedTask = task;
    for (const template of templates) {
      for (let offset = 0; offset < 32; offset++) {
        const day = addDays(today, offset);
        if (!occursOn(template, day, setting?.operatingDays ?? [], closed)) continue;
        const dueAt = dueInstant(day, template.dueTime);
        if (dueAt < now) continue;
        if (!plannedTask || dueAt < plannedTask.dueAt)
          plannedTask = { title: template.title, dueAt };
        break;
      }
    }
    const monthly = schedules.find(({ kind }) => kind === "INVOICES");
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
      openDays: setting?.configured ? setting.operatingDays : [],
      closed,
      lastHourlySuccess: lastHourlyRun?.completedAt ?? null,
      hourlyRecentlyVerified:
        !!lastHourlyRun?.completedAt &&
        lastHourlyRun.completedAt.getTime() >= now.getTime() - 2 * hourMs,
      features: policy.features,
      readiness: policy.status,
      schedules,
      history,
      summaries,
      owners,
      personal,
      nativeJobs,
      lastEmail,
      task: plannedTask,
      plan: ticket?.dueAt
        ? { title: ticket.title, dueAt: ticket.dueAt }
        : maintenance
          ? {
              title: maintenance.title,
              dueAt: dueInstant(maintenance.nextDueDate, maintenance.dueTime),
            }
          : null,
      certificate:
        portal?.connected && station
          ? {
              schedule: cert,
              station,
              nextDueAt: cert?.enabled
                ? (cert.nextDueAt ??
                  nextCertificateCheck(now, cert.time, cert.intervalHours, closed))
                : null,
            }
          : null,
      ownerEmail,
      emailReady:
        scope.businessId === QUICK_PASS_BUSINESS_ID &&
        scope.environmentIntegrations &&
        !!ownerEmailConfig(),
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
    };
  });
}
