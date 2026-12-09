import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { businessDate } from "@/lib/time";
import { ownerEmailPublicAppUrl } from "@/lib/email/owner-summary";
import { CertificateGmailError, sendCertificateAlertEmail } from "@/lib/email/certificate-gmail";
import { GMAIL_INBOX_ADDRESS } from "@/lib/email/gmail-address";
import {
  readCertificateInsightsFrom,
  refreshCertificateInsights,
} from "../certificates/order-history";
import { CERTIFICATE_PORTAL_SCOPE } from "../certificates/portal";
import { certificateBalanceIsCurrent } from "../certificates/portal-types";
import { CERTIFICATE_BALANCE_TTL_MS } from "../certificates/portal-types";
import { certificateActionableAlert } from "../certificates/actionable-alert";
import { automationLocks } from "./transaction";
import { certificatePortalConnection } from "../certificates/connection";
import { currentScope } from "@/lib/tenancy/scope";
import { CERTIFICATE_SCHEDULE_ID, nextCertificateCheck } from "./certificate-monitor-schedule";
import {
  CERTIFICATE_EMAIL_POLICY,
  CERTIFICATE_EMAIL_REVIEW_DELAY_MS,
  CERTIFICATE_EMAIL_REVIEW_WINDOW_MS,
  certificateBusinessOpen,
  certificateMonitorWindowOpen,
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
      const closure = await tx.closure.findFirst({ where: { date: businessDate(now) } });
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
        const appUrl = ownerEmailPublicAppUrl();
        if (!appUrl) continue;
        const users = await tx.user.findMany({
          where: { id: { in: policy.recipients }, active: true, role: { in: ["OWNER", "ADMIN"] } },
        });
        const body = certificateEmailBody(alert, status, appUrl, now);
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
              fromEmail: GMAIL_INBOX_ADDRESS,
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

/** Frozen content and Sent reconciliation survive worker restarts without blind resending. */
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
    if (row.status === "RUNNING" || (row.firstAttemptAt && row.fromEmail !== GMAIL_INBOX_ADDRESS)) {
      await tx.certificateAlertEmail.update({
        where: { id },
        data: {
          status: "REVIEW",
          failure:
            "An earlier worker or provider may have sent this alert. Check sending history before retrying.",
          nextAttemptAt: new Date(now.getTime() + CERTIFICATE_EMAIL_REVIEW_DELAY_MS),
          leaseToken: null,
          leaseUntil: null,
        },
      });
      return null;
    }
    if (
      row.firstAttemptAt &&
      now.getTime() - row.firstAttemptAt.getTime() >= CERTIFICATE_EMAIL_REVIEW_WINDOW_MS
    ) {
      await tx.certificateAlertEmail.update({
        where: { id },
        data: {
          status: "REVIEW",
          failure: "Gmail review window expired; check Gmail Sent before any manual resend.",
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
        fromEmail: GMAIL_INBOX_ADDRESS,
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
        const closure = await tx.closure.findFirst({ where: { date: businessDate(now) } });
        const appUrl = ownerEmailPublicAppUrl();
        if (
          !appUrl ||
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
              failure: appUrl ? null : "A public HTTPS app URL is required before delivery.",
            },
          });
          return false;
        }
        const remaining = 17000 - (Date.now() - started);
        if (remaining < 1000)
          throw new CertificateGmailError("RETRY", "Gmail delivery time limit reached.");
        const providerId = await sendCertificateAlertEmail(
          {
            id: row.id,
            toEmail: row.toEmail,
            subject: row.subject,
            html: row.html,
            text: row.text,
            firstAttemptAt: row.firstAttemptAt,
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
    const disposition = error instanceof CertificateGmailError ? error.disposition : "REVIEW";
    await db.certificateAlertEmail.updateMany({
      where: { id, status: "RUNNING", leaseToken: token },
      data: {
        status:
          disposition === "REVIEW" ? "REVIEW" : disposition === "FAILED" ? "FAILED" : "PENDING",
        nextAttemptAt:
          disposition === "REVIEW"
            ? new Date(now.getTime() + CERTIFICATE_EMAIL_REVIEW_DELAY_MS)
            : new Date(now.getTime() + Math.min(60, 2 ** Math.min(email.attempts, 6)) * 60_000),
        leaseToken: null,
        leaseUntil: null,
        failure:
          error instanceof CertificateGmailError
            ? error.message
            : "Gmail did not confirm the result. The next attempt checks Gmail Sent first.",
      },
    });
    return false;
  }
}

export async function runCertificateAlertEmails(now = new Date()) {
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

/** A single hourly scheduler honors owner-selected hourly, four-hour or daily polling. */
export async function runScheduledCertificateChecks(now = new Date()) {
  const connection = await certificatePortalConnection();
  const scope = await currentScope();
  if (!connection) {
    await db.certificateAlertSchedule.updateMany({
      where: { enabled: true, OR: [{ nextDueAt: null }, { nextDueAt: { lte: now } }] },
      data: { nextDueAt: new Date(now.getTime() + 3_600_000) },
    });
    return {
      enabled: false,
      intervalHours: null,
      refresh: "station-not-connected",
      emails: { queued: 0, accepted: 0 },
    };
  }
  const claim = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183507)`;
    const schedule = await tx.certificateAlertSchedule.findUnique({
      where: { id: CERTIFICATE_SCHEDULE_ID },
    });
    if (!schedule?.enabled || (schedule.stationId && schedule.stationId !== scope.activeStationId))
      return { schedule, claimed: false as const };
    if (schedule.nextDueAt && schedule.nextDueAt > now)
      return { schedule, claimed: false as const, skipped: "not-due" as const };
    const closure = await tx.closure.findFirst({
      where: { date: businessDate(now) },
      select: { date: true },
    });
    if (!certificateMonitorWindowOpen(now, !!closure)) {
      await tx.certificateAlertSchedule.update({
        where: { id: schedule.id },
        data: {
          nextDueAt: nextCertificateCheck(
            new Date(now.getTime() + 60_000),
            schedule.time,
            schedule.intervalHours,
            new Set(closure ? [closure.date] : []),
          ),
        },
      });
      return {
        schedule,
        claimed: false as const,
        skipped: "outside-business-hours" as const,
      };
    }
    if (schedule.leaseUntil && schedule.leaseUntil > now)
      return { schedule, claimed: false as const };
    const intervalMs = schedule.intervalHours * 60 * 60_000;
    if (
      !schedule.time &&
      schedule.lastSuccessAt &&
      now.getTime() - schedule.lastSuccessAt.getTime() < intervalMs
    ) {
      await tx.certificateAlertSchedule.update({
        where: { id: schedule.id },
        data: {
          nextDueAt: nextCertificateCheck(
            new Date(schedule.lastSuccessAt.getTime() + intervalMs),
            null,
            schedule.intervalHours,
          ),
        },
      });
      return { schedule, claimed: false as const, skipped: "not-due" as const };
    }
    const token = randomUUID();
    const updated = await tx.certificateAlertSchedule.update({
      where: { id: schedule.id },
      data: {
        lastAttemptAt: now,
        nextDueAt: new Date(now.getTime() + 20 * 60_000),
        lastError: null,
        leaseToken: token,
        leaseUntil: new Date(now.getTime() + 20 * 60_000),
      },
    });
    return { schedule: updated, claimed: true as const, token };
  });

  let refresh = "not-due";
  if (!claim.claimed && "skipped" in claim && claim.skipped) {
    return {
      enabled: claim.schedule?.enabled ?? false,
      intervalHours: claim.schedule?.intervalHours ?? null,
      refresh: claim.skipped,
      emails: { queued: 0, accepted: 0, skipped: claim.skipped },
    };
  }
  if (claim.claimed && claim.token) {
    try {
      const actor = await db.user.findFirst({
        where: { active: true, role: "OWNER" },
        orderBy: { id: "asc" },
      });
      if (!actor) {
        refresh = "no-active-owner";
        await db.certificateAlertSchedule.updateMany({
          where: { id: CERTIFICATE_SCHEDULE_ID, leaseToken: claim.token },
          data: {
            lastError: "No active owner account is available for the station check.",
            leaseToken: null,
            leaseUntil: null,
          },
        });
      } else {
        // Same permission-checked, throttled, read-only GCAF workflow used by the app.
        const refreshed = await refreshCertificateInsights(actor.id, false);
        const status = refreshed.portal;
        const checkedAt = new Date();
        const successful = !status.error && certificateBalanceIsCurrent(status, checkedAt);
        refresh = successful ? "checked" : "failed";
        await db.certificateAlertSchedule.updateMany({
          where: { id: CERTIFICATE_SCHEDULE_ID, leaseToken: claim.token },
          data: {
            ...(successful ? { lastSuccessAt: checkedAt } : {}),
            nextDueAt: nextCertificateCheck(
              new Date(
                checkedAt.getTime() +
                  (successful
                    ? claim.schedule.time
                      ? 60_000
                      : claim.schedule.intervalHours * 3_600_000
                    : 15 * 60_000),
              ),
              claim.schedule.time,
              claim.schedule.intervalHours,
            ),
            lastError: successful
              ? null
              : "GCAF did not confirm a current balance. The background job will retry.",
            leaseToken: null,
            leaseUntil: null,
          },
        });
      }
    } catch {
      refresh = "failed";
      await db.certificateAlertSchedule.updateMany({
        where: { id: CERTIFICATE_SCHEDULE_ID, leaseToken: claim.token },
        data: {
          lastError: "GCAF check did not complete. The background job will retry.",
          leaseToken: null,
          leaseUntil: null,
        },
      });
    }
  }
  const emails = await runCertificateAlertEmails(new Date());
  return {
    enabled: claim.schedule?.enabled ?? false,
    intervalHours: claim.schedule?.intervalHours ?? null,
    refresh,
    emails,
  };
}
