import { randomUUID } from "node:crypto";
import type { WorkspaceJobSchedule } from "@prisma/client";
import { db } from "@/lib/db";
import { runInBusiness } from "@/lib/tenancy/scope";
import { businessDate, dueInstant } from "@/lib/time";
import { businessFeaturePolicy } from "../business-features/policy";
import { runJobs } from "../tasks/jobs";
import { reconcileReminders } from "../automation/reminders";
import { automationLocks } from "../automation/transaction";
import { runLowVolumeAlerts } from "../automation/low-volume";
import { generateScheduledPayrollReport } from "../payroll/weekly-report";
import { prepareMonthlyInvoiceDrafts } from "../finance/monthly-billing";
import { nextLocalRun, weekOf, weekday } from "./calendar";
import { nextInvoiceDue } from "./workspace";
import { followingHour, hourlyPickup } from "../automation/hourly-timing";
import { hourlyAllowed, readHourlyControl } from "../automation/hourly-control";

type Outcome = {
  status: "SUCCESS" | "SKIPPED" | "MISSED" | "FAILED";
  detail: string;
  nextDueAt: Date;
  deliveredWeek?: string;
};
const after = (date: Date, minutes: number) => new Date(date.getTime() + minutes * 60_000);

async function execute(row: WorkspaceJobSchedule, dueAt: Date, now: Date): Promise<Outcome> {
  const next = nextLocalRun(now, row.time, row.weekdays);
  if (row.kind === "REMINDERS") {
    const changed = await db.$transaction(
      async (tx) => {
        await automationLocks(tx);
        if (!hourlyAllowed(await readHourlyControl(tx), now)) return "paused" as const;
        const active = await tx.reminderPolicy.findMany({
          distinct: ["kind"],
          orderBy: [{ kind: "asc" }, { revision: "desc" }],
          select: { kind: true, active: true },
          where: { kind: { in: ["MAINTENANCE", "CERTIFICATION", "DEALER"] } },
        });
        if (!active.some(({ active }) => active)) return false;
        await reconcileReminders(tx, now);
        return true;
      },
      { timeout: 60_000 },
    );
    return {
      status: changed === true ? "SUCCESS" : "SKIPPED",
      detail:
        changed === true
          ? "Reminders reconciled."
          : changed === "paused"
            ? "Hourly automation is paused."
            : "No active reminder rules.",
      nextDueAt: followingHour(now),
    };
  }
  if (row.kind === "OPERATIONS") {
    const [duties, plans, future] = await Promise.all([
      db.taskTemplate.count({ where: { active: true, managerTask: false } }),
      db.maintenancePlan.count({ where: { active: true, equipment: { active: true } } }),
      db.taskInstance.findFirst({
        where: { dueAt: { gt: now }, status: { notIn: ["COMPLETED", "CANCELLED"] } },
        select: { dueAt: true },
        orderBy: { dueAt: "asc" },
      }),
    ]);
    if (!duties && !plans && !future)
      return { status: "SKIPPED", detail: "No active recurring work.", nextDueAt: next };
    const generated = await runJobs(now, { generationOnly: true });
    return {
      status: "SUCCESS",
      detail: `${generated.generated} duties or maintenance occurrences generated.`,
      nextDueAt: future && future.dueAt < next ? new Date(future.dueAt.getTime() + 1) : next,
    };
  }
  if (row.kind === "BRIEF_DELIVERY") {
    const issue = await db.georgiaBriefIssue.findFirst({
      where: { publishedAt: { lte: now }, week: { gte: weekOf(businessDate(dueAt)) } },
      orderBy: { week: "desc" },
      select: { week: true },
    });
    return issue
      ? {
          status: "SUCCESS",
          detail: `Released the issue for ${issue.week} in this workspace.`,
          deliveredWeek: issue.week,
          nextDueAt: next,
        }
      : {
          status: "SKIPPED",
          detail: "The shared official source check has not published this issue. Will recheck.",
          nextDueAt: new Date(Math.min(next.getTime(), after(now, 15).getTime())),
        };
  }
  const policy = await businessFeaturePolicy(db, now);
  if (row.kind === "INVOICES") {
    if (!policy.features.dealershipBilling)
      return {
        status: "SKIPPED",
        detail: "Dealership billing is off.",
        nextDueAt: after(now, 1440),
      };
    const work = await prepareMonthlyInvoiceDrafts(now);
    const cursor = await nextInvoiceDue(db, row.time, row.businessDay, now);
    return {
      status: work.failed ? "FAILED" : work.status === "checked" ? "SUCCESS" : "SKIPPED",
      detail: work.failed
        ? "Review the dealership billing schedule for failures."
        : `${work.prepared} monthly invoice drafts prepared.`,
      nextDueAt: cursor <= now ? after(now, work.failed ? 60 : 1) : cursor,
    };
  }
  if (row.kind === "PAYROLL") {
    if (!policy.status.payrollTracking.ready)
      return { status: "SKIPPED", detail: "Payroll setup is incomplete.", nextDueAt: next };
    const pdf = await generateScheduledPayrollReport(now, dueAt);
    return {
      status: pdf.generated ? "SUCCESS" : "SKIPPED",
      detail: pdf.generated ? "Weekly payroll review available." : "No weekly review generated.",
      nextDueAt: nextLocalRun(dueAt, row.time, row.weekdays),
    };
  }
  if (row.kind === "STAFFING") {
    if (!policy.status.staffingAlerts.ready)
      return {
        status: "SKIPPED",
        detail: "Staffing setup or the station connection is incomplete.",
        nextDueAt: next,
      };
    const windowStart = dueInstant(businessDate(dueAt), row.time);
    if (now >= after(windowStart, 15)) {
      const today = businessDate(now);
      const todayStart = dueInstant(today, row.time);
      const openToday =
        row.weekdays.includes(weekday(today)) && now >= todayStart && now < after(todayStart, 15);
      return {
        status: "MISSED",
        detail: "The staffing window expired. No stale recommendation was sent.",
        nextDueAt: openToday ? todayStart : next,
      };
    }
    const result = await runLowVolumeAlerts(now);
    const remaining = "remaining" in result ? result.remaining : 0;
    const retry = after(now, 1);
    if (remaining && retry >= after(windowStart, 15))
      return {
        status: "MISSED",
        detail: "The staffing window ended before complete data was available.",
        nextDueAt: next,
      };
    return {
      status: remaining || !result.checked ? "SKIPPED" : "SUCCESS",
      detail: remaining
        ? "Waiting for verified counts within the staffing window."
        : result.checked
          ? "Staffing check completed."
          : "No eligible staffing check remained.",
      nextDueAt: remaining ? retry : next,
    };
  }
  throw new Error("Unknown workspace job.");
}

