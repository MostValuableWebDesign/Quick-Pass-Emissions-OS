import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { allDays, nextLocalRun, weekday } from "../schedules/calendar";
import { timeString } from "@/lib/validation";
import { addDays, businessDate, dueInstant } from "@/lib/time";
import {
  EmailSendError,
  ownerEmailConfig,
  ownerEmailSetupStatus,
  sendOwnerEmail,
} from "@/lib/email/owner-summary";
import { audit, requireRule } from "../phase2";
import { dashboardSnapshot } from "../dashboard/service";
import { automation, automationLocks } from "./transaction";
import { renderOwnerEmail } from "./owner-email-render";
import { currentScope } from "@/lib/tenancy/scope";
import {
  businessFeaturePolicy,
  requireEnabledBusinessFeature,
} from "@/modules/business-features/policy";
import { QUICK_PASS_BUSINESS_ID } from "@/modules/setup/branding";

const input = z.object({
  revision: z.coerce.number().int().min(0).max(1000000),
  active: z.boolean(),
  time: timeString.optional(),
  weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
  recipients: z.array(z.string().min(1).max(200)).max(30),
});
// Fixed owner-requested end-of-day schedule. Eastern DST follows the business calendar.
export const OWNER_EMAIL_TIME = "18:30";
const retryWindow = 23 * 60 * 60 * 1000; // Inside Resend's 24h idempotency retention.

export async function saveOwnerEmail(actorId: string, raw: unknown, now = new Date()) {
  const v = input.parse(raw);
  return automation(actorId, ["OWNER"], async (tx) => {
    if (v.active) {
      await requireEnabledBusinessFeature(tx, "dailyOwnerEmail");
      const scope = await currentScope();
      requireRule(
        scope.businessId === QUICK_PASS_BUSINESS_ID && scope.environmentIntegrations,
        "A business-specific email connection is required before enabling delivery.",
      );
    }
    const current = await tx.ownerEmailSetting.findUnique({ where: { id: "daily" } });
    requireRule(
      (current?.revision ?? 0) === v.revision,
      "Settings changed. Refresh before saving.",
    );
    const recipients = [...new Set(v.recipients)];
    const owners = await tx.user.findMany({
      where: { id: { in: recipients }, active: true, role: "OWNER" },
    });
    requireRule(
      owners.length === recipients.length &&
        owners.every((o) => z.email().safeParse(o.email).success),
      "Select active owner accounts with valid email addresses.",
    );
    requireRule(!v.active || recipients.length > 0, "Select at least one owner recipient.");
    requireRule(
      !v.active || ownerEmailConfig(),
      "Email setup is incomplete. Configure the provider, verified sender and HTTPS app URL before enabling.",
    );
    const time = v.time ?? current?.time ?? OWNER_EMAIL_TIME;
    const weekdays = v.weekdays
      ? [...new Set(v.weekdays)].sort((a, b) => a - b)
      : (current?.weekdays ?? []);
    const changed =
      current && (time !== current.time || weekdays.join() !== current.weekdays.join());
    const nextDate = current?.active && v.active && !changed ? current.nextDate : businessDate(now);
    const nextDueAt = v.active
      ? nextLocalRun(
          dueInstant(nextDate, "00:00"),
          time,
          weekdays.length ? weekdays : allDays,
          true,
        )
      : null;
    const setting = await tx.ownerEmailSetting.upsert({
      where: { id: "daily" },
      create: {
        active: v.active,
        revision: 1,
        time,
        weekdays,
        nextDate,
        nextDueAt,
        recipients,
        updatedBy: actorId,
      },
      update: {
        active: v.active,
        revision: { increment: 1 },
        time,
        weekdays,
        nextDate,
        nextDueAt,
        recipients,
        updatedBy: actorId,
      },
    });
    // Do not cancel an already-attempted, still-authorized delivery merely because
    // settings were saved again: its frozen body/key must survive ambiguous retries.
    await tx.ownerSummaryEmail.updateMany({
      where: {
        status: { in: ["PENDING", "RUNNING", "FAILED"] },
        ...(v.active ? { userId: { notIn: recipients } } : {}),
      },
      data: {
        status: "CANCELLED",
        leaseToken: null,
        leaseUntil: null,
        failure: "Email paused or recipient removed.",
      },
    });
    await audit(tx, actorId, "OWNER_EMAIL_CONFIGURED", setting.id, {
      active: setting.active,
      revision: setting.revision,
      time: setting.time,
      recipients,
    });
    return setting;
  });
}

