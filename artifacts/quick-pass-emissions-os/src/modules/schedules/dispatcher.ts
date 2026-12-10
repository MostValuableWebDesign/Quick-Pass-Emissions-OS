import { systemDb } from "@/lib/system-db";
import { db } from "@/lib/db";
import { runInBusiness } from "@/lib/tenancy/scope";
import { businessDate } from "@/lib/time";
import { ownerEmailConfig } from "@/lib/email/owner-summary";
import { QUICK_PASS_BUSINESS_ID } from "../setup/branding";
import { runWeeklyBriefJob } from "../georgia-brief/service";
import { runAutomationQueue } from "../automation/jobs";
import { hourlyPickup, hourlyRunnerKind, hourSlot } from "../automation/hourly-timing";
import { runPersonalSummaries } from "../personal/service";
import { runOwnerEmails } from "../automation/owner-email";
import {
  runCertificateAlertEmails,
  runScheduledCertificateChecks,
} from "../automation/certificate-emails";
import { purgeGoogleCache } from "../analytics/connection";
import { runGoogleAnalytics } from "../analytics/sync";
import { runDoorAccess } from "../security/service";
import { approveDueDraftInvoices } from "../finance/jobs";
import { runWeeklyPayrollReportEmails } from "../payroll/weekly-report";
import { businessFeaturePolicy } from "../business-features/policy";
import { dispatchWorkspaceJob } from "./dispatch-workspace";
import { nextLocalRun } from "./calendar";
import { defaultTiming, nextInvoiceDue, type ScheduledKind } from "./workspace";

const workspaceKinds = ["OPERATIONS", "REMINDERS", "PAYROLL", "INVOICES", "STAFFING"] as const;
type RunOnly = ScheduledKind | "CERTIFICATES" | "OWNER_EMAIL";
const defaultDue = (kind: ScheduledKind, now: Date) =>
  kind === "REMINDERS"
    ? hourSlot(now)
    : kind === "OPERATIONS"
      ? now
      : nextLocalRun(
          new Date(now.getTime() - 24 * 3_600_000),
          defaultTiming[kind].time,
          defaultTiming[kind].weekdays,
          true,
        );

async function seedDefaults(kinds: readonly ScheduledKind[], now: Date) {
  for (const kind of kinds) {
    if (kind === "BRIEF_DELIVERY") continue; // Default delivery follows shared publication.
    const missing = await systemDb.business.findMany({
      where: {
        tWorkspaceJobSchedule: { none: { kind } },
        ...(kind === "STAFFING"
          ? { id: QUICK_PASS_BUSINESS_ID, environmentIntegrations: true }
          : {}),
      },
      select: { id: true },
      take: 100,
    });
    for (const { id } of missing) {
      await runInBusiness(id, async () => {
        const nextDueAt =
          kind === "INVOICES"
            ? await nextInvoiceDue(db, defaultTiming.INVOICES.time, 1, now)
            : defaultDue(kind, now);
        const native =
          kind === "INVOICES"
            ? await db.monthlyInvoiceSchedule.findUnique({
                where: { id: "monthly" },
                select: { enabled: true },
              })
            : null;
        await db.workspaceJobSchedule.createMany({
          data: {
            businessId: id,
            kind,
            ...defaultTiming[kind],
            enabled: native?.enabled ?? true,
            nextDueAt: native?.enabled === false ? null : nextDueAt,
          },
          skipDuplicates: true,
        });
      });
    }
  }
}

type Work =
  | "automation"
  | "personal"
  | "owner-email"
  | "certificates"
  | "certificate-email"
  | "payroll-email"
  | "google"
  | "google-cleanup"
  | "door"
  | "invoice-approval";
type WorkItem = { businessId: string | null; stationId?: string | null };
const business = { businessId: true } as const;

