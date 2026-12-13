import { environmentConnectors } from "@/lib/tenancy/integrations";
import { z } from "zod";
import { db } from "@/lib/db";
import { businessDate } from "@/lib/time";
import { currentScope } from "@/lib/tenancy/scope";
import { QUICK_PASS_BUSINESS_ID } from "@/modules/setup/branding";
import { automation } from "./transaction";
import { requireRule } from "../phase2";
import { loadDashboard } from "../station/dashboard-service";
import {
  lowVolumeCount,
  lowVolumeMessage,
  lowVolumeWindow,
  LOW_VOLUME_PAID_TEST_THRESHOLD,
} from "./low-volume-rules";
import { readAsActor } from "@/lib/read-as-actor";
import {
  businessFeaturePolicy,
  requireEnabledBusinessFeature,
} from "@/modules/business-features/policy";

const ACTION = "LOW_VOLUME_ALERT_SETTINGS";
const POLICY_ACTION = "LOW_VOLUME_STAFFING_POLICY";
const POLICY_ENTITY = "staffing-policy";
const schema = z.object({
  active: z.boolean(),
  email: z.email().max(254),
});
const policySchema = z.object({
  threshold: z.number().int().min(0).max(10000),
  employeeId: z.string().min(1).max(128),
  recommendation: z.enum(["REVIEW_COVERAGE", "CONSIDER_EARLY_DEPARTURE"]),
});

