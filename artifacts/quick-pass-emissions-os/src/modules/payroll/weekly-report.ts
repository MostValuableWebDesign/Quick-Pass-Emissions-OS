import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { db } from "@/lib/db";
import { addDays, businessDate, dueInstant } from "@/lib/time";
import {
  EmailSendError,
  ownerEmailConfig,
  ownerEmailSetupStatus,
  sendOwnerEmail,
} from "@/lib/email/owner-summary";
import { audit, BusinessError, requireRule } from "../phase2";
import { automation } from "../automation/transaction";
import { readAsActor } from "@/lib/read-as-actor";
import { businessFeaturePolicy } from "@/modules/business-features/policy";
import { employeePayOverview, payOverviewInput } from "./overview";
import { isPayrollEligibleRole } from "./eligibility";
import { createWeeklyPayrollPdf } from "./weekly-report-pdf";
import {
  weeklyPayrollReportPayloadSchema,
  currentWeeklyPayrollPayload,
  type WeeklyPayrollReportPayload,
} from "./weekly-report-schema";

export const WEEKLY_PAYROLL_REPORT_TIME = "06:30";
const RETRY_WINDOW_MS = 23 * 60 * 60 * 1000;
const MAX_EMAIL_ATTEMPTS = 4;
const MAX_EMPLOYEE_PAGES = 100;
const SEND_SUBJECT = (start: string, end: string) =>
  `Quick Pass Emissions payroll review ${start} to ${end}`;

export function weeklyPayrollPdfFilename(report: {
  weekStart: string;
  revision: number;
  source: string;
}) {
  const suffix = report.source === "CORRECTED" ? `-corrected-v${report.revision}` : "";
  return `Quick-Pass-Payroll-${report.weekStart}${suffix}.pdf`;
}

export function weekEndingOnSunday(weekEnd: string) {
  const end = Temporal.PlainDate.from(weekEnd);
  requireRule(end.dayOfWeek === 7, "A payroll review week must end on Sunday.");
  const start = end.subtract({ days: 6 }).toString();
  return { start, end: end.toString() };
}

/** Latest fully closed Monday–Sunday period; Sunday closes at 6:30 AM Eastern. */
export function latestCompletedPayrollWeek(now = new Date()) {
  const today = businessDate(now);
  const weekday = Temporal.PlainDate.from(today).dayOfWeek;
  let end = addDays(today, -(weekday % 7));
  if (weekday === 7 && now < dueInstant(today, WEEKLY_PAYROLL_REPORT_TIME)) {
    end = addDays(end, -7);
  }
  return weekEndingOnSunday(end);
}

/** A report generated on Sunday belongs to the week ending on that same Sunday. */
export function payrollReportWeek(now = new Date()) {
  const today = businessDate(now);
  if (Temporal.PlainDate.from(today).dayOfWeek === 7) return weekEndingOnSunday(today);
  return latestCompletedPayrollWeek(now);
}

export function scheduledPayrollWeek(now = new Date()) {
  const today = businessDate(now);
  if (
    Temporal.PlainDate.from(today).dayOfWeek !== 7 ||
    now < dueInstant(today, WEEKLY_PAYROLL_REPORT_TIME)
  )
    return null;
  return weekEndingOnSunday(today);
}

async function fullPayOverview(actorId: string, start: string, end: string) {
  const first = await employeePayOverview(actorId, {
    start,
    end,
    date: end,
    employeesPage: 1,
  });
  const pageCount = first.employeesPaging.totalPages;
  requireRule(
    pageCount <= MAX_EMPLOYEE_PAGES,
    "The active payroll roster is too large to include in one report. Contact support.",
  );
  const pages = [first];
  for (let page = 2; page <= pageCount; page += 5) {
    const chunk = await Promise.all(
      Array.from({ length: Math.min(5, pageCount - page + 1) }, (_, index) =>
        employeePayOverview(actorId, {
          start,
          end,
          date: end,
          employeesPage: page + index,
        }),
      ),
    );
    pages.push(...chunk);
  }
  const employees = pages.flatMap((result) => result.employees);
  const uniqueEmployees = new Map(employees.map((employee) => [employee.id, employee]));
  requireRule(
    uniqueEmployees.size === first.employeesPaging.total,
    "The employee roster changed while the report was being prepared. Refresh and generate it again.",
  );
  return [...uniqueEmployees.values()];
}

