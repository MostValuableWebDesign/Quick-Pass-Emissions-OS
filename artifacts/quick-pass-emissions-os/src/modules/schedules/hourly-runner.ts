import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { systemDb } from "@/lib/system-db";
import { runInBusiness } from "@/lib/tenancy/scope";
import {
  hourlyAllowed,
  hourlyControlTiming,
  hourlyLeaseMs,
  readHourlyControl,
} from "../automation/hourly-control";
import { hourlyRunnerKind, hourSlot } from "../automation/hourly-timing";
import { runDealerCollections } from "../collections/runner";
import { runAutomationQueue } from "../automation/jobs";
import { dispatchWorkspaceJob } from "./dispatch-workspace";

const kind = hourlyRunnerKind;

async function runWorkspaceHour(businessId: string, now: Date) {
  const dueAt = hourSlot(now);
  const token = randomUUID();
  const where = { businessId_kind: { businessId, kind } };
  const runKey = { businessId_kind_dueAt: { businessId, kind, dueAt } };
  const started = Date.now();

  const claimed = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183506)`;
    const control = await readHourlyControl(tx);
    if (!hourlyAllowed(control, now) || (control?.leaseUntil && control.leaseUntil > now))
      return false;
    const prior = await tx.workspaceJobRun.findUnique({ where: runKey });
    if (prior && ["SUCCESS", "FAILED"].includes(prior.status)) return false;

    const lease = {
      leaseToken: token,
      leaseUntil: new Date(now.getTime() + hourlyLeaseMs),
    };
    await tx.workspaceJobSchedule.upsert({
      where,
      create: { businessId, kind, ...hourlyControlTiming, ...lease },
      update: lease,
    });
    await tx.workspaceJobRun.updateMany({
      where: { kind, dueAt: { lt: dueAt }, status: "RUNNING" },
      data: {
        status: "FAILED",
        completedAt: now,
        detail: "The previous hourly check was interrupted.",
      },
    });
    const running = {
      status: "RUNNING",
      startedAt: now,
      completedAt: null,
      detail: null,
    };
    await tx.workspaceJobRun.upsert({
      where: runKey,
      create: { businessId, kind, dueAt, ...running },
      update: running,
    });
    return true;
  });
  if (!claimed) return null;

  let failed = false;
  try {
    const reminders = await db.workspaceJobSchedule.findFirst({
      where: { kind: "REMINDERS", enabled: true, nextDueAt: { lte: now } },
    });
    if (reminders) failed = (await dispatchWorkspaceJob(reminders, now))?.status === "FAILED";
    await runAutomationQueue(now, false);
    if ((await runDealerCollections(now)).failed) failed = true;
  } catch {
    failed = true;
  }

  return db.$transaction(async (tx) => {
    // The master token fences late workers after pause or timeout. Due jobs keep
    // their existing individual claims and occurrence keys.
    const released = await tx.workspaceJobSchedule.updateMany({
      where: { kind, leaseToken: token },
      data: { leaseUntil: null, leaseToken: null },
    });
    if (!released.count) return "SKIPPED";
    const status = failed ? "FAILED" : "SUCCESS";
    await tx.workspaceJobRun.update({
      where: runKey,
      data: {
        status,
        completedAt: new Date(now.getTime() + Date.now() - started),
        detail: failed
          ? "An hourly job failed. Review job history."
          : "Hourly reminders and collections check completed.",
      },
    });
    return status;
  });
}

export async function checkHourlyWorkspaces(now: Date) {
  const workspaces = await systemDb.business.findMany({
    where: {
      tWorkspaceJobSchedule: {
        none: {
          kind,
          OR: [{ enabled: false }, { nextDueAt: { gt: now } }, { leaseUntil: { gt: now } }],
        },
      },
      tWorkspaceJobRun: {
        none: {
          kind,
          dueAt: hourSlot(now),
          status: { in: ["SUCCESS", "FAILED"] },
        },
      },
    },
    select: { id: true },
  });
  const results: { businessId: string; kind: string; status: string }[] = [];
  for (const { id } of workspaces) {
    const status = await runInBusiness(id, () => runWorkspaceHour(id, now)).catch(() => "FAILED");
    if (status) results.push({ businessId: id, kind, status });
  }
  return results;
}