export async function lowVolumeSettings(actorId: string) {
  return readAsActor(actorId, ["OWNER"], async (tx) => {
    const scope = await currentScope();
    const [saved, latest, savedPolicy, employees] = await Promise.all([
      tx.auditLog.findFirst({
        where: { actorId, action: ACTION },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
      tx.auditLog.findFirst({
        where: { actorId, action: "LOW_VOLUME_ALERT_RUN" },
        orderBy: { createdAt: "desc" },
      }),
      tx.auditLog.findFirst({
        where: { action: POLICY_ACTION, entityId: POLICY_ENTITY },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
      tx.employee.findMany({
        where: { user: { active: true } },
        select: { id: true, user: { select: { name: true } } },
        orderBy: { id: "asc" },
      }),
    ]);
    const parsed = schema.safeParse(saved?.details);
    const employee = (id: string) => employees.find((item) => item.id === id);
    const parsedPolicy = policySchema.safeParse(savedPolicy?.details);
    const selected = parsedPolicy.success ? employee(parsedPolicy.data.employeeId) : null;
    const legacyEmployee =
      !savedPolicy && scope.businessId === QUICK_PASS_BUSINESS_ID
        ? employees.find((item) => item.user.name.trim().toLowerCase() === "clinton")
        : null;
    return {
      settings: parsed.success ? parsed.data : null,
      policy:
        parsedPolicy.success && selected
          ? {
              ...parsedPolicy.data,
              employeeName: selected.user.name,
            }
          : legacyEmployee
            ? {
                threshold: LOW_VOLUME_PAID_TEST_THRESHOLD,
                employeeId: legacyEmployee.id,
                employeeName: legacyEmployee.user.name,
                recommendation: "CONSIDER_EARLY_DEPARTURE" as const,
              }
            : null,
      employees: employees.map((item) => ({ id: item.id, name: item.user.name })),
      latest: latest
        ? { at: latest.createdAt, details: latest.details as { status?: string; message?: string } }
        : null,
    };
  });
}

export async function saveLowVolumeSettings(actorId: string, input: unknown) {
  const settings = schema.parse(input);
  const policy = policySchema.parse(input);
  await automation(actorId, ["OWNER"], async (tx) => {
    await requireEnabledBusinessFeature(tx, "staffingAlerts");
    const employee = await tx.employee.findFirst({
      where: { id: policy.employeeId, user: { active: true } },
      select: { id: true },
    });
    if (!employee) throw new Error("Choose an active employee in this business.");
    await tx.auditLog.create({
      data: { actorId, action: ACTION, entityId: actorId, details: settings },
    });
    await tx.auditLog.create({
      data: { actorId, action: POLICY_ACTION, entityId: POLICY_ENTITY, details: policy },
    });
  });
}

export async function setLowVolumeAlertEnabled(actorId: string, active: boolean) {
  const current = await lowVolumeSettings(actorId);
  if (!current.settings && !active) return null;
  requireRule(
    current.settings && current.policy,
    "Set up the staffing alert before turning it on.",
  );
  return saveLowVolumeSettings(actorId, {
    active,
    email: current.settings.email,
    threshold: current.policy.threshold,
    employeeId: current.policy.employeeId,
    recommendation: current.policy.recommendation,
  });
}

async function status(actorId: string, message: string, state: string, now: Date) {
  // One status per owner/date, updated instead of growing on every runner tick.
  const id = `low-volume-status:${actorId}:${businessDate(now)}`;
  await db.auditLog.upsert({
    where: { id },
    create: {
      id,
      actorId,
      action: "LOW_VOLUME_ALERT_RUN",
      entityId: actorId,
      details: { status: state, message },
      createdAt: now,
    },
    update: { details: { status: state, message }, createdAt: now },
  });
}

async function deliverEmail(to: string, text: string) {
  const connectors = await environmentConnectors();
  const profile = await connectors.proxy("google-mail", "/gmail/v1/users/me/profile", {
    method: "GET",
  });
  if (!profile.ok) throw new Error("Gmail is unavailable.");
  const mailbox = (await profile.json()) as { emailAddress?: string };
  if (mailbox.emailAddress?.toLowerCase() !== "qpemissions@gmail.com")
    throw new Error("The connected Gmail sender is not Quick Pass.");
  const raw = Buffer.from(
    [
      "From: Quick Pass Emissions <qpemissions@gmail.com>",
      `To: ${to}`,
      "Subject: Quick Pass - 2 PM staffing alert",
      "MIME-Version: 1.0",
      'Content-Type: text/plain; charset="UTF-8"',
      "",
      text,
    ].join("\r\n"),
  ).toString("base64url");
  const sent = await connectors.proxy("google-mail", "/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ raw }),
  });
  if (!sent.ok) throw new Error("Gmail did not confirm delivery.");
  const result = (await sent.json()) as { id?: string };
  if (!result.id) throw new Error("Gmail confirmation is missing.");
}

/** Only invoked by the independent jobs runner, never by a page render. */
export async function runLowVolumeAlerts(now = new Date()) {
  const scope = await currentScope();
  // The scheduled sender is currently the Quick Pass Gmail connection only. Do not
  // enumerate other businesses or route their staffing alerts through that mailbox.
  if (scope.businessId !== QUICK_PASS_BUSINESS_ID || !scope.environmentIntegrations)
    return { checked: 0 };
  const featurePolicy = await businessFeaturePolicy(db, now);
  if (!featurePolicy.status.staffingAlerts.ready) return { checked: 0 };
  const timing = await db.workspaceJobSchedule.findUnique({
    where: { businessId_kind: { businessId: scope.businessId, kind: "STAFFING" } },
  });
  if (timing?.enabled === false) return { checked: 0, remaining: 0 };
  const time = timing?.time ?? "14:00";
  const [hours, minutes] = time.split(":").map(Number);
  const date = businessDate(now);
  const [business, closure, owners, businessRecord] = await Promise.all([
    db.businessSetting.findUnique({ where: { id: "business" } }),
    db.closure.findFirst({ where: { date } }),
    db.user.findMany({
      where: { active: true, role: "OWNER", businessId: scope.businessId },
      select: { id: true },
    }),
    db.business.findUnique({
      where: { id: scope.businessId },
      select: { testPriceCents: true },
    }),
  ]);
  if (!lowVolumeWindow(now, business, !!closure, time, timing?.weekdays).eligible)
    return { checked: 0, remaining: 0 };
  let checked = 0,
    remaining = 0;
  for (const owner of owners) {
    try {
      const resolved = await lowVolumeSettings(owner.id);
      const { settings } = resolved;
      if (!settings?.active) continue;
      if (!resolved.policy) {
        await status(
          owner.id,
          "Staffing alert not configured; no recommendation or email was sent.",
          "NOT_CONFIGURED",
          now,
        );
        continue;
      }
      const previous = await db.auditLog.findUnique({
        where: { id: `low-volume-status:${owner.id}:${date}` },
      });
      if ((previous?.details as { status?: string } | undefined)?.status === "ABOVE_THRESHOLD")
        continue;
      const notificationKey = `low-volume:${date}:${owner.id}`;
      if (await db.notification.findUnique({ where: { key: notificationKey } })) continue;
      const data = await loadDashboard(
        owner.id,
        { start: date, end: date, trendDays: "custom" },
        true,
        { date, minute: hours * 60 + minutes },
      );
      const checkedAt = new Date();
      const count = lowVolumeCount(data, checkedAt, businessRecord?.testPriceCents ?? 2000, time);
      if (
        count === null ||
        !lowVolumeWindow(checkedAt, business, !!closure, time, timing?.weekdays).eligible
      ) {
        remaining++;
        await status(
          owner.id,
          "No staffing recommendation sent: fresh, complete paid-test data could not be verified.",
          "DATA_UNAVAILABLE",
          checkedAt,
        );
        continue;
      }
      checked++;
      if (count > resolved.policy.threshold) {
        await status(
          owner.id,
          `${count} paid tests; no low-volume alert needed.`,
          "ABOVE_THRESHOLD",
          checkedAt,
        );
        continue;
      }
      const text = lowVolumeMessage(
        count,
        checkedAt,
        resolved.policy.employeeName,
        resolved.policy.recommendation,
        time,
      );
      const latest = await lowVolumeSettings(owner.id);
      const activeOwner = await db.user.findFirst({
        where: { id: owner.id, active: true, role: "OWNER", businessId: scope.businessId },
        select: { id: true },
      });
      if (!activeOwner || !latest.settings?.active || latest.settings.email !== settings.email)
        continue;
      // Unique notification is the atomic claim. Concurrent workers cannot send twice.
      // Claim before email: an uncertain send is NEVER automatically retried.
      const claim = await db.notification.createMany({
        data: [{ key: notificationKey, userId: owner.id, title: text }],
        skipDuplicates: true,
      });
      if (!claim.count) continue;
      await status(
        owner.id,
        "In-app alert created; Gmail send started.",
        "EMAIL_PENDING",
        checkedAt,
      );
      try {
        await deliverEmail(settings.email, text);
        await status(
          owner.id,
          "In-app alert created and Gmail accepted the email. Text and calls are not connected.",
          "SENT",
          new Date(),
        );
      } catch {
        await status(
          owner.id,
          "In-app alert created. Email was not confirmed; check Gmail Sent before retrying. Text and calls are not connected.",
          "EMAIL_UNCONFIRMED",
          new Date(),
        );
      }
    } catch {
      remaining++;
      await status(
        owner.id,
        "The check could not finish. No automatic retry of an unconfirmed email will occur.",
        "CHECK_FAILED",
        new Date(),
      );
    }
  }
  return { checked, remaining };
}
