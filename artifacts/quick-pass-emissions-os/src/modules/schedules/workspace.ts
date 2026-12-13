import { z } from "zod";
import type { Prisma, WorkspaceJobSchedule } from "@prisma/client";
import { addDays, businessDate, dueInstant } from "@/lib/time";
import { currentBusinessId } from "@/lib/tenancy/scope";
import { timeString } from "@/lib/validation";
import { audit, requireRule } from "../phase2";
import { automation } from "../automation/transaction";
import { followingHour } from "../automation/hourly-timing";
import { businessFeaturePolicy } from "../business-features/policy";
import { monthlyBillingPeriod, previousBillingMonth } from "../finance/monthly-billing-calendar";
import { allDays, nextLocalRun, weekOf } from "./calendar";

export const editableKinds = [
  "REMINDERS",
  "STAFFING",
  "INVOICES",
  "PAYROLL",
  "BRIEF_DELIVERY",
] as const;
export type EditableKind = (typeof editableKinds)[number];
export type ScheduledKind = EditableKind | "OPERATIONS";
type Timing = Pick<WorkspaceJobSchedule, "time" | "weekdays" | "intervalMinutes" | "businessDay">;

export const defaultTiming: Record<ScheduledKind, Timing> = {
  REMINDERS: { time: "00:00", weekdays: allDays, intervalMinutes: 60, businessDay: 1 },
  OPERATIONS: { time: "00:00", weekdays: allDays, intervalMinutes: 1440, businessDay: 1 },
  STAFFING: { time: "14:00", weekdays: allDays, intervalMinutes: 1, businessDay: 1 },
  INVOICES: { time: "09:00", weekdays: allDays, intervalMinutes: 0, businessDay: 1 },
  PAYROLL: { time: "06:30", weekdays: [7], intervalMinutes: 0, businessDay: 1 },
  BRIEF_DELIVERY: { time: "08:00", weekdays: [1], intervalMinutes: 0, businessDay: 1 },
};

const input = z
  .object({
    kind: z.enum(editableKinds),
    enabled: z.boolean(),
    time: timeString,
    weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    businessDay: z.number().int(),
    version: z.number().int().nonnegative(),
  })
  .superRefine((value, ctx) => {
    if (
      (value.kind === "PAYROLL" || value.kind === "BRIEF_DELIVERY") &&
      value.weekdays.length !== 1
    )
      ctx.addIssue({ code: "custom", message: "Choose one day of the week." });
    if (value.kind === "INVOICES" && ![1, 5, 10].includes(value.businessDay))
      ctx.addIssue({ code: "custom", message: "Choose a supported business day." });
    if (value.kind === "STAFFING" && value.time > "23:45")
      ctx.addIssue({ code: "custom", message: "Choose a start no later than 11:45 p.m. Eastern." });
  });

export async function nextInvoiceDue(
  tx: Prisma.TransactionClient,
  time: string,
  day: number,
  now: Date,
) {
  const native = await tx.monthlyInvoiceSchedule.findUnique({
    where: { id: "monthly" },
    select: { nextMonth: true },
  });
  return dueInstant(
    monthlyBillingPeriod(native?.nextMonth ?? previousBillingMonth(businessDate(now)), day)
      .issueDate,
    time,
  );
}

export async function saveWorkspaceSchedule(actorId: string, raw: unknown, now = new Date()) {
  const value = input.parse(raw);
  return automation(actorId, ["OWNER"], async (tx) => {
    const businessId = await currentBusinessId();
    const { kind, enabled, version } = value;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`schedule:${businessId}:${kind}`}, 0))`;
    const where = { businessId_kind: { businessId, kind } };
    const old = await tx.workspaceJobSchedule.findUnique({ where });
    requireRule((old?.version ?? 0) === version, "The schedule changed. Reload and try again.");
    requireRule(
      !old?.leaseUntil || old.leaseUntil <= now,
      "This job is running. Try again when it finishes.",
    );
    const { features } = await businessFeaturePolicy(tx, now);
    if (kind === "INVOICES")
      requireRule(features.dealershipBilling, "Enable Dealership billing first.");
    if (kind === "PAYROLL")
      requireRule(features.payrollTracking, "Enable Payroll & commissions first.");
    if (kind === "STAFFING") requireRule(features.staffingAlerts, "Enable Staffing alerts first.");
    const time = kind === "REMINDERS" ? "00:00" : value.time;
    const weekdays =
      kind === "REMINDERS" ? allDays : [...new Set(value.weekdays)].sort((a, b) => a - b);
    const intervalMinutes = defaultTiming[kind].intervalMinutes;
    const businessDay = kind === "INVOICES" ? value.businessDay : 1;
    const nextDueAt = !enabled
      ? null
      : kind === "REMINDERS"
        ? followingHour(now)
        : kind === "INVOICES"
          ? await nextInvoiceDue(tx, time, businessDay, now)
          : nextLocalRun(now, time, weekdays, true);
    let deliveredWeek = old?.deliveredWeek;
    // Editing delivery timing leaves issues already visible in this workspace accessible.
    if (kind === "BRIEF_DELIVERY" && !old) {
      const published = await tx.georgiaBriefIssue.findFirst({
        where: { publishedAt: { lte: now } },
        orderBy: { week: "desc" },
        select: { week: true },
      });
      deliveredWeek = published?.week ?? weekOf(addDays(businessDate(now), -7));
    }
    const data = {
      enabled,
      time,
      weekdays,
      intervalMinutes,
      businessDay,
      nextDueAt,
      deliveredWeek,
      leaseUntil: null,
      leaseToken: null,
    };
    const schedule = await tx.workspaceJobSchedule.upsert({
      where,
      create: { businessId, kind, ...data, version: 1 },
      update: { ...data, version: { increment: 1 } },
    });
    if (kind === "REMINDERS") {
      await tx.automationJob.updateMany({
        where: { kind: "REMINDERS", status: { in: ["PENDING", "RUNNING"] } },
        data: {
          status: "SUPERSEDED",
          leaseToken: null,
          leaseUntil: null,
          failure: "Reminder schedule changed.",
        },
      });
    }
    await audit(tx, actorId, "WORKSPACE_JOB_SCHEDULE_CHANGED", kind, {
      enabled,
      time,
      weekdays,
      intervalMinutes,
      businessDay,
      version: schedule.version,
    });
    return schedule;
  });
}

export async function setWorkspaceScheduleEnabled(actorId: string, raw: unknown, now = new Date()) {
  const { kind, enabled, version } = z
    .object({
      kind: z.enum(editableKinds),
      enabled: z.boolean(),
      version: z.number().int().nonnegative(),
    })
    .parse(raw);
  const timing = await automation(actorId, ["OWNER"], async (tx) => {
    const businessId = await currentBusinessId();
    const current = await tx.workspaceJobSchedule.findUnique({
      where: { businessId_kind: { businessId, kind } },
    });
    requireRule((current?.version ?? 0) === version, "The schedule changed. Reload and try again.");
    const fallback = defaultTiming[kind];
    return {
      time: current?.time ?? fallback.time,
      weekdays: current?.weekdays ?? fallback.weekdays,
      businessDay: current?.businessDay ?? fallback.businessDay,
    };
  });
  return saveWorkspaceSchedule(actorId, { kind, enabled, version, ...timing }, now);
}