async function buildPayload(
  actorId: string,
  period: { start: string; end: string },
  generatedAt: Date,
): Promise<WeeklyPayrollReportPayload> {
  const employees = (await fullPayOverview(actorId, period.start, period.end)).filter((employee) =>
    isPayrollEligibleRole(employee.jobRole),
  );
  const reportEmployees = employees.map((employee) => {
    const days = employee.presence.days.map((day) => ({
      date: day.date,
      status: day.status,
      source: day.source,
      tests: day.tests,
      shopCars: day.shopCars,
      baseCents: day.base,
      commissionCents: day.commission,
      totalCents: day.total,
    }));
    const totals = employee.presence.selected;
    return {
      id: employee.id,
      name: employee.name,
      totals: {
        presentDays: totals.present,
        absentDays: totals.absent,
        unconfirmedDays: 0,
        closedDays: totals.closed,
        testsTotal: days.reduce((sum, day) => sum + (day.tests ?? 0), 0),
        testsRecordedDays: days.filter((day) => day.tests !== null).length,
        baseCents: totals.base,
        commissionCents: totals.commission,
        totalCents: totals.total,
        complete: totals.complete,
      },
      days,
    };
  });
  return weeklyPayrollReportPayloadSchema.parse({
    version: 1,
    attendanceRule: "TEST_ACTIVITY",
    generatedAt: generatedAt.toISOString(),
    period,
    employeeCount: reportEmployees.length,
    recordedGrossCents: reportEmployees.reduce(
      (sum, employee) => sum + (employee.totals.totalCents ?? 0),
      0,
    ),
    incompleteEmployeeCount: reportEmployees.filter((employee) => !employee.totals.complete).length,
    employees: reportEmployees,
  });
}

export async function createSelectedPayrollPdf(actorId: string, input: unknown, now = new Date()) {
  await automation(actorId, ["OWNER"], async () => undefined);
  const range = payOverviewInput.parse(input);
  const period = { start: range.start, end: range.end };
  const payload = await buildPayload(actorId, period, now);
  return { payload, bytes: await createWeeklyPayrollPdf(payload) };
}

