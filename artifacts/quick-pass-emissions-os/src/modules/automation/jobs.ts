import { currentBusinessId, hasEnvironmentIntegrations } from "@/lib/tenancy/scope";
import { runGoogleAnalytics } from "../analytics/sync";
import { runDoorAccess } from "../security/service";
import { runOwnerEmails } from "./owner-email";
import { runScheduledCertificateChecks } from "./certificate-emails";
import { runLowVolumeAlerts } from "./low-volume";
import {
  generateScheduledPayrollReport,
  runWeeklyPayrollReportEmails,
} from "../payroll/weekly-report";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { automationLocks } from "./transaction";
import { reconcileReminders } from "./reminders";
import { retryAt } from "./rules";
import { hourSlot } from "./hourly-timing";
import { hourlyAllowed, readHourlyControl } from "./hourly-control";

export async function enqueueAutomation(now = new Date(), options: { reminders?: boolean } = {}) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183506)`;
    // Defensively retire legacy queued work even when a preview has only applied
    // the schema diff. The migration also retires it across every workspace.
    await tx.summarySchedule.updateMany({
      where: { OR: [{ active: true }, { nextDueAt: { not: null } }] },
      data: { active: false, nextDueAt: null },
    });
    await tx.automationJob.updateMany({
      where: {
        kind: "SUMMARY",
        status: { in: ["PENDING", "RUNNING", "FAILED"] },
      },
      data: {
        status: "SUPERSEDED",
        leaseToken: null,
        leaseUntil: null,
        failure: "Scheduled operations reports have been retired.",
      },
    });
    const control = await readHourlyControl(tx);
    if (!hourlyAllowed(control, now)) return;
    if (options.reminders !== false) {
      const slot = hourSlot(now);
      const key = `reminders:hourly:${slot.toISOString()}`;
      await tx.automationJob.upsert({
        where: {
          businessId_key: { businessId: await currentBusinessId(), key },
        },
        create: { key, kind: "REMINDERS", dueAt: slot, nextAttemptAt: slot },
        update: {},
      });
    }
    // Exhausted interrupted claims are observable terminal failures.
    await tx.automationJob.updateMany({
      where: {
        kind: "REMINDERS",
        status: "RUNNING",
        leaseUntil: { lte: now },
        attempts: { gte: 4 },
      },
      data: {
        status: "FAILED",
        failure: "Interrupted after final attempt; owner review/retry required.",
        leaseToken: null,
        leaseUntil: null,
      },
    });
    // Owners who lose access must not retain summary deliveries.
    await tx.automationDelivery.updateMany({
      where: {
        summaryId: { not: null },
        status: "DELIVERED",
        user: { OR: [{ active: false }, { role: { not: "OWNER" } }] },
      },
      data: { status: "REVOKED", failure: "Current owner permission revoked." },
    });
  });
}
export async function claimAutomation(now = new Date()) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183506)`;
    const control = await readHourlyControl(tx);
    if (!hourlyAllowed(control, now)) return null;
    const job = await tx.automationJob.findFirst({
      where: {
        attempts: { lt: 4 },
        ...(control?.nextDueAt ? { dueAt: { gte: control.nextDueAt } } : {}),
        kind: "REMINDERS",
        OR: [
          { status: "PENDING", nextAttemptAt: { lte: now } },
          { status: "RUNNING", leaseUntil: { lte: now } },
        ],
      },
      orderBy: [{ dueAt: "asc" }, { id: "asc" }],
    });
    if (!job) return null;
    return tx.automationJob.update({
      where: { id: job.id },
      data: {
        status: "RUNNING",
        attempts: { increment: 1 },
        leaseToken: randomUUID(),
        leaseUntil: new Date(now.getTime() + 300000),
        failure: null,
      },
    });
  });
}
export async function processAutomation(
  job: NonNullable<Awaited<ReturnType<typeof claimAutomation>>>,
  now = new Date(),
) {
  try {
    await db.$transaction(
      async (tx) => {
        await automationLocks(tx);
        const current = await tx.automationJob.findUnique({
          where: { id: job.id },
        });
        if (current?.status !== "RUNNING" || current.leaseToken !== job.leaseToken) return;
        if (current.kind === "SUMMARY") {
          await tx.automationJob.update({
            where: { id: current.id },
            data: {
              status: "SUPERSEDED",
              leaseToken: null,
              leaseUntil: null,
              failure: "Scheduled operations reports have been retired.",
            },
          });
          return;
        }
        if (current.kind !== "REMINDERS") return;
        const control = await readHourlyControl(tx);
        if (
          !hourlyAllowed(control, now) ||
          (control?.nextDueAt && current.dueAt < control.nextDueAt)
        )
          return;
        const fixedSchedule = await tx.workspaceJobSchedule.findFirst({
          where: { kind: "REMINDERS" },
          select: { kind: true },
        });
        if (fixedSchedule) {
          await tx.automationJob.update({
            where: { id: job.id },
            data: { status: "SUPERSEDED", leaseToken: null, leaseUntil: null },
          });
          return;
        }
        await reconcileReminders(tx, now);
        await tx.automationJob.update({
          where: { id: job.id },
          data: {
            status: "SUCCESS",
            completedAt: now,
            leaseToken: null,
            leaseUntil: null,
            failure: null,
          },
        });
      },
      {
        timeout: 60000,
        maxWait: 10000,
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      },
    );
    return true;
  } catch {
    await db.automationJob.updateMany({
      where: {
        id: job.id,
        kind: "REMINDERS",
        status: "RUNNING",
        leaseToken: job.leaseToken,
      },
      data: {
        status: job.attempts >= 4 ? "FAILED" : "PENDING",
        nextAttemptAt: retryAt(now, job.attempts),
        leaseToken: null,
        leaseUntil: null,
        failure:
          "Automation transaction failed; inspect connectivity, migration status and operator logs. No partial reminder delivery committed.",
      },
    });
    return false;
  }
}
export async function runAutomationQueue(now = new Date(), reminders = true) {
  await enqueueAutomation(now, { reminders });
  if (!reminders) return { completed: 0, failed: 0 };
  let completed = 0,
    failed = 0;
  for (let i = 0; i < 32; i++) {
    const job = await claimAutomation(now);
    if (!job) break;
    if (await processAutomation(job, now)) completed++;
    else failed++;
  }
  return { completed, failed };
}
export async function runAutomation(now = new Date()) {
  // Provider-backed steps (email, portal, door and Google) run only for the workspace that owns
  // this environment's connections. Other businesses have no connections in Phase 1.
  const connected = await hasEnvironmentIntegrations();
  const skipped = {
    skipped: "No connected provider for this business.",
  } as const;
  const lowVolume = connected ? await runLowVolumeAlerts(now) : skipped;
  const scheduled = await db.workspaceJobSchedule.findFirst({
    where: { kind: "REMINDERS" },
    select: { kind: true },
  });
  const { completed, failed } = await runAutomationQueue(now, !scheduled);
  const payrollReport = await generateScheduledPayrollReport(now);
  if (!connected)
    return {
      completed,
      failed,
      certificateEmails: skipped,
      ownerEmail: skipped,
      payrollReport,
      payrollReportEmail: skipped,
      doorAccess: skipped,
      googleAnalytics: skipped,
      lowVolume,
    };
  const certificateEmails = await runScheduledCertificateChecks(now);
  return {
    completed,
    failed,
    certificateEmails,
    ownerEmail: await runOwnerEmails(new Date(Math.max(now.getTime(), Date.now()))),
    payrollReport,
    payrollReportEmail: await runWeeklyPayrollReportEmails(now),
    doorAccess: await runDoorAccess(now),
    googleAnalytics: await runGoogleAnalytics(now),
    lowVolume,
  };
}
