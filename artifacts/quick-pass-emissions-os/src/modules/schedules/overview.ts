import { currentScope } from "@/lib/tenancy/scope";
import { readAsActor } from "@/lib/read-as-actor";
import { addDays, businessDate, dueInstant } from "@/lib/time";
import { ownerEmailReadiness } from "../automation/owner-email";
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
import { readHourlyRunnerFrom } from "../automation/hourly-control";
import { managerTaskAreaEnabled } from "../manager/rules";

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
      emailOwners,
      lastEmail,
      personal,
      cert,
      portal,
      station,
      templates,
      task,
      plans,
      ticket,
      closures,
      hourlyAutomation,
    ] = await Promise.all([
      tx.workspaceJobSchedule.findMany(),
      tx.workspaceJobRun.findMany({ orderBy: { startedAt: "desc" }, take: 50 }),
      tx.businessSetting.findUnique({ where: { id: "business" } }),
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
      tx.taskTemplate.findMany({
        where: emissionsTemplateWhere,
        select: {
          id: true,
          version: true,
          active: true,
          title: true,
          area: true,
          managerTask: true,
          frequency: true,
          startDate: true,
          endDate: true,
          weekdays: true,
          dueTime: true,
          employee: {
            select: { user: { select: { name: true, active: true } } },
          },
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
      tx.maintenancePlan.findMany({
        where: emissionsPlanWhere,
        orderBy: [{ nextDueDate: "asc" }, { dueTime: "asc" }],
        select: {
          id: true,
          title: true,
          active: true,
          version: true,
          intervalDays: true,
          nextDueDate: true,
          dueTime: true,
          employee: {
            select: { user: { select: { name: true, active: true } } },
          },
          equipment: { select: { name: true, active: true } },
        },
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
      readHourlyRunnerFrom(tx, now),
    ]);
    const closed = new Set(closures.map(({ date }) => date));
    let plannedTask = task;
    const visibleTemplates = templates.filter((template) =>
      managerTaskAreaEnabled(template.area, policy.features),
    );
    for (const template of visibleTemplates) {
      if (!template.active || !template.employee.user.active) continue;
      for (let offset = 0; offset < 32; offset++) {
        const day = addDays(today, offset);
        if (!occursOn(template, day, setting?.operatingDays ?? [], closed))
          continue;
        const dueAt = dueInstant(day, template.dueTime);
        if (dueAt < now) continue;
        if (!plannedTask || dueAt < plannedTask.dueAt)
          plannedTask = { title: template.title, dueAt };
        break;
      }
    }
    const taskSchedules = visibleTemplates.map((template) => {
      let nextAt: Date | null = null;
      if (template.active && template.employee.user.active) {
        for (let offset = 0; offset <= 366; offset++) {
          const day = addDays(today, offset);
          if (!occursOn(template, day, setting?.operatingDays ?? [], closed))
            continue;
          const dueAt = dueInstant(day, template.dueTime);
          if (dueAt >= now) {
            nextAt = dueAt;
            break;
          }
        }
      }
      return {
        id: template.id,
        version: template.version,
        active: template.active,
        title: template.title,
        area: template.area,
        frequency: template.frequency,
        startDate: template.startDate,
        weekdays: template.weekdays,
        dueTime: template.dueTime,
        employeeName: template.employee.user.name,
        employeeActive: template.employee.user.active,
        nextAt,
      };
    });
    const maintenanceSchedules = plans.map((plan) => ({
      id: plan.id,
      version: plan.version,
      active: plan.active,
      title: plan.title,
      intervalDays: plan.intervalDays,
      nextDueDate: plan.nextDueDate,
      dueTime: plan.dueTime,
      employeeName: plan.employee.user.name,
      employeeActive: plan.employee.user.active,
      equipmentName: plan.equipment?.name ?? "Unavailable equipment",
      equipmentActive: plan.equipment?.active ?? false,
      nextAt:
        plan.active && plan.employee.user.active && plan.equipment?.active
          ? dueInstant(plan.nextDueDate, plan.dueTime)
          : null,
    }));
    const firstActiveMaintenance = maintenanceSchedules.find(
      (plan) => plan.active && plan.equipmentActive && plan.employeeActive,
    );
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
      hourlyAutomation,
      features: policy.features,
      readiness: policy.status,
      schedules,
      history,
      personal,
      taskSchedules,
      maintenanceSchedules,
      lastEmail,
      task: plannedTask,
      plan: ticket?.dueAt
        ? { title: ticket.title, dueAt: ticket.dueAt }
        : firstActiveMaintenance?.nextAt
          ? {
              title: firstActiveMaintenance.title,
              dueAt: firstActiveMaintenance.nextAt,
            }
          : null,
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
    };
  });
}
