import { z } from "zod";
import { readAsActor } from "@/lib/read-as-actor";
import { ownerEmailPublicAppUrl } from "@/lib/email/owner-summary";
import {
  findCertificateAlertInSent,
  verifyCertificateGmailSender,
  type CertificateGmailDelivery,
} from "@/lib/email/certificate-gmail";
import { GMAIL_INBOX_ADDRESS } from "@/lib/email/gmail-address";
import { audit, requireRule } from "../phase2";
import { automation } from "./transaction";
import {
  CERTIFICATE_EMAIL_POLICY,
  CERTIFICATE_EMAIL_REVIEW_WINDOW_MS,
} from "./certificate-email-rules";
import { certificatePortalConnection } from "../certificates/connection";

const input = z.object({
  revision: z.coerce.number().int().min(0),
  active: z.boolean(),
  recipients: z.array(z.string().min(1).max(200)).max(100),
});

const deliverySelect = {
  id: true,
  toEmail: true,
  status: true,
  createdAt: true,
  attempts: true,
  acceptedAt: true,
  failure: true,
  incident: { select: { kind: true, openedAt: true, closedAt: true } },
} as const;

export async function certificateEmailSettings(actorId: string, requestedPage = 1) {
  return readAsActor(actorId, ["OWNER"], async (tx) => {
    if (!(await certificatePortalConnection()))
      return {
        connected: false,
        policy: null,
        recipients: [],
        configured: false,
        senderEmail: "",
        deliveries: [],
        latestDelivery: null,
        deliveryCount: 0,
        deliveryPage: 1,
        deliveryPages: 1,
      };
    const deliveryCount = await tx.certificateAlertEmail.count();
    const deliveryPages = Math.max(1, Math.ceil(deliveryCount / 20));
    const deliveryPage = Math.min(
      deliveryPages,
      Math.max(1, Number.isSafeInteger(requestedPage) ? requestedPage : 1),
    );
    return {
      connected: true,
      policy: await tx.reminderPolicy.findFirst({
        where: { kind: CERTIFICATE_EMAIL_POLICY },
        orderBy: { revision: "desc" },
        select: { revision: true, active: true, recipients: true },
      }),
      recipients: await tx.user.findMany({
        where: { active: true, role: { in: ["OWNER", "ADMIN"] } },
        select: { id: true, name: true, role: true },
        orderBy: { name: "asc" },
      }),
      configured: !!ownerEmailPublicAppUrl(),
      senderEmail: GMAIL_INBOX_ADDRESS,
      deliveries: await tx.certificateAlertEmail.findMany({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 20,
        skip: (deliveryPage - 1) * 20,
        select: deliverySelect,
      }),
      latestDelivery: await tx.certificateAlertEmail.findFirst({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: deliverySelect,
      }),
      deliveryCount,
      deliveryPage,
      deliveryPages,
    };
  });
}

export async function saveCertificateEmailPolicy(actorId: string, raw: unknown) {
  const value = input.parse(raw);
  if (value.active) {
    await readAsActor(actorId, ["OWNER"], async () => {
      requireRule(
        !!(await certificatePortalConnection()),
        "GCAF not connected. Connect the station before enabling certificate alerts.",
      );
      try {
        await verifyCertificateGmailSender();
      } catch {
        requireRule(
          false,
          `Connect Gmail as ${GMAIL_INBOX_ADDRESS} before enabling certificate alerts.`,
        );
      }
    });
  }
  return automation(actorId, ["OWNER"], async (tx) => {
    const old = await tx.reminderPolicy.findFirst({
      where: { kind: CERTIFICATE_EMAIL_POLICY },
      orderBy: { revision: "desc" },
    });
    requireRule((old?.revision ?? 0) === value.revision, "Policy changed; refresh before saving.");
    const recipients = [...new Set(value.recipients)];
    const users = await tx.user.findMany({
      where: { id: { in: recipients }, active: true, role: { in: ["OWNER", "ADMIN"] } },
    });
    requireRule(
      users.length === recipients.length &&
        users.every((user) => z.email().safeParse(user.email).success),
      "Choose current authorized owners or managers with valid email addresses.",
    );
    requireRule(!value.active || recipients.length > 0, "Choose at least one opted-in recipient.");
    requireRule(
      !value.active || ownerEmailPublicAppUrl(),
      "Set a public HTTPS app URL before enabling certificate email alerts.",
    );
    const policy = await tx.reminderPolicy.create({
      data: {
        kind: CERTIFICATE_EMAIL_POLICY,
        revision: value.revision + 1,
        active: value.active,
        freshnessMinutes: null,
        recipients,
        escalationRecipients: [],
        advanceDays: 0,
        escalationDays: 0,
        createdBy: actorId,
      },
    });
    await tx.certificateAlertEmail.updateMany({
      where: {
        status: { in: ["PENDING", "RUNNING", "FAILED"] },
        ...(value.active ? { userId: { notIn: recipients } } : {}),
      },
      data: {
        status: "CANCELLED",
        leaseToken: null,
        leaseUntil: null,
        failure: "Standalone emails disabled or recipient opted out.",
      },
    });
    await audit(tx, actorId, "CERTIFICATE_EMAIL_POLICY_REVISED", policy.id, {
      active: policy.active,
      recipients,
      revision: policy.revision,
    });
    return policy;
  });
}