function nativeWork(now: Date, only?: RunOnly): [Work, Promise<WorkItem[]>][] {
  const due = { OR: [{ nextDueAt: { lte: now } }, { nextDueAt: null }] };
  const pending = {
    OR: [
      { status: "PENDING", nextAttemptAt: { lte: now } },
      { status: "RUNNING", leaseUntil: { lte: now } },
    ],
  };
  const work: [Work, Promise<WorkItem[]>][] = [];
  if (!only)
    work.push(
      [
        "automation",
        systemDb.summarySchedule.findMany({
          where: { active: true, ...due },
          select: business,
          distinct: ["businessId"],
        }),
      ],
      [
        "automation",
        systemDb.automationJob.findMany({
          where: { kind: "SUMMARY", ...pending },
          select: business,
          distinct: ["businessId"],
        }),
      ],
      [
        "personal",
        systemDb.personalSummarySchedule.findMany({
          where: {
            enabled: true,
            ...due,
            user: { active: true, role: { in: ["OWNER", "ADMIN"] } },
          },
          select: business,
          distinct: ["businessId"],
        }),
      ],
      [
        "google",
        systemDb.googleBusinessSync.findMany({
          where: {
            OR: [
              { status: { in: ["QUEUED", "RETRY"] }, nextAttemptAt: { lte: now } },
              { status: "RUNNING", leaseUntil: { lte: now } },
            ],
          },
          select: business,
          distinct: ["businessId"],
        }),
      ],
      [
        "door",
        systemDb.doorLock.findMany({
          where: { nextCheckAt: { lte: now } },
          select: business,
          distinct: ["businessId"],
        }),
      ],
      [
        "payroll-email",
        systemDb.payrollWeeklyReportDelivery.findMany({
          where: pending,
          select: business,
          distinct: ["businessId"],
        }),
      ],
      [
        "invoice-approval",
        systemDb.dealerInvoice.findMany({
          where: {
            state: "DRAFT",
            autoApproveOnIssueDate: true,
            approvedAt: null,
            archivedAt: null,
            voidDate: null,
            issueDate: { lte: businessDate(now) },
          },
          select: business,
          distinct: ["businessId"],
        }),
      ],
    );
  if (!only)
    work.push(
      [
        "google-cleanup",
        systemDb.googleBusinessCache.findMany({
          where: { expiresAt: { lte: now } },
          select: business,
          distinct: ["businessId"],
        }),
      ],
      [
        "google-cleanup",
        systemDb.googleBusinessOAuth.findMany({
          where: { expiresAt: { lte: now } },
          select: business,
          distinct: ["businessId"],
        }),
      ],
      [
        "google-cleanup",
        systemDb.googleBusinessConnection.findMany({
          where: { discoveryExpiresAt: { lte: now } },
          select: business,
          distinct: ["businessId"],
        }),
      ],
    );
  if ((!only || only === "OWNER_EMAIL") && ownerEmailConfig())
    work.push(
      [
        "owner-email",
        systemDb.ownerEmailSetting.findMany({
          where: { businessId: QUICK_PASS_BUSINESS_ID, active: true, ...due },
          select: business,
        }),
      ],
      [
        "owner-email",
        systemDb.ownerSummaryEmail.findMany({
          where: {
            ...pending,
            businessId: QUICK_PASS_BUSINESS_ID,
            business: { tOwnerEmailSetting: { active: true } },
          },
          select: business,
          distinct: ["businessId"],
        }),
      ],
    );
  if (!only || only === "CERTIFICATES")
    work.push(
      [
        "certificates",
        systemDb.certificateAlertSchedule.findMany({
          where: { enabled: true, ...due },
          select: { ...business, stationId: true },
        }),
      ],
      [
        "certificate-email",
        systemDb.certificateAlertEmail.findMany({
          where: pending,
          select: business,
          distinct: ["businessId"],
        }),
      ],
    );
  return work;
}