async function createPayrollReport(
  actorId: string,
  period: { start: string; end: string },
  source: "MANUAL" | "SCHEDULED",
  now: Date,
) {
  const existing = await automation(actorId, ["OWNER"], (tx) =>
    tx.payrollWeeklyReport.findFirst({
      where: { weekStart: period.start },
      orderBy: [{ revision: "desc" }, { generatedAt: "desc" }],
    }),
  );
  if (existing) return existing;
  const payload = await buildPayload(actorId, period, now);
  try {
    return await automation(actorId, ["OWNER"], async (tx, actor) => {
      const existing = await tx.payrollWeeklyReport.findFirst({
        where: { weekStart: period.start },
        orderBy: [{ revision: "desc" }, { generatedAt: "desc" }],
      });
      if (existing) return existing;
      const report = await tx.payrollWeeklyReport.create({
        data: {
          weekStart: period.start,
          weekEnd: period.end,
          generatedAt: now,
          source,
          generatedBy: actor.id,
          payload: payload as Prisma.InputJsonValue,
        },
      });
      await audit(tx, actor.id, "PAYROLL_WEEKLY_REPORT_GENERATED", report.id, {
        weekStart: report.weekStart,
        weekEnd: report.weekEnd,
        source,
        employeeCount: payload.employeeCount,
        incompleteEmployeeCount: payload.incompleteEmployeeCount,
      });
      return report;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await db.payrollWeeklyReport.findFirst({
        where: { weekStart: period.start },
        orderBy: [{ revision: "desc" }, { generatedAt: "desc" }],
      });
      if (existing) return existing;
    }
    throw error;
  }
}

export async function generateLatestPayrollReport(actorId: string, now = new Date()) {
  return createPayrollReport(actorId, payrollReportWeek(now), "MANUAL", now);
}

export async function createCorrectedWeeklyPayrollReport(
  actorId: string,
  reportId: string,
  now = new Date(),
) {
  const id = z.string().min(1).max(100).parse(reportId);
  const period = payrollReportWeek(now);
  const selected = await automation(actorId, ["OWNER"], (tx) =>
    tx.payrollWeeklyReport.findUnique({ where: { id } }),
  );
  requireRule(selected, "Weekly payroll report not found.");
  requireRule(
    selected.weekStart === period.start && selected.weekEnd === period.end,
    "Only the latest completed weekly report can be corrected.",
  );

  const current = await automation(actorId, ["OWNER"], (tx) =>
    tx.payrollWeeklyReport.findFirst({
      where: { weekStart: period.start },
      orderBy: [{ revision: "desc" }, { generatedAt: "desc" }],
    }),
  );
  requireRule(current, "Weekly payroll report not found.");
  if (current.source === "CORRECTED") return current;

  const payload = await buildPayload(
    actorId,
    { start: current.weekStart, end: current.weekEnd },
    now,
  );
  try {
    return await automation(actorId, ["OWNER"], async (tx, actor) => {
      const latest = await tx.payrollWeeklyReport.findFirst({
        where: { weekStart: period.start },
        orderBy: [{ revision: "desc" }, { generatedAt: "desc" }],
      });
      requireRule(latest, "Weekly payroll report not found.");
      if (latest.source === "CORRECTED") return latest;

      const correction = await tx.payrollWeeklyReport.create({
        data: {
          weekStart: latest.weekStart,
          weekEnd: latest.weekEnd,
          revision: latest.revision + 1,
          generatedAt: now,
          source: "CORRECTED",
          generatedBy: actor.id,
          correctedFromId: latest.id,
          payload: payload as Prisma.InputJsonValue,
        },
      });
      await audit(tx, actor.id, "PAYROLL_WEEKLY_REPORT_CORRECTED", latest.id, {
        correctedReportId: correction.id,
        weekStart: correction.weekStart,
        weekEnd: correction.weekEnd,
        revision: correction.revision,
        employeeCount: payload.employeeCount,
        incompleteEmployeeCount: payload.incompleteEmployeeCount,
        emailQueued: false,
      });
      return correction;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existingCorrection = await db.payrollWeeklyReport.findFirst({
        where: { weekStart: period.start, source: "CORRECTED" },
        orderBy: [{ revision: "desc" }, { generatedAt: "desc" }],
      });
      if (existingCorrection) return existingCorrection;
    }
    throw error;
  }
}

async function queueScheduledPayrollReportEmails(
  actorId: string,
  report: { id: string; weekStart: string; weekEnd: string; source: string },
  now: Date,
) {
  if (report.source === "CORRECTED") return 0;
  const config = ownerEmailConfig();
  if (!config) return 0;
  const copy = deliveryCopy(report.weekStart, report.weekEnd);
  return automation(actorId, ["OWNER"], async (tx, actor) => {
    const owners = await tx.user.findMany({
      where: {
        active: true,
        role: "OWNER",
        accounts: {
          some: { providerId: "credential", password: { not: null } },
        },
      },
      select: { id: true, email: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const eligibleOwners = owners.filter(
      (owner) => z.email().safeParse(owner.email).success,
    );
    const queued = await tx.payrollWeeklyReportDelivery.createMany({
      data: eligibleOwners.map((owner) => ({
        reportId: report.id,
        userId: owner.id,
        status: "PENDING",
        nextAttemptAt: now,
        toEmail: owner.email,
        fromEmail: config.from,
        ...copy,
      })),
      skipDuplicates: true,
    });
    if (queued.count)
      await audit(
        tx,
        actor.id,
        "PAYROLL_WEEKLY_REPORT_EMAIL_SCHEDULED",
        report.id,
        {
          weekStart: report.weekStart,
          weekEnd: report.weekEnd,
          recipientCount: queued.count,
        },
      );
    return queued.count;
  });
}

export async function generateScheduledPayrollReport(now = new Date(), occurrence?: Date) {
  const period = occurrence ? payrollReportWeek(occurrence) : scheduledPayrollWeek(now);
  if (!period) return { generated: false, reason: "not-due" as const };
  if (
    !occurrence &&
    (await db.workspaceJobSchedule.findFirst({
      where: { kind: "PAYROLL" },
      select: { kind: true },
    }))
  )
    return { generated: false, reason: "configured-dispatcher" as const };
  const policy = await businessFeaturePolicy(db, now);
  if (!policy.status.payrollTracking.ready)
    return { generated: false, reason: "payroll-not-ready" as const };
  const owner = await db.user.findFirst({
    where: { active: true, role: "OWNER" },
    select: { id: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (!owner) return { generated: false, reason: "no-active-owner" as const };
  const report = await createPayrollReport(owner.id, period, "SCHEDULED", now);
  const emailCount = await queueScheduledPayrollReportEmails(
    owner.id,
    report,
    now,
  );
  return {
    generated: true,
    reportId: report.id,
    weekStart: report.weekStart,
    emailCount,
  };
}

export async function weeklyPayrollReportForBanner(actorId: string, now = new Date()) {
  const period = payrollReportWeek(now);
  return readAsActor(actorId, ["OWNER"], async (tx) => {
    const policy = await businessFeaturePolicy(tx, now);
    if (!policy.status.payrollTracking.ready)
      return { id: null, weekStart: period.start, weekEnd: period.end };
    const report = await tx.payrollWeeklyReport.findFirst({
      where: { weekStart: period.start, generatedAt: { lte: now } },
      orderBy: [{ revision: "desc" }, { generatedAt: "desc" }],
      select: { id: true, weekStart: true, weekEnd: true },
    });
    return {
      id: report?.id ?? null,
      weekStart: period.start,
      weekEnd: period.end,
    };
  });
}

export async function weeklyPayrollReports(actorId: string) {
  return automation(actorId, ["OWNER"], async (tx, actor) => {
    const [reports, emailReady] = await Promise.all([
      tx.payrollWeeklyReport.findMany({
        orderBy: [{ weekStart: "desc" }, { revision: "desc" }, { generatedAt: "desc" }],
        take: 20,
        include: {
          deliveries: {
            where: { userId: actor.id },
            select: {
              id: true,
              status: true,
              attempts: true,
              acceptedAt: true,
              failure: true,
              toEmail: true,
            },
          },
        },
      }),
      Promise.resolve(ownerEmailSetupStatus()),
    ]);
    return {
      reports: reports.map((report) => ({
        id: report.id,
        weekStart: report.weekStart,
        weekEnd: report.weekEnd,
        revision: report.revision,
        correctedFromId: report.correctedFromId,
        generatedAt: report.generatedAt,
        source: report.source,
        payload: currentWeeklyPayrollPayload(report.payload),
        delivery: report.deliveries[0] ?? null,
      })),
      emailReady,
    };
  });
}

export async function getWeeklyPayrollReport(actorId: string, reportId: string) {
  return automation(actorId, ["OWNER"], async (tx, actor) => {
    const report = await tx.payrollWeeklyReport.findUnique({
      where: { id: reportId },
      include: { deliveries: { where: { userId: actor.id }, take: 1 } },
    });
    requireRule(report, "Weekly payroll report not found.");
    const payload = currentWeeklyPayrollPayload(report.payload);
    return {
      ...report,
      payload,
      delivery: report.deliveries[0] ?? null,
    };
  });
}

function deliveryCopy(start: string, end: string) {
  return {
    subject: SEND_SUBJECT(start, end),
    text: `Attached is the weekly payroll review for ${start} to ${end}. It is a review estimate only and does not approve payroll or confirm payment.`,
    html: `<p>Attached is the weekly payroll review for ${start} to ${end}.</p><p>This is a review estimate only. It does not approve payroll or confirm payment.</p>`,
  };
}

export async function requestWeeklyPayrollReportEmail(
  actorId: string,
  reportId: string,
  now = new Date(),
) {
  const delivery = await automation(actorId, ["OWNER"], async (tx, actor) => {
    const policy = await businessFeaturePolicy(tx, now);
    requireRule(
      policy.status.payrollTracking.ready,
      "Payroll email is unavailable until this business has eligible payees and a saved payday.",
    );
    const config = ownerEmailConfig();
    requireRule(
      config,
      "Email setup is incomplete. Download the PDF or configure owner email first.",
    );
    const owner = await tx.user.findUnique({
      where: { id: actor.id },
      select: { email: true },
    });
    requireRule(
      owner && z.email().safeParse(owner.email).success,
      "Your owner account needs a valid email address.",
    );
    const report = await tx.payrollWeeklyReport.findUnique({ where: { id: reportId } });
    requireRule(report, "Weekly payroll report not found.");
    const existing = await tx.payrollWeeklyReportDelivery.findUnique({
      where: { reportId_userId: { reportId, userId: actor.id } },
    });
    if (existing?.status === "ACCEPTED") return existing;
    requireRule(
      !existing?.attempts ||
        weeklyPayrollReportPayloadSchema.parse(report.payload).attendanceRule === "TEST_ACTIVITY",
      "This report was recalculated. Download the updated PDF; the previous email attempt cannot safely be retried.",
    );
    if (existing?.status === "RUNNING" && existing.leaseUntil && existing.leaseUntil > now) {
      throw new BusinessError("This PDF is already being sent. Refresh in a moment.");
    }
    requireRule(
      existing?.status !== "REVIEW",
      "The email needs review before another attempt. Check the owner inbox and provider history.",
    );
    requireRule(
      existing?.status !== "CANCELLED",
      "The saved owner email changed. Download the PDF and send it from your current account.",
    );
    requireRule(
      !existing || existing.attempts < MAX_EMAIL_ATTEMPTS,
      "No more automatic email retries are available. Check your inbox and provider history.",
    );
    requireRule(
      !existing?.toEmail || existing.toEmail === owner.email,
      "Your owner account email changed. Download the PDF and send it from your current account.",
    );
    requireRule(
      !existing?.firstAttemptAt ||
        now.getTime() - existing.firstAttemptAt.getTime() < RETRY_WINDOW_MS,
      "The email retry window expired. Check the owner inbox and provider history before trying again.",
    );
    const copy = deliveryCopy(report.weekStart, report.weekEnd);
    const saved = existing
      ? await tx.payrollWeeklyReportDelivery.update({
          where: { id: existing.id },
          data: {
            status: "PENDING",
            nextAttemptAt: now,
            leaseToken: null,
            leaseUntil: null,
            failure: null,
          },
        })
      : await tx.payrollWeeklyReportDelivery.create({
          data: {
            reportId,
            userId: actor.id,
            status: "PENDING",
            nextAttemptAt: now,
            toEmail: owner.email,
            fromEmail: config.from,
            ...copy,
          },
        });
    await audit(tx, actor.id, "PAYROLL_WEEKLY_REPORT_EMAIL_REQUESTED", saved.id, {
      weekStart: report.weekStart,
      weekEnd: report.weekEnd,
    });
    return saved;
  });
  if (delivery.status === "ACCEPTED") return "already-sent" as const;
  const claimed = await claimWeeklyPayrollDelivery(delivery.id, now);
  if (!claimed) return "queued" as const;
  return processWeeklyPayrollDelivery(claimed, now);
}

async function claimWeeklyPayrollDelivery(deliveryId?: string, now = new Date()) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183506)`;
    await tx.payrollWeeklyReportDelivery.updateMany({
      where: {
        status: { in: ["PENDING", "RUNNING", "FAILED"] },
        firstAttemptAt: { lte: new Date(now.getTime() - RETRY_WINDOW_MS) },
      },
      data: {
        status: "REVIEW",
        leaseToken: null,
        leaseUntil: null,
        failure: "Retry window expired; check provider history before resending.",
      },
    });
    await tx.payrollWeeklyReportDelivery.updateMany({
      where: { status: "RUNNING", leaseUntil: { lte: now }, attempts: { gte: MAX_EMAIL_ATTEMPTS } },
      data: {
        status: "FAILED",
        leaseToken: null,
        leaseUntil: null,
        failure: "The last send attempt was interrupted; check provider history before retrying.",
      },
    });
    const delivery = await tx.payrollWeeklyReportDelivery.findFirst({
      where: {
        ...(deliveryId ? { id: deliveryId } : {}),
        attempts: { lt: MAX_EMAIL_ATTEMPTS },
        OR: [
          { status: "PENDING", nextAttemptAt: { lte: now } },
          { status: "RUNNING", leaseUntil: { lte: now } },
        ],
      },
      orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }],
    });
    if (!delivery) return null;
    return tx.payrollWeeklyReportDelivery.update({
      where: { id: delivery.id },
      data: {
        status: "RUNNING",
        attempts: { increment: 1 },
        firstAttemptAt: delivery.firstAttemptAt ?? now,
        leaseToken: randomUUID(),
        leaseUntil: new Date(now.getTime() + 120000),
      },
    });
  });
}

async function processWeeklyPayrollDelivery(
  delivery: NonNullable<Awaited<ReturnType<typeof claimWeeklyPayrollDelivery>>>,
  now = new Date(),
) {
  try {
    return await db.$transaction(
      async (tx) => {
        const startedAt = Date.now();
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183502)`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183506)`;
        const current = await tx.payrollWeeklyReportDelivery.findUnique({
          where: { id: delivery.id },
        });
        if (current?.status !== "RUNNING" || current.leaseToken !== delivery.leaseToken)
          return "stale" as const;
        const owner = await tx.user.findUnique({ where: { id: current.userId } });
        if (
          !owner?.active ||
          owner.role !== "OWNER" ||
          owner.email !== current.toEmail ||
          !z.email().safeParse(owner.email).success
        ) {
          await tx.payrollWeeklyReportDelivery.update({
            where: { id: current.id },
            data: {
              status: "CANCELLED",
              leaseToken: null,
              leaseUntil: null,
              failure: "Owner permission or account email changed.",
            },
          });
          return "cancelled" as const;
        }
        if (
          !current.firstAttemptAt ||
          now.getTime() - current.firstAttemptAt.getTime() >= RETRY_WINDOW_MS
        ) {
          await tx.payrollWeeklyReportDelivery.update({
            where: { id: current.id },
            data: {
              status: "REVIEW",
              leaseToken: null,
              leaseUntil: null,
              failure: "Retry window expired; check provider history before resending.",
            },
          });
          return "review" as const;
        }
        const report = await tx.payrollWeeklyReport.findUnique({
          where: { id: current.reportId },
        });
        requireRule(report, "Weekly payroll report not found.");
        if (
          weeklyPayrollReportPayloadSchema.parse(report.payload).attendanceRule !==
            "TEST_ACTIVITY" &&
          current.attempts > 1
        ) {
          await tx.payrollWeeklyReportDelivery.update({
            where: { id: current.id },
            data: {
              status: "REVIEW",
              leaseToken: null,
              leaseUntil: null,
              failure:
                "Report recalculated; download the updated PDF instead of retrying the prior email.",
            },
          });
          return "review" as const;
        }
        const config = ownerEmailConfig();
        requireRule(config, "Email setup is incomplete.");
        const remainingMs = 17000 - (Date.now() - startedAt);
        requireRule(remainingMs > 0, "Email worker is busy. Retry shortly.");
        const pdf = await createWeeklyPayrollPdf(currentWeeklyPayrollPayload(report.payload), {
          revision: report.revision,
          correctedCopy: report.source === "CORRECTED",
        });
        const providerId = await sendOwnerEmail(
          config.key,
          {
            ...current,
            idempotencyKey: `payroll-weekly-report/${current.id}`,
            attachments: [
              {
                filename: weeklyPayrollPdfFilename(report),
                content: Buffer.from(pdf).toString("base64"),
              },
            ],
          },
          remainingMs,
        );
        await tx.payrollWeeklyReportDelivery.update({
          where: { id: current.id },
          data: {
            status: "ACCEPTED",
            providerId,
            acceptedAt: now,
            leaseToken: null,
            leaseUntil: null,
            failure: null,
          },
        });
        await audit(tx, owner.id, "PAYROLL_WEEKLY_REPORT_EMAIL_ACCEPTED", current.id, {
          weekStart: report.weekStart,
          weekEnd: report.weekEnd,
          providerId,
        });
        return "accepted" as const;
      },
      { timeout: 20000, maxWait: 10000 },
    );
  } catch (error) {
    await db.payrollWeeklyReportDelivery.updateMany({
      where: { id: delivery.id, status: "RUNNING", leaseToken: delivery.leaseToken },
      data: {
        status:
          (error instanceof EmailSendError && !error.retryable) ||
          error instanceof BusinessError ||
          delivery.attempts >= MAX_EMAIL_ATTEMPTS
            ? "FAILED"
            : "PENDING",
        nextAttemptAt: new Date(now.getTime() + Math.min(60, 2 ** delivery.attempts) * 60000),
        leaseToken: null,
        leaseUntil: null,
        failure:
          error instanceof EmailSendError
            ? error.message
            : error instanceof BusinessError
              ? error.message
              : "Email service unavailable; a retry will use the same delivery key.",
      },
    });
    return "failed" as const;
  }
}

export async function runWeeklyPayrollReportEmails(now = new Date()) {
  const policy = await businessFeaturePolicy(db, now);
  if (!policy.status.payrollTracking.ready) return { configured: false, accepted: 0, failed: 0 };
  if (!ownerEmailConfig()) return { configured: false, accepted: 0, failed: 0 };
  let accepted = 0;
  let failed = 0;
  for (let index = 0; index < 4; index += 1) {
    const delivery = await claimWeeklyPayrollDelivery(undefined, now);
    if (!delivery) break;
    const result = await processWeeklyPayrollDelivery(delivery, now);
    if (result === "accepted") accepted += 1;
    if (result === "failed") failed += 1;
  }
  return { configured: true, accepted, failed };
}