export async function setOwnerEmailEnabled(actorId: string, raw: unknown, now = new Date()) {
  const { active, revision } = z
    .object({ active: z.boolean(), revision: z.coerce.number().int().min(0).max(1000000) })
    .parse(raw);

  if (active) {
    const current = await automation(actorId, ["OWNER"], (tx) =>
      tx.ownerEmailSetting.findUnique({ where: { id: "daily" } }),
    );
    requireRule(current, "Configure the owner email schedule and recipients before enabling it.");
    return saveOwnerEmail(
      actorId,
      {
        revision,
        active: true,
        time: current.time,
        ...(current.weekdays.length ? { weekdays: current.weekdays } : {}),
        recipients: current.recipients,
      },
      now,
    );
  }

  return automation(actorId, ["OWNER"], async (tx) => {
    const current = await tx.ownerEmailSetting.findUnique({ where: { id: "daily" } });
    requireRule((current?.revision ?? 0) === revision, "Settings changed. Refresh before saving.");
    if (!current?.active) return;
    const updated = await tx.ownerEmailSetting.update({
      where: { id: current.id },
      data: { active: false, nextDueAt: null, revision: { increment: 1 }, updatedBy: actorId },
    });
    await tx.ownerSummaryEmail.updateMany({
      where: { status: { in: ["PENDING", "RUNNING", "FAILED"] } },
      data: {
        status: "CANCELLED",
        leaseToken: null,
        leaseUntil: null,
        failure: "Email paused or recipient removed.",
      },
    });
    await audit(tx, actorId, "OWNER_EMAIL_CONFIGURED", updated.id, {
      active: false,
      revision: updated.revision,
      time: updated.time,
      recipients: updated.recipients,
    });
    return updated;
  });
}

export function ownerEmailReadiness(
  connectionAvailable: boolean,
  setting: { recipients: string[] } | null,
  owners: { id: string; email: string }[],
) {
  const emailSetup = connectionAvailable
    ? ownerEmailSetupStatus()
    : {
        providerKeySet: false,
        senderAddressFormatValid: false,
        publicHttpsUrlSet: false,
      };
  const missing: string[] = [];
  if (!connectionAvailable) missing.push("business-specific email connection");
  if (connectionAvailable) {
    if (!emailSetup.providerKeySet) missing.push("Resend API key");
    if (!emailSetup.senderAddressFormatValid) missing.push("valid sender address");
    if (!emailSetup.publicHttpsUrlSet) missing.push("published HTTPS app URL");
  }
  if (
    !setting?.recipients.length ||
    setting.recipients.some(
      (id) => !owners.some((owner) => owner.id === id && z.email().safeParse(owner.email).success),
    )
  )
    missing.push("active owner recipients with valid email addresses");
  return { emailSetup, missing };
}

