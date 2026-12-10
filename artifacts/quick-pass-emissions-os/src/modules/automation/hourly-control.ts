import { z } from "zod";
import { currentBusinessId } from "@/lib/tenancy/scope";
import { addDays, businessDate, TIMEZONE } from "@/lib/time";
import { audit, requireRule, type Tx } from "../phase2";
import { requiredInteger } from "../finance/rules";
import { allDays } from "../schedules/calendar";
import { automation } from "./transaction";
import {
  followingHour,
  hourlyRunnerKind,
  nextSummaryOccurrence,
  summaryOccurrence,
} from "./hourly-timing";
import type { HourlyRunnerSnapshot } from "./hourly-runner-state";

export const hourlyControlTiming = { time: "00:00", weekdays: allDays, intervalMinutes: 60 };
export const hourlyLeaseMs = 10 * 60_000;

export function readHourlyControl(tx: Tx) {
  return tx.workspaceJobSchedule.findFirst({ where: { kind: hourlyRunnerKind } });
}

export function hourlyAllowed(control: Awaited<ReturnType<typeof readHourlyControl>>, now: Date) {
  return control?.enabled !== false && (!control?.nextDueAt || control.nextDueAt <= now);
}

const input = z.object({ enabled: z.boolean(), version: requiredInteger(0, 1000000) });

export async function setHourlyAutomationEnabled(actorId: string, raw: unknown, now?: Date) {
  const { enabled, version } = input.parse(raw);
  return automation(actorId, ["OWNER"], async (tx) => {
    const changedAt = now ?? new Date();
    const businessId = await currentBusinessId();
    const current = await readHourlyControl(tx);
    requireRule(
      (current?.version ?? 0) === version,
      "Automation setting changed. Refresh and try again.",
    );
    if ((current?.enabled ?? true) === enabled) return;
    // On the master row, nextDueAt is the resume boundary. The runner's regular
    // hourly cadence comes from the last observed slot and does not move this boundary.
    const nextDueAt = enabled ? followingHour(changedAt) : null;
    const state = { enabled, nextDueAt, version: version + 1, leaseToken: null, leaseUntil: null };
    await tx.workspaceJobSchedule.upsert({
      where: { businessId_kind: { businessId, kind: hourlyRunnerKind } },
      create: { businessId, kind: hourlyRunnerKind, ...hourlyControlTiming, ...state },
      update: state,
    });
    if (nextDueAt) {
      await tx.workspaceJobSchedule.updateMany({
        where: { kind: "REMINDERS", enabled: true },
        data: { nextDueAt, leaseToken: null, leaseUntil: null },
      });
      const summaries = await tx.summarySchedule.findMany({ where: { active: true } });
      for (const summary of summaries) {
        const day = businessDate(nextDueAt, summary.timeZone);
        const firstDate =
          summaryOccurrence(day, summary).pickup >= nextDueAt ? day : addDays(day, 1);
        const nextDate = firstDate > summary.nextDate ? firstDate : summary.nextDate;
        await tx.summarySchedule.update({
          where: { id: summary.id },
          data: { nextDate, nextDueAt: nextSummaryOccurrence(nextDate, summary)?.pickup },
        });
      }
    } else {
      await tx.automationJob.updateMany({
        where: { kind: { in: ["REMINDERS", "SUMMARY"] }, status: { in: ["PENDING", "RUNNING"] } },
        data: {
          status: "SUPERSEDED",
          leaseToken: null,
          leaseUntil: null,
          failure: "Hourly automation was paused for this workspace.",
        },
      });
      await tx.workspaceJobSchedule.updateMany({
        where: { kind: "REMINDERS", leaseToken: { not: null } },
        data: { leaseToken: null, leaseUntil: null },
      });
      await tx.workspaceJobRun.updateMany({
        where: { kind: { in: [hourlyRunnerKind, "REMINDERS"] }, status: "RUNNING" },
        data: {
          status: "SKIPPED",
          completedAt: changedAt,
          detail: "Hourly automation was paused.",
        },
      });
    }

    await audit(tx, actorId, "HOURLY_AUTOMATION_STATUS_CHANGED", businessId, {
      enabled,
      nextDueAt: nextDueAt?.toISOString() ?? null,
      version: state.version,
    });
  });
}

export async function readHourlyRunnerFrom(
  tx: Tx,
  now = new Date(),
): Promise<HourlyRunnerSnapshot> {
  const [control, attempt, lastSuccess] = await Promise.all([
    readHourlyControl(tx),
    tx.workspaceJobRun.findFirst({
      where: { kind: hourlyRunnerKind },
      orderBy: [{ dueAt: "desc" }],
      select: { status: true, dueAt: true, startedAt: true, completedAt: true },
    }),
    tx.workspaceJobRun.findFirst({
      where: { kind: hourlyRunnerKind, status: "SUCCESS", completedAt: { not: null } },
      orderBy: [{ dueAt: "desc" }],
      select: { dueAt: true, completedAt: true },
    }),
  ]);
  return {
    asOf: now.getTime(),
    enabled: control?.enabled ?? true,
    version: control?.version ?? 0,
    timeZone: TIMEZONE,
    resumeAt: control?.nextDueAt?.getTime() ?? null,
    leaseUntil: control?.leaseUntil?.getTime() ?? null,
    attempt: attempt && {
      status: attempt.status,
      startedAt: attempt.startedAt.getTime(),
      completedAt: attempt.completedAt?.getTime() ?? null,
    },
    lastSuccess: lastSuccess?.completedAt
      ? {
          slot: lastSuccess.dueAt.getTime(),
          completedAt: lastSuccess.completedAt.getTime(),
        }
      : null,
  };
}