async function runNative(kind: Work, item: WorkItem & { businessId: string }, now: Date) {
  const certificate = kind === "certificates" || kind === "certificate-email";
  const station = certificate
    ? await systemDb.station.findFirst({
        where: {
          businessId: item.businessId,
          active: true,
          certificatePortal: true,
          ...(item.stationId ? { id: item.stationId } : {}),
        },
        select: { id: true },
      })
    : null;
  if (certificate && !station) {
    if (kind === "certificates")
      await runInBusiness(item.businessId, () =>
        db.certificateAlertSchedule.updateMany({
          where: { enabled: true, OR: [{ nextDueAt: null }, { nextDueAt: { lte: now } }] },
          data: {
            nextDueAt: new Date(now.getTime() + 3_600_000),
            lastError: "No active certificate station.",
          },
        }),
      );
    return;
  }
  return runInBusiness(
    item.businessId,
    async () => {
      switch (kind) {
        case "automation":
          return runAutomationQueue(now, false);
        case "personal":
          return runPersonalSummaries(now);
        case "owner-email":
          return runOwnerEmails(now);
        case "certificates":
          return runScheduledCertificateChecks(now);
        case "certificate-email":
          return runCertificateAlertEmails(now);
        case "payroll-email":
          return runWeeklyPayrollReportEmails(now);
        case "google-cleanup":
          return purgeGoogleCache(now);
        case "google":
          return runGoogleAnalytics(now);
        case "door":
          return runDoorAccess(now);
        case "invoice-approval": {
          const policy = await businessFeaturePolicy(db, now);
          if (policy.features.dealershipBilling) return approveDueDraftInvoices(now);
        }
      }
    },
    station ? { stationId: station.id } : {},
  );
}

async function dispatchHourlyAutomation(now: Date) {
  await seedDefaults(["REMINDERS"], now);
  const slot = hourSlot(now);
  const [reminders, schedules, pending] = await Promise.all([
    systemDb.workspaceJobSchedule.findMany({ where: { kind: "REMINDERS", enabled: true } }),
    systemDb.summarySchedule.findMany({
      where: { active: true },
      distinct: ["businessId"],
      select: business,
    }),
    systemDb.automationJob.findMany({
      where: { kind: "SUMMARY", status: { in: ["PENDING", "RUNNING"] } },
      distinct: ["businessId"],
      select: business,
    }),
  ]);
  const reminderByBusiness = new Map(reminders.map((row) => [row.businessId, row]));
  const hasSummaries = new Set([...schedules, ...pending].map(({ businessId }) => businessId));
  const workspaces = new Set([...reminderByBusiness.keys(), ...hasSummaries]);
  const results: { kind: string; status: string }[] = [];
  for (const businessId of workspaces) {
    if (!businessId) continue;
    const started = Date.now();
    const reminder = reminderByBusiness.get(businessId);
    let failed = false;
    let alreadyRunning = false;
    try {
      if (reminder?.nextDueAt && hourlyPickup(reminder.nextDueAt) <= slot) {
        const outcome = await dispatchWorkspaceJob(reminder, now);
        failed = outcome?.status === "FAILED";
        if (!outcome)
          alreadyRunning = Boolean(
            await systemDb.workspaceJobSchedule.findFirst({
              where: { businessId, kind: "REMINDERS", enabled: true, leaseUntil: { gt: now } },
              select: { kind: true },
            }),
          );
      }
      if (hasSummaries.has(businessId)) {
        const outcome = await runInBusiness(businessId, () => runAutomationQueue(now, false));
        failed ||= outcome.failed > 0;
        alreadyRunning ||= Boolean(
          await systemDb.automationJob.findFirst({
            where: { businessId, kind: "SUMMARY", status: "RUNNING", leaseUntil: { gt: now } },
            select: { id: true },
          }),
        );
      }
    } catch {
      failed = true;
    }
    if (alreadyRunning && !failed) {
      results.push({ kind: hourlyRunnerKind, status: "SKIPPED" });
      continue;
    }
    const status = failed ? "FAILED" : "SUCCESS";
    const detail = failed
      ? "An hourly job failed. Review job history."
      : "Hourly reminder and summary check completed.";
    const completedAt = new Date(now.getTime() + Date.now() - started);
    await runInBusiness(businessId, () =>
      db.$transaction(async (tx) => {
        await tx.workspaceJobRun.createMany({
          data: {
            businessId,
            kind: hourlyRunnerKind,
            dueAt: slot,
            startedAt: now,
            completedAt,
            detail,
            status,
          },
          skipDuplicates: true,
        });
        if (!failed) {
          await tx.workspaceJobRun.updateMany({
            where: { kind: hourlyRunnerKind, dueAt: slot, status: "FAILED" },
            data: { completedAt, detail, status },
          });
        }
      }),
    );
    results.push({ kind: hourlyRunnerKind, status });
  }
  return { businesses: results.length, results, weeklyBrief: { status: "not-due" as const } };
}