export async function ownerEmailSettings(actorId: string, page = 1, now = new Date()) {
  return automation(actorId, ["OWNER"], async (tx) => {
    const scope = await currentScope();
    const connectionAvailable =
      scope.businessId === QUICK_PASS_BUSINESS_ID && scope.environmentIntegrations;
    const setting = await tx.ownerEmailSetting.findUnique({
      where: { id: "daily" },
    });
    const owners = await tx.user.findMany({
      where: { active: true, role: "OWNER" },
      select: { id: true, name: true, email: true },
      orderBy: { name: "asc" },
    });
    const readiness = ownerEmailReadiness(connectionAvailable, setting, owners);
    const total = await tx.ownerSummaryEmail.count();
    const pages = Math.max(1, Math.ceil(total / 15));
    const currentPage = Math.min(pages, Math.max(1, Number.isSafeInteger(page) ? page : 1));
    const deliveries = await tx.ownerSummaryEmail.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 15,
      skip: (currentPage - 1) * 15,
      select: {
        id: true,
        reportId: true,
        reportDate: true,
        toEmail: true,
        status: true,
        attempts: true,
        acceptedAt: true,
        failure: true,
        firstAttemptAt: true,
      },
    });
    const preview = renderOwnerEmail(await dashboardSnapshot(tx, "OWNER", now), now);
    return {
      setting,
      owners,
      configured: connectionAvailable && !!ownerEmailConfig(),
      connectionAvailable,
      ...readiness,
      deliveries,
      page: currentPage,
      pages,
      total,
      preview: preview.text,
    };
  });
}
export async function ownerEmailReport(actorId: string, id: string) {
  return automation(actorId, ["OWNER"], async (tx) => {
    const report = await tx.ownerEmailReport.findUnique({
      where: { id },
      include: { emails: { select: { text: true }, take: 1 } },
    });
    requireRule(report, "Report not found.");
    return {
      date: report.date,
      generatedAt: report.generatedAt,
      text: report.emails[0]?.text ?? "No email copy available.",
    };
  });
}
export async function retryOwnerEmail(actorId: string, id: string, now = new Date()) {
  return automation(actorId, ["OWNER"], async (tx) => {
    await requireEnabledBusinessFeature(tx, "dailyOwnerEmail");
    const scope = await currentScope();
    requireRule(
      scope.businessId === QUICK_PASS_BUSINESS_ID && scope.environmentIntegrations,
      "A business-specific email connection is required before retrying delivery.",
    );
    const delivery = await tx.ownerSummaryEmail.findUnique({ where: { id } });
    requireRule(delivery?.status === "FAILED", "Only failed emails can be retried.");
    requireRule(
      delivery.firstAttemptAt && now.getTime() - delivery.firstAttemptAt.getTime() < retryWindow,
      "Automatic retry window expired. Review provider history before any separate resend.",
    );
    const setting = await tx.ownerEmailSetting.findUnique({ where: { id: "daily" } });
    const owner = await tx.user.findUnique({ where: { id: delivery.userId } });
    requireRule(
      setting?.active &&
        setting.recipients.includes(delivery.userId) &&
        owner?.active &&
        owner.role === "OWNER" &&
        owner.email === delivery.toEmail,
      "Recipient is no longer authorized.",
    );
    requireRule(ownerEmailConfig(), "Email setup is incomplete.");
    await tx.ownerSummaryEmail.update({
      where: { id },
      data: { status: "PENDING", attempts: 0, nextAttemptAt: now, failure: null },
    });
    await audit(tx, actorId, "OWNER_EMAIL_RETRY", id, {});
  });
}

/** Independently triggered by the authenticated jobs runner, never by a page/build. */
export async function enqueueOwnerEmails(now = new Date()) {
  return db.$transaction(
    async (tx) => {
      await automationLocks(tx);
      const featurePolicy = await businessFeaturePolicy(tx, now);
      const scope = await currentScope();
      const setting = await tx.ownerEmailSetting.findUnique({ where: { id: "daily" } });
      if (
        !featurePolicy.features.dailyOwnerEmail ||
        scope.businessId !== QUICK_PASS_BUSINESS_ID ||
        !scope.environmentIntegrations
      ) {
        if (setting?.active)
          await tx.ownerEmailSetting.update({
            where: { id: setting.id },
            data: { nextDate: addDays(businessDate(now), 1), nextDueAt: null },
          });
        await tx.ownerSummaryEmail.updateMany({
          where: { status: { in: ["PENDING", "FAILED"] } },
          data: {
            status: "REVIEW",
            leaseToken: null,
            leaseUntil: null,
            failure:
              "Daily owner email is off or not connected for this business; no send was attempted.",
          },
        });
        return;
      }
      if (!setting?.active) return;
      const config = ownerEmailConfig();
      if (!config) return; // Visible unconfigured status; preserve the cursor until setup returns.
      const today = businessDate(now);
      const owners = await tx.user.findMany({
        where: { id: { in: setting.recipients }, active: true, role: "OWNER" },
      });
      let day = setting.nextDate;
      for (let i = 0; day <= today && i < 7; i++) {
        const due = dueInstant(day, setting.time);
        if (due > now) break;
        if (setting.weekdays.length && !setting.weekdays.includes(weekday(day))) {
          day = addDays(day, 1);
          continue;
        }
        let report = await tx.ownerEmailReport.findFirst({ where: { date: day } });
        if (!report) {
          const snapshot = await dashboardSnapshot(tx, "OWNER", due);
          // Catch-up reports keep historical metrics separate from present attention state.
          if (day !== today)
            snapshot.attention = (await dashboardSnapshot(tx, "OWNER", now)).attention;
          report = await tx.ownerEmailReport.create({
            data: {
              date: day,
              generatedAt: now,
              payload: JSON.parse(JSON.stringify(snapshot)) as Prisma.InputJsonValue,
            },
          });
          await audit(tx, setting.updatedBy, "OWNER_EMAIL_REPORT_GENERATED", report.id, {
            date: day,
            recipients: owners.length,
          });
        }
        let snapshot = report.payload as unknown as Awaited<ReturnType<typeof dashboardSnapshot>>;
        if (snapshot.productScope !== "EMISSIONS") {
          const live = await dashboardSnapshot(tx, "OWNER", now);
          snapshot = {
            ...snapshot,
            attention: live.attention,
            unknownInventory: live.unknownInventory,
          };
        }
        snapshot = { ...snapshot, features: featurePolicy.features };
        const body = renderOwnerEmail(
          snapshot,
          report.generatedAt,
          `${config.appUrl}/automation/daily-email/reports/${report.id}`,
        );
        for (const owner of owners) {
          if (!z.email().safeParse(owner.email).success) continue;
          await tx.ownerSummaryEmail.upsert({
            where: { userId_reportDate: { userId: owner.id, reportDate: day } },
            create: {
              userId: owner.id,
              reportId: report.id,
              reportDate: day,
              revision: setting.revision,
              toEmail: owner.email,
              fromEmail: config.from,
              ...body,
              nextAttemptAt: now,
            },
            update: {},
          });
        }
        day = addDays(day, 1);
      }
      const nextDueAt = nextLocalRun(
        dueInstant(day, "00:00"),
        setting.time,
        setting.weekdays.length ? setting.weekdays : allDays,
        true,
      );
      await tx.ownerEmailSetting.update({
        where: { id: setting.id },
        data: { nextDate: day, nextDueAt },
      });
    },
    { timeout: 60000, maxWait: 10000 },
  );
}