export async function setCertificateEmailEnabled(actorId: string, raw: unknown) {
  const { revision, active } = z
    .object({
      revision: z.coerce.number().int().min(0).max(1000000),
      active: z.boolean(),
    })
    .parse(raw);
  const current = await automation(actorId, ["OWNER"], (tx) =>
    tx.reminderPolicy.findFirst({
      where: { kind: CERTIFICATE_EMAIL_POLICY },
      orderBy: { revision: "desc" },
    }),
  );
  requireRule((current?.revision ?? 0) === revision, "Policy changed; refresh before saving.");
  if (!current && !active) return null;
  return saveCertificateEmailPolicy(actorId, {
    revision,
    active,
    recipients: current?.recipients ?? [],
  });
}

export async function retryCertificateEmail(actorId: string, id: string, now = new Date()) {
  const email = await readAsActor(actorId, ["OWNER"], async (tx) => {
    const email = await tx.certificateAlertEmail.findUnique({
      where: { id },
      include: { incident: true },
    });
    requireRule(
      (email?.status === "FAILED" || email?.status === "REVIEW") && !email.incident.closedAt,
      "Only failed or review-required emails for open incidents can be checked.",
    );
    requireRule(
      email.firstAttemptAt &&
        now.getTime() - email.firstAttemptAt.getTime() < CERTIFICATE_EMAIL_REVIEW_WINDOW_MS,
      "The 23-hour Gmail review window expired. Check Gmail Sent manually; no resend was queued.",
    );
    requireRule(
      email.status !== "REVIEW" || email.nextAttemptAt <= now,
      "Wait five minutes after an unclear Gmail result before checking Gmail Sent.",
    );
    requireRule(
      email.fromEmail === GMAIL_INBOX_ADDRESS,
      "This alert used the previous email provider. Review that provider's history manually; no Gmail resend was queued.",
    );
    return email;
  });
  const delivery: CertificateGmailDelivery = {
    id: email.id,
    toEmail: email.toEmail,
    subject: email.subject,
    html: email.html,
    text: email.text,
    firstAttemptAt: email.firstAttemptAt,
  };
  const providerId = await findCertificateAlertInSent(delivery);

  return automation(actorId, ["OWNER"], async (tx) => {
    const current = await tx.certificateAlertEmail.findUnique({
      where: { id },
      include: { incident: true },
    });
    requireRule(
      current?.status === email.status && !current.incident.closedAt,
      "Email status changed; refresh the page before checking it again.",
    );
    await tx.certificateAlertEmail.update({
      where: { id },
      data: providerId
        ? {
            status: "ACCEPTED",
            providerId,
            acceptedAt: now,
            failure: null,
            leaseToken: null,
            leaseUntil: null,
          }
        : { status: "PENDING", nextAttemptAt: now, failure: null },
    });
    await audit(tx, actorId, "CERTIFICATE_EMAIL_RETRY", id, { reconciled: !!providerId });
  });
}