export async function dispatchDueJobs(now = new Date(), only?: RunOnly | typeof hourlyRunnerKind) {
  if (only === hourlyRunnerKind) return dispatchHourlyAutomation(now);

  // Shared issues are collected once. Delivery jobs read the same published issue.
  const briefRun = !only
    ? runWeeklyBriefJob(now).catch(() => ({ status: "failed" as const }))
    : Promise.resolve({ status: "not-due" as const });
  const kinds = only
    ? only === "OWNER_EMAIL" || only === "CERTIFICATES"
      ? []
      : [only]
    : [...workspaceKinds, "BRIEF_DELIVERY" as const];
  await seedDefaults(kinds, now);
  const fixed = await systemDb.workspaceJobSchedule.findMany({
    where: {
      kind: { in: kinds },
      enabled: true,
      nextDueAt: { lte: now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
    },
    orderBy: { nextDueAt: "asc" },
    take: 100,
  });
  const results: { kind: string; status: string }[] = [];
  const touched = new Set<string>();
  const started = Date.now();
  for (const row of fixed) {
    if (row.kind === "BRIEF_DELIVERY") await briefRun;
    const runningAt = new Date(now.getTime() + Date.now() - started);
    const result = await dispatchWorkspaceJob(row, runningAt).catch(() => ({ status: "FAILED" }));
    if (result) {
      touched.add(row.businessId);
      results.push({ kind: row.kind, status: result.status });
    }
  }
  const seen = new Set<string>();
  for (const [kind, items] of nativeWork(now, only)) {
    for (const item of await items) {
      const key = `${kind}:${item.businessId}`;
      if (!item.businessId || seen.has(key)) continue;
      seen.add(key);
      touched.add(item.businessId);
      const startedAt = new Date();
      let status = "SKIPPED";
      let detail = "No eligible work completed.";
      try {
        const result = await runNative(kind, { ...item, businessId: item.businessId }, now);
        const failed =
          result &&
          (("failed" in result && Boolean(result.failed)) ||
            ("refresh" in result &&
              ["failed", "no-active-owner"].includes(String(result.refresh))));
        status = failed ? "FAILED" : result ? "SUCCESS" : "SKIPPED";
        detail = failed
          ? "Review the job’s protected history for the failed step."
          : result
            ? "Due work processed."
            : detail;
      } catch {
        status = "FAILED";
        detail = "The job could not finish.";
      }
      results.push({ kind, status });
      if (!["google-cleanup", "door", "google"].includes(kind)) {
        await runInBusiness(item.businessId, async () => {
          const dueAt = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
          const historyKind = kind.toUpperCase().replaceAll("-", "_");
          const data = { startedAt, completedAt: new Date(), status, detail };
          await db.workspaceJobRun.createMany({
            data: { businessId: item.businessId!, kind: historyKind, dueAt, ...data },
            skipDuplicates: true,
          });
        });
      }
    }
  }
  return { businesses: touched.size, results, weeklyBrief: await briefRun };
}
