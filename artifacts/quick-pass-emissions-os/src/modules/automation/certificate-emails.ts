import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { businessDate } from "@/lib/time";
import { ownerEmailConfig, sendOwnerEmail, EmailSendError } from "@/lib/email/owner-summary";
import {
  readCertificateInsightsFrom,
  refreshCertificateInsights,
} from "../certificates/order-history";
import { CERTIFICATE_PORTAL_SCOPE } from "../certificates/portal";
import { certificateBalanceIsCurrent } from "../certificates/portal-types";
import { CERTIFICATE_BALANCE_TTL_MS } from "../certificates/portal-types";
import { certificateActionableAlert } from "../certificates/actionable-alert";
import { automationLocks } from "./transaction";
import {
  CERTIFICATE_EMAIL_POLICY,
  CERTIFICATE_EMAIL_RETRY_MS,
  certificateBusinessOpen,
  certificateEmailBody,
} from "./certificate-email-rules";

/** All incident transitions and outbox insertion are serialized, never run by a page render. */
export async function evaluateCertificateEmails(now = new Date()) {
  return db.$transaction(
    async (tx) => {
      await automationLocks(tx);
      const policy = await tx.reminderPolicy.findFirst({
        where: { kind: CERTIFICATE_EMAIL_POLICY },
        orderBy: { revision: "desc" },
      });
      const data = await readCertificateInsightsFrom(tx, now);
      const status = data.portal;
      const current = certificateBalanceIsCurrent(status, now);
      const alert = certificateActionableAlert(status, data.metrics, businessDate(now), now);
      const business = await tx.businessSetting.findUnique({ where: { id: "business" } });
      const closure = await tx.closure.findUnique({ where: { date: businessDate(now) } });
      const open = certificateBusinessOpen(business, !!closure, now);
      let queued = 0;
      for (const kind of ["REORDER", "STALE"] as const) {
        let incident = await tx.certificateEmailIncident.findFirst({
          where: { scope: CERTIFICATE_PORTAL_SCOPE, kind, closedAt: null },
        });
        const resolved = kind === "STALE" ? current : current && status.balance! > status.threshold;
        if (resolved && incident) {
          await tx.certificateEmailIncident.update({
            where: { id: incident.id },
            data: { closedAt: now },
          });
          await tx.certificateAlertEmail.updateMany({
            where: { incidentId: incident.id, status: { in: ["PENDING", "RUNNING", "FAILED"] } },
            data: {
              status: "CANCELLED",
              leaseToken: null,
              leaseUntil: null,
              failure: "Incident resolved before delivery.",
            },
          });
          continue;
        }
        const matches =
          kind === "REORDER"
            ? alert?.title === "Reorder now"
            : alert?.title === "Verify certificate stock";
        if (!matches || !alert) continue;
        if (!incident)
          incident = await tx.certificateEmailIncident.create({
            data: { scope: CERTIFICATE_PORTAL_SCOPE, kind, openedAt: now },
          });
        // No prior successful reading: observe a complete freshness window before emailing.
        const missingGraceElapsed =
          status.checkedAt !== null ||
          now.getTime() - incident.openedAt.getTime() >= CERTIFICATE_BALANCE_TTL_MS;
        if (!policy?.active || (kind === "STALE" && (!open || !missingGraceElapsed))) continue;
        const config = ownerEmailConfig();
        if (!config) continue;
        const users = await tx.user.findMany({
          where: { id: { in: policy.recipients }, active: true, role: { in: ["OWNER", "ADMIN"] } },
        });
        const body = certificateEmailBody(alert, status, config.appUrl, now);
        for (const user of users) {
          if (!z.email().safeParse(user.email).success) continue;
          const exists = await tx.certificateAlertEmail.findUnique({
            where: { incidentId_userId: { incidentId: incident.id, userId: user.id } },
          });
          if (exists) continue;
          await tx.certificateAlertEmail.create({
            data: {
              incidentId: incident.id,
              userId: user.id,
              toEmail: user.email,
              fromEmail: config.from,
              ...body,
              nextAttemptAt: now,
            },
          });
          queued++;
        }
      }
      return { queued, businessOpen: open, active: policy?.active ?? false };
    },
    { timeout: 20000, maxWait: 10000 },
  );
}