export async function dispatchWorkspaceJob(row: WorkspaceJobSchedule, now: Date) {
  if (!row.nextDueAt || row.nextDueAt > now) return null;
  if (row.kind === "REMINDERS" && hourlyPickup(row.nextDueAt) > now) return null;
  const dueAt = row.nextDueAt;
  const token = randomUUID();
  return runInBusiness(row.businessId, async () => {
    const where = { businessId: row.businessId, kind: row.kind, version: row.version };
    const claim = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`schedule:${row.businessId}:${row.kind}`}, 0))`;
      if (row.kind === "REMINDERS" && !hourlyAllowed(await readHourlyControl(tx), now)) return null;
      const saved = await tx.workspaceJobSchedule.updateMany({
        where: {
          ...where,
          enabled: true,
          nextDueAt: dueAt,
          OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
        },
        data: { leaseToken: token, leaseUntil: after(now, 10) },
      });
      if (!saved.count) return null;
      return tx.workspaceJobRun.upsert({
        where: { businessId_kind_dueAt: { businessId: row.businessId, kind: row.kind, dueAt } },
        create: {
          businessId: row.businessId,
          kind: row.kind,
          dueAt,
          startedAt: now,
          status: "RUNNING",
        },
        update: { startedAt: now, status: "RUNNING", detail: "Resumed after interrupted claim." },
        select: { id: true },
      });
    });
    if (!claim) return null;
    const started = Date.now();
    let result: Outcome;
    try {
      result = await execute(row, dueAt, now);
    } catch {
      const retry =
        row.kind === "REMINDERS"
          ? followingHour(now)
          : after(now, row.kind === "STAFFING" ? 1 : 15);
      result = {
        status: "FAILED",
        detail: "The job could not finish. Review settings and job history.",
        nextDueAt: retry,
      };
      // Keep the original payroll occurrence until it can generate its report.
      if (row.kind === "PAYROLL") {
        await db.$transaction(async (tx) => {
          const released = await tx.workspaceJobSchedule.updateMany({
            where: { ...where, leaseToken: token },
            data: { leaseUntil: retry, leaseToken: null },
          });
          if (released.count)
            await tx.workspaceJobRun.update({
              where: { id: claim.id },
              data: {
                status: result.status,
                detail: result.detail,
                completedAt: new Date(now.getTime() + Date.now() - started),
              },
            });
        });
        return result;
      }
    }
    await db.$transaction(async (tx) => {
      const saved = await tx.workspaceJobSchedule.updateMany({
        where: { ...where, leaseToken: token },
        data: {
          nextDueAt: result.nextDueAt,
          deliveredWeek: result.deliveredWeek,
          leaseToken: null,
          leaseUntil: null,
        },
      });
      if (saved.count)
        await tx.workspaceJobRun.update({
          where: { id: claim.id },
          data: {
            status: result.status,
            detail: result.detail,
            completedAt: new Date(now.getTime() + Date.now() - started),
          },
        });
    });
    return result;
  });
}