export async function claimOwnerEmail(now = new Date()) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183506)`;
    await tx.ownerSummaryEmail.updateMany({
      where: {
        status: { in: ["PENDING", "RUNNING", "FAILED"] },
        firstAttemptAt: { lte: new Date(now.getTime() - retryWindow) },
      },
      data: {
        status: "REVIEW",
        leaseToken: null,
        leaseUntil: null,
        failure: "Retry window expired; review provider history. No automatic resend.",
      },
    });
    await tx.ownerSummaryEmail.updateMany({
      where: { status: "RUNNING", leaseUntil: { lte: now }, attempts: { gte: 4 } },
      data: {
        status: "FAILED",
        leaseToken: null,
        leaseUntil: null,
        failure: "Interrupted after final attempt; review provider history before retry.",
      },
    });
    const delivery = await tx.ownerSummaryEmail.findFirst({
      where: {
        attempts: { lt: 4 },
        OR: [
          { status: "PENDING", nextAttemptAt: { lte: now } },
          { status: "RUNNING", leaseUntil: { lte: now } },
        ],
      },
      orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }],
    });
    if (!delivery) return null;
    return tx.ownerSummaryEmail.update({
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

export async function processOwnerEmail(
  delivery: NonNullable<Awaited<ReturnType<typeof claimOwnerEmail>>>,
  now = new Date(),
) {
  try {
    return await db.$transaction(
      async (tx) => {
        const startedAt = Date.now();
        // Hold the personnel lock through the bounded send: queued role changes and
        // settings revocation cannot race this authorization check.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183502)`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183506)`;
        const current = await tx.ownerSummaryEmail.findUnique({ where: { id: delivery.id } });
        if (current?.status !== "RUNNING" || current.leaseToken !== delivery.leaseToken)
          return "stale";
        const setting = await tx.ownerEmailSetting.findUnique({ where: { id: "daily" } });
        const owner = await tx.user.findUnique({ where: { id: current.userId } });
        if (
          !setting?.active ||
          !setting.recipients.includes(current.userId) ||
          !owner?.active ||
          owner.role !== "OWNER" ||
          owner.email !== current.toEmail
        ) {
          await tx.ownerSummaryEmail.update({
            where: { id: current.id },
            data: {
              status: "CANCELLED",
              leaseToken: null,
              leaseUntil: null,
              failure: "Recipient permission, address or email settings changed.",
            },
          });
          return "cancelled";
        }
        const featurePolicy = await businessFeaturePolicy(tx, now);
        const scope = await currentScope();
        if (
          !featurePolicy.features.dailyOwnerEmail ||
          scope.businessId !== QUICK_PASS_BUSINESS_ID ||
          !scope.environmentIntegrations
        ) {
          await tx.ownerSummaryEmail.update({
            where: { id: current.id },
            data: {
              status: "REVIEW",
              leaseToken: null,
              leaseUntil: null,
              failure:
                "Daily owner email is off or not connected for this business; no send was attempted.",
            },
          });
          return "review";
        }
        if (
          !current.firstAttemptAt ||
          now.getTime() - current.firstAttemptAt.getTime() >= retryWindow
        ) {
          await tx.ownerSummaryEmail.update({
            where: { id: current.id },
            data: {
              status: "REVIEW",
              leaseToken: null,
              leaseUntil: null,
              failure: "Retry window expired; review provider history.",
            },
          });
          return "review";
        }
        const sourceReport = await tx.ownerEmailReport.findUnique({
          where: { id: current.reportId },
          select: { payload: true },
        });
        const payload = sourceReport?.payload;
        if (
          !payload ||
          typeof payload !== "object" ||
          Array.isArray(payload) ||
          (payload as Prisma.JsonObject).productScope !== "EMISSIONS"
        ) {
          // Never rewrite a frozen body/idempotency key after a possible send.
          // Old unsent summaries may contain wash-only alerts; preserve for review.
          await tx.ownerSummaryEmail.update({
            where: { id: current.id },
            data: {
              status: "REVIEW",
              leaseToken: null,
              leaseUntil: null,
              failure:
                "Saved before the emissions-only product change. Review the archived report and provider history; automatic sending is paused.",
            },
          });
          return "review";
        }
        const savedFeatures = (payload as Prisma.JsonObject).features;
        const disabledSinceCapture = ["payrollTracking", "commissions", "dealershipBilling"].some(
          (key) =>
            typeof savedFeatures === "object" &&
            savedFeatures !== null &&
            !Array.isArray(savedFeatures) &&
            (savedFeatures as Prisma.JsonObject)[key] === true &&
            !featurePolicy.features[key as "payrollTracking" | "commissions" | "dealershipBilling"],
        );
        if (disabledSinceCapture) {
          await tx.ownerSummaryEmail.update({
            where: { id: current.id },
            data: {
              status: "REVIEW",
              leaseToken: null,
              leaseUntil: null,
              failure:
                "A feature included in this saved report is now off. Review the historical copy before any separate delivery.",
            },
          });
          return "review";
        }
        const config = ownerEmailConfig();
        requireRule(config, "Email setup is incomplete.");
        // Include lock/query wait in the transaction's deadline. Abort the provider
        // request before the transaction can expire and release authorization locks.
        const remainingMs = 17000 - (Date.now() - startedAt);
        requireRule(remainingMs > 0, "Email worker is busy; retry later.");
        const providerId = await sendOwnerEmail(config.key, current, remainingMs);
        await tx.ownerSummaryEmail.update({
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
        await audit(tx, owner.id, "OWNER_EMAIL_ACCEPTED", current.id, {
          reportDate: current.reportDate,
          providerId,
        });
        return "accepted";
      },
      { timeout: 20000, maxWait: 10000 },
    );
  } catch (error) {
    await db.ownerSummaryEmail.updateMany({
      where: { id: delivery.id, status: "RUNNING", leaseToken: delivery.leaseToken },
      data: {
        status:
          (error instanceof EmailSendError && !error.retryable) || delivery.attempts >= 4
            ? "FAILED"
            : "PENDING",
        nextAttemptAt: new Date(now.getTime() + Math.min(60, 2 ** delivery.attempts) * 60000),
        leaseToken: null,
        leaseUntil: null,
        failure:
          error instanceof EmailSendError
            ? error.message
            : "Email worker interrupted or unavailable; retry retains the same delivery key.",
      },
    });
    return "failed";
  }
}
export async function runOwnerEmails(now = new Date()) {
  const scope = await currentScope();
  const featurePolicy = await businessFeaturePolicy(db, now);
  if (
    !featurePolicy.features.dailyOwnerEmail ||
    scope.businessId !== QUICK_PASS_BUSINESS_ID ||
    !scope.environmentIntegrations
  )
    return {
      configured: false,
      accepted: 0,
      failed: 0,
      skipped: "Daily owner email is off or not connected.",
    };
  if (!ownerEmailConfig()) return { configured: false, accepted: 0, failed: 0 };
  await enqueueOwnerEmails(now);
  let accepted = 0,
    failed = 0;
  for (let i = 0; i < 4; i++) {
    const delivery = await claimOwnerEmail(now);
    if (!delivery) break;
    const result = await processOwnerEmail(delivery, now);
    if (result === "accepted") accepted++;
    if (result === "failed") failed++;
  }
  return { configured: true, accepted, failed };
}
