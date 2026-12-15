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
import { addDays, businessDate, dueInstant } from "@/lib/time";
import { automationLocks } from "./transaction";
import { overview } from "./overview";
import { operationalDatasets, operationalReport } from "./reports";
import { reconcileReminders } from "./reminders";
import { periodFor, retryAt, scheduleOccurs } from "./rules";
import { hourSlot, hourlyPickup, nextSummaryOccurrence, summaryOccurrence } from "./hourly-timing";
import { audit } from "../phase2";
import { hourlyAllowed, readHourlyControl } from "./hourly-control";

export async function enqueueAutomation(now = new Date(), options: { reminders?: boolean } = {}) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183506)`;
    const control = await readHourlyControl(tx);
    if (!hourlyAllowed(control, now)) return;
    const settings = await tx.businessSetting.findUnique({ where: { id: "business" } });
    const closed = new Set((await tx.closure.findMany()).map((c) => c.date));
    const schedules = await tx.summarySchedule.findMany({
      where: { active: true, OR: [{ nextDueAt: null }, { nextDueAt: { lte: now } }] },
      orderBy: { id: "asc" },
    });
    for (const s of schedules) {
      const today = businessDate(now, s.timeZone);
      let day = s.nextDate,
        examined = 0;
      // Persist unprocessed dates; never silently discard older missed runs.
      while (day <= today && examined++ < 31) {
        const { target, pickup } = summaryOccurrence(day, s);
        if (pickup > now) break;
        if (
          (!control?.nextDueAt || pickup >= control.nextDueAt) &&
          scheduleOccurs(s, day, now, settings?.configured ? settings.operatingDays : [], closed)
        ) {
          await tx.automationJob.upsert({
            where: {
              businessId_key: {
                businessId: await currentBusinessId(),
                key: `summary:${s.id}:${day}`,
              },
            },
            create: {
              key: `summary:${s.id}:${day}`,
              kind: "SUMMARY",
              scheduleId: s.id,
              occurrenceDate: day,
              dueAt: target,
              nextAttemptAt: pickup,
            },
            update: {},
          });
        }
        day = addDays(day, 1);
      }
      const nextDueAt = nextSummaryOccurrence(day, s)?.pickup;
      await tx.summarySchedule.update({ where: { id: s.id }, data: { nextDate: day, nextDueAt } });
    }
    if (options.reminders !== false) {
      const slot = hourSlot(now);
      const key = `reminders:hourly:${slot.toISOString()}`;
      await tx.automationJob.upsert({
        where: { businessId_key: { businessId: await currentBusinessId(), key } },
        create: { key, kind: "REMINDERS", dueAt: slot, nextAttemptAt: slot },
        update: {},
      });
    }
    // Exhausted interrupted claims are observable terminal failures.
    await tx.automationJob.updateMany({
      where: { status: "RUNNING", leaseUntil: { lte: now }, attempts: { gte: 4 } },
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
export async function claimAutomation(now = new Date(), summariesOnly = false) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183506)`;
    const control = await readHourlyControl(tx);
    if (!hourlyAllowed(control, now)) return null;
    const job = await tx.automationJob.findFirst({
      where: {
        attempts: { lt: 4 },
        ...(control?.nextDueAt ? { dueAt: { gte: control.nextDueAt } } : {}),
        AND: [
          summariesOnly
            ? { kind: "SUMMARY", dueAt: { lte: hourSlot(now) } }
            : { OR: [{ kind: "REMINDERS" }, { kind: "SUMMARY", dueAt: { lte: hourSlot(now) } }] },
        ],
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
        const current = await tx.automationJob.findUnique({ where: { id: job.id } });
        if (current?.status !== "RUNNING" || current.leaseToken !== job.leaseToken) return;
        const control = await readHourlyControl(tx);
        if (
          !hourlyAllowed(control, now) ||
          (control?.nextDueAt && current.dueAt < control.nextDueAt)
        )
          return;
        if (job.kind === "SUMMARY") {
          const schedule = await tx.summarySchedule.findUnique({ where: { id: job.scheduleId! } });
          if (!schedule?.active) {
            await tx.automationJob.update({
              where: { id: job.id },
              data: { status: "SUPERSEDED", leaseToken: null, leaseUntil: null },
            });
            return;
          }
          const period = periodFor(job.occurrenceDate!, schedule.frequency);
          const exceptions = await overview(tx, now);
          const reports = [];
          for (const dataset of operationalDatasets)
            reports.push(await operationalReport(tx, dataset, period.start, period.end, now));
          const payload = JSON.parse(
            JSON.stringify({
              label:
                "Historical snapshot — captured at generation; not current live figures or frozen books",
              timezone: schedule.timeZone,
              scheduledOccurrence: job.dueAt.toISOString(),
              hourlyPickup: hourlyPickup(job.dueAt).toISOString(),
              reportingBoundaries: {
                start: dueInstant(period.start, "00:00").toISOString(),
                endExclusive: dueInstant(addDays(period.end, 1), "00:00").toISOString(),
              },
              schedule: {
                frequency: schedule.frequency,
                time: schedule.time,
                weekday: schedule.weekday,
                weekdays: schedule.weekdays,
                revision: schedule.revision,
                openDaysOnly: schedule.openDaysOnly,
              },
              ...exceptions,
              reports,
            }),
          ) as Prisma.InputJsonValue;
          const summary = await tx.savedSummary.create({
            data: {
              jobId: job.id,
              scheduleId: schedule.id,
              generatedAt: now,
              periodStart: period.start,
              periodEnd: period.end,
              payload,
            },
          });
          const owners = await tx.user.findMany({
            where: {
              active: true,
              role: "OWNER",
              ...(schedule.recipients.length ? { id: { in: schedule.recipients } } : {}),
            },
            select: { id: true },
          });
          for (const owner of owners)
            await tx.automationDelivery.create({
              data: {
                key: `summary:${job.id}:${owner.id}`,
                userId: owner.id,
                summaryId: summary.id,
              },
            });
          await audit(tx, schedule.createdBy, "SUMMARY_GENERATED", summary.id, {
            jobId: job.id,
            period,
            ...{ recipients: owners.length },
          });
        } else {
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
        }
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
      where: { id: job.id, status: "RUNNING", leaseToken: job.leaseToken },
      data: {
        status: job.attempts >= 4 ? "FAILED" : "PENDING",
        nextAttemptAt: retryAt(now, job.attempts),
        leaseToken: null,
        leaseUntil: null,
        failure:
          "Automation transaction failed; inspect connectivity, migration status and operator logs. No partial summary/delivery committed.",
      },
    });
    return false;
  }
}
export async function runAutomationQueue(now = new Date(), reminders = true) {
  await enqueueAutomation(now, { reminders });
  let completed = 0,
    failed = 0;
  for (let i = 0; i < 32; i++) {
    const job = await claimAutomation(now, !reminders);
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
  const skipped = { skipped: "No connected provider for this business." } as const;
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