/** Frozen body and key survive provider timeouts, transaction rollback and worker restarts. */
export async function deliverCertificateEmail(id: string, now = new Date()) {
  const token = randomUUID();
  const email = await db.$transaction(async (tx) => {
    await automationLocks(tx);
    const row = await tx.certificateAlertEmail.findUnique({ where: { id } });
    if (
      !row ||
      row.nextAttemptAt > now ||
      !(
        row.status === "PENDING" ||
        (row.status === "RUNNING" && row.leaseUntil && row.leaseUntil <= now)
      )
    )
      return null;
    if (
      row.firstAttemptAt &&
      now.getTime() - row.firstAttemptAt.getTime() >= CERTIFICATE_EMAIL_RETRY_MS
    ) {
      await tx.certificateAlertEmail.update({
        where: { id },
        data: {
          status: "REVIEW",
          failure:
            "Provider idempotency window expired; review provider history before any resend.",
          leaseToken: null,
          leaseUntil: null,
        },
      });
      return null;
    }
    return tx.certificateAlertEmail.update({
      where: { id },
      data: {
        status: "RUNNING",
        attempts: { increment: 1 },
        firstAttemptAt: row.firstAttemptAt ?? now,
        leaseToken: token,
        leaseUntil: new Date(now.getTime() + 120_000),
      },
    });
  });
  if (!email) return false;
  try {
    return await db.$transaction(
      async (tx) => {
        const started = Date.now();
        await automationLocks(tx);
        const row = await tx.certificateAlertEmail.findUnique({
          where: { id },
          include: { incident: true },
        });
        if (!row || row.status !== "RUNNING" || row.leaseToken !== token) return false;
        const policy = await tx.reminderPolicy.findFirst({
          where: { kind: CERTIFICATE_EMAIL_POLICY },
          orderBy: { revision: "desc" },
        });
        const user = await tx.user.findUnique({ where: { id: row.userId } });
        if (
          !policy?.active ||
          !policy.recipients.includes(row.userId) ||
          !user?.active ||
          !["OWNER", "ADMIN"].includes(user.role) ||
          user.email !== row.toEmail ||
          row.incident.closedAt
        ) {
          await tx.certificateAlertEmail.update({
            where: { id },
            data: {
              status: "CANCELLED",
              leaseToken: null,
              leaseUntil: null,
              failure: "Incident closed or recipient no longer authorized/opted in.",
            },
          });
          return false;
        }
        const data = await readCertificateInsightsFrom(tx, now);
        const alert = certificateActionableAlert(data.portal, data.metrics, businessDate(now), now);
        const expected =
          row.incident.kind === "REORDER" ? "Reorder now" : "Verify certificate stock";
        const business = await tx.businessSetting.findUnique({ where: { id: "business" } });
        const closure = await tx.closure.findUnique({ where: { date: businessDate(now) } });
        const config = ownerEmailConfig();
        if (
          !config ||
          alert?.title !== expected ||
          (row.incident.kind === "STALE" && !certificateBusinessOpen(business, !!closure, now))
        ) {
          await tx.certificateAlertEmail.update({
            where: { id },
            data: {
              status: "PENDING",
              nextAttemptAt: new Date(now.getTime() + 60_000),
              leaseToken: null,
              leaseUntil: null,
            },
          });
          return false;
        }
        const remaining = 17000 - (Date.now() - started);
        if (remaining < 1000) throw new EmailSendError(true);
        const providerId = await sendOwnerEmail(
          config.key,
          {
            ...row,
            idempotencyKey: `certificate-alert/${row.id}`,
          },
          Math.min(8000, remaining),
        );
        await tx.certificateAlertEmail.update({
          where: { id },
          data: {
            status: "ACCEPTED",
            providerId,
            acceptedAt: now,
            failure: null,
            leaseToken: null,
            leaseUntil: null,
          },
        });
        return true;
      },
      { timeout: 20000, maxWait: 10000 },
    );
  } catch (error) {
    await db.certificateAlertEmail.updateMany({
      where: { id, status: "RUNNING", leaseToken: token },
      data: {
        status: error instanceof EmailSendError && !error.retryable ? "FAILED" : "PENDING",
        nextAttemptAt: new Date(
          now.getTime() + Math.min(60, 2 ** Math.min(email.attempts, 6)) * 60_000,
        ),
        leaseToken: null,
        leaseUntil: null,
        failure: "Email was not confirmed. Retry preserves its frozen body and provider key.",
      },
    });
    return false;
  }
}

export async function runCertificateAlertEmails(now = new Date()) {
  const policy = await db.reminderPolicy.findFirst({
    where: { kind: CERTIFICATE_EMAIL_POLICY },
    orderBy: { revision: "desc" },
  });
  const daily = await db.ownerEmailSetting.findUnique({ where: { id: "daily" } });
  if (!policy?.active && !daily?.active) return { active: false, queued: 0, accepted: 0 };
  const actor = await db.user.findFirst({
    where: { active: true, role: "OWNER" },
    orderBy: { id: "asc" },
  });
  if (!actor) return { active: false, queued: 0, accepted: 0 };
  // Existing authenticated, cache/throttle-protected GCAF workflow; never purchase certificates.
  await refreshCertificateInsights(actor.id, false);
  // A provider read finishes after the job started. Do not misclassify that
  // newly verified timestamp as future-dated by reusing the job's start time.
  const evaluatedAt = new Date(Math.max(now.getTime(), Date.now()));
  const result = await evaluateCertificateEmails(evaluatedAt);
  const pending = await db.certificateAlertEmail.findMany({
    where: {
      nextAttemptAt: { lte: evaluatedAt },
      OR: [{ status: "PENDING" }, { status: "RUNNING", leaseUntil: { lte: evaluatedAt } }],
    },
    select: { id: true },
    orderBy: { nextAttemptAt: "asc" },
    take: 20,
  });
  let accepted = 0;
  for (const email of pending)
    if (
      await deliverCertificateEmail(email.id, new Date(Math.max(evaluatedAt.getTime(), Date.now())))
    )
      accepted++;
  return { ...result, accepted };
}
