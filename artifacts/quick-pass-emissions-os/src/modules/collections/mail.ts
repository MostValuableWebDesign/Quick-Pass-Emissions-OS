import { createHash } from "node:crypto";
import { Prisma, type DealerCollectionMail } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { currentScope } from "@/lib/tenancy/scope";
import { GMAIL_INBOX_ADDRESS } from "@/lib/email/gmail-address";
import { businessDate } from "@/lib/time";
import { id } from "@/lib/validation";
import { EmailSendError, sendTransactionalEmail } from "@/lib/email/owner-summary";
import { requireEnabledBusinessFeature } from "../business-features/policy";
import { readHourlyControl, hourlyAllowed } from "../automation/hourly-control";
import { audit, requireRule, type Tx } from "../phase4";
import { invoiceIssuerProfile, QUICK_PASS_BUSINESS_ID } from "../setup/branding";
import {
  automaticCollectionPaymentLinkReady,
  paymentLinkRequiredFailure,
} from "./payment-link-policy";
import {
  reviewerCancellationFailure,
  staleApprovalNoticeFailure,
  staleApprovalRetryLimitFailure,
  stalePreviewRetryAlreadyUsed,
} from "./cancellation-policy";
import { invoiceSnapshotSchema } from "../finance/invoice-document";
import { createInvoicePdf } from "../finance/invoice-pdf";
import { editCollections, readCollections, stagesIn } from "./accounts";
import { collectionBalances, collectionPolicy } from "./ledger";
import {
  collectionInvoicePdfAttachmentName,
  collectionInvoicePdfAttachmentNames,
  collectionMessage,
  createCollectionStatementPdf,
  shouldAttachCollectionInvoicePdf,
} from "./documents";
import {
  connectCollectionApprovalMailbox,
  findCollectionApprovalReply,
  type CollectionApprovalReply,
} from "./approval-gmail";
import { CollectionGmailError, sendCollectionGmailEmail } from "./collection-gmail";
import { collectionMailRecipient, emailAddress } from "./recipient";
import {
  collectionPaused,
  currentStage,
  signedDays,
  stageNames,
  type StageName,
  type StageReceipt,
} from "./rules";

const retryWindow = 23 * 3_600_000;
const maxAttempts = 5;
const gmailNoticeReviewPrefix = "GMAIL_REVIEW_REQUIRED:";
const gmailNoticeProgressPrefix = "GMAIL_NOTICE_IN_PROGRESS:";

export function collectionSender() {
  const key = process.env.COLLECTIONS_RESEND_API_KEY?.trim();
  const from = z.email().safeParse(process.env.COLLECTIONS_FROM_EMAIL?.trim());
  return key && from.success ? { key, from: from.data } : null;
}

type CollectionTransport =
  | {
      kind: "gmail";
      from: string;
      connectors: Awaited<ReturnType<typeof connectCollectionApprovalMailbox>>;
    }
  | { kind: "resend"; from: string; key: string };

async function collectionTransport(): Promise<CollectionTransport | null> {
  const scope = await currentScope();
  if (scope.businessId === QUICK_PASS_BUSINESS_ID) {
    try {
      return {
        kind: "gmail",
        from: GMAIL_INBOX_ADDRESS,
        connectors: await connectCollectionApprovalMailbox(),
      };
    } catch {
      return null;
    }
  }
  const sender = collectionSender();
  return sender ? { kind: "resend", ...sender } : null;
}

/** Quick Pass uses its verified Gmail mailbox; other businesses retain Resend. */
export async function collectionSenderReady() {
  return !!(await collectionTransport());
}

function paymentOrigin() {
  try {
    const url = new URL(process.env.COLLECTIONS_APP_URL ?? "");
    if (url.protocol === "https:" && url.href === `${url.origin}/`) return url.origin;
  } catch {
    // An original invoice is attached when there is no configured payment-link origin.
  }
  return null;
}

function approvalAppOrigin() {
  try {
    const url = new URL(process.env.COLLECTIONS_APP_URL ?? "");
    if (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === "/"
    )
      return url.origin;
  } catch {
    /* Approval links require the configured public HTTPS app origin. */
  }
  return null;
}

export function collectionApprovalAppUrlReady() {
  return !!approvalAppOrigin();
}

const payloadSchema = z.object({
  fromEmail: z.string(),
  toEmail: z.string(),
  replyTo: z.string().optional(),
  subject: z.string(),
  text: z.string(),
  html: z.string(),
  attachments: z.array(z.object({ filename: z.string(), content: z.string() })),
  fingerprint: z.string(),
});

async function buildCommunication(
  tx: Tx,
  input: {
    dealershipId: string;
    invoiceIds?: string[];
    stage?: StageName;
    kind: "AUTO" | "REMINDER" | "STATEMENT";
    now: Date;
  },
) {
  const { row, policy } = await collectionPolicy(tx);
  const today = businessDate(input.now, policy.timeZone);
  const dealer = await tx.dealership.findUnique({
    where: { id: input.dealershipId },
    include: {
      collectionAccount: true,
      contacts: { where: { active: true }, orderBy: { createdAt: "asc" } },
    },
  });
  requireRule(dealer, "Dealership not found.");
  const recipient = collectionMailRecipient(dealer.contacts, dealer.email);
  const issuer = await invoiceIssuerProfile();
  // A confirmed receipt already in the ledger suppresses outreach even around
  // midnight when the finance and collections calendars are on different dates.
  const all = await collectionBalances(tx, today, dealer.id, null);
  const stageApplies = (dueDate: string) => {
    if (input.kind !== "REMINDER" || !input.stage) return true;
    const age = signedDays(dueDate, today);
    return input.stage === "UPCOMING" ? age < 0 : input.stage === "DUE" ? age === 0 : age > 0;
  };
  const invoices = all.filter(
    (invoice) =>
      invoice.state === "SENT" &&
      stageApplies(invoice.dueDate) &&
      (!input.invoiceIds?.length || input.invoiceIds.includes(invoice.id)) &&
      (input.kind !== "AUTO" || !invoice.paused),
  );
  const maySend =
    input.kind !== "AUTO" ||
    (dealer.active && row?.enabled && !collectionPaused(dealer.collectionAccount, today));
  const activeStage = (invoiceId: string) => {
    const invoice = invoices.find((record) => record.id === invoiceId);
    return invoice && row?.enabledAt
      ? currentStage(policy, invoice.dueDate, today, row.enabledAt)
      : null;
  };
  const documents = await tx.dealerInvoice.findMany({
    where: { id: { in: invoices.map((item) => item.id) } },
    include: { lines: { orderBy: [{ date: "asc" }, { id: "asc" }] }, stripePaymentLink: true },
    orderBy: { id: "asc" },
  });
  const origin = paymentOrigin();
  const linked = invoices.map((invoice) => {
    const document = documents.find((record) => record.id === invoice.id);
    const token = document?.stripePaymentToken;
    return {
      ...invoice,
      paymentUrl:
        origin &&
        token &&
        /^[a-f0-9-]{72}$/.test(token) &&
        !document?.archivedAt &&
        !document?.stripePaymentLink?.retireRequested &&
        document?.stripePaymentLink?.state !== "REVIEW"
          ? `${origin}/api/invoices/pay/${token}`
          : undefined,
    };
  });
  const business = await tx.business.findFirst({ select: { contactEmail: true } });
  const replyTo = emailAddress(business?.contactEmail);
  const message = collectionMessage({
    issuer,
    dealership: dealer.name,
    policy,
    invoices: linked,
    stage: input.stage,
  });
  const signature = createHash("sha256")
    .update(
      JSON.stringify({
        recipient,
        replyTo,
        issuer,
        message,
        invoices: linked,
        versions: documents.map(({ id, version }) => [id, version]),
      }),
    )
    .digest("hex");
  return {
    recipient,
    replyTo,
    issuer,
    today,
    dealer,
    maySend,
    invoices: linked,
    documents,
    message,
    signature,
    activeStage,
  };
}

function escapeHtml(input: string) {
  return input.replace(
    /[&<>"']/g,
    (value) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[value]!,
  );
}

async function attachmentsFor(
  data: Awaited<ReturnType<typeof buildCommunication>>,
  statement: boolean,
  includeLinkedInvoicePdfs = false,
) {
  const attachments: { filename: string; content: string }[] = [];
  if (statement || data.invoices.length > 1) {
    const pdf = await createCollectionStatementPdf({
      issuer: data.issuer,
      today: data.today,
      dealership: data.dealer.name,
      invoices: data.invoices,
    });
    attachments.push({
      filename: "Account-statement.pdf",
      content: Buffer.from(pdf).toString("base64"),
    });
  }
  if (statement) return attachments;
  for (const invoice of data.invoices) {
    if (!shouldAttachCollectionInvoicePdf(invoice, includeLinkedInvoicePdfs))
      continue;
    const document = data.documents.find((record) => record.id === invoice.id)!;
    const pdf = await createInvoicePdf({
      ...document,
      snapshot: invoiceSnapshotSchema.parse(document.snapshot),
      issuer: data.issuer,
      status: invoice.days > 0 ? "Overdue" : "Unpaid",
      demo: false,
      paidCents: invoice.paidCents,
      remainingCents: invoice.remainingCents,
    });
    attachments.push({
      filename: collectionInvoicePdfAttachmentName(invoice.number),
      content: Buffer.from(pdf).toString("base64"),
    });
    requireRule(
      attachments.reduce((total, item) => total + item.content.length, 0) < 24_000_000,
      "The attachments are too large. Send reminders for fewer invoices.",
    );
  }
  return attachments;
}

class CollectionApprovalAttachmentError extends Error {
  constructor() {
    super("The invoice PDF could not be generated. The approval email was not sent.");
    this.name = "CollectionApprovalAttachmentError";
  }
}

async function approvalAttachmentsFor(data: Awaited<ReturnType<typeof buildCommunication>>) {
  try {
    return await attachmentsFor(data, false, true);
  } catch {
    throw new CollectionApprovalAttachmentError();
  }
}

export async function previewCollectionMail(
  actorId: string,
  dealershipId: string,
  stage?: StageName,
  invoiceId?: string,
) {
  return readCollections(actorId, async (tx) => {
    const preview = await buildCommunication(tx, {
      dealershipId: id.parse(dealershipId),
      invoiceIds: invoiceId ? [id.parse(invoiceId)] : undefined,
      stage,
      kind: stage ? "REMINDER" : "STATEMENT",
      now: new Date(),
    });
    return {
      ...preview.message,
      recipient: preview.recipient,
      fingerprint: preview.signature,
      count: preview.invoices.length,
    };
  });
}

async function automaticApprovalPreview(tx: Tx, mail: DealerCollectionMail, now: Date) {
  const stages = stagesIn(mail.stages);
  const preview = await buildCommunication(tx, {
    dealershipId: mail.dealershipId,
    invoiceIds: mail.invoiceIds,
    stage: strongestStage(stages),
    kind: "AUTO",
    now,
  });
  const stagesCurrent = stages.every(
    (stage) =>
      preview.invoices.some((invoice) => invoice.id === stage.invoiceId) &&
      preview.activeStage(stage.invoiceId)?.name === stage.name,
  );
  const businessId = (await currentScope()).businessId;
  const paymentLinkReady = automaticCollectionPaymentLinkReady(
    businessId,
    preview.invoices,
  );
  const structurallyValid =
    preview.maySend &&
    !!preview.recipient &&
    preview.invoices.length > 0 &&
    stages.length > 0 &&
    stagesCurrent;
  return {
    mail,
    preview,
    attachmentNames: [
      ...(preview.invoices.length > 1 ? ["Account-statement.pdf"] : []),
      ...collectionInvoicePdfAttachmentNames(
        preview.invoices,
        businessId === QUICK_PASS_BUSINESS_ID,
      ),
    ],
    paymentLinkRequired: businessId === QUICK_PASS_BUSINESS_ID,
    paymentLinkReady,
    structurallyValid,
    valid: structurallyValid && paymentLinkReady,
  };
}

/** Only current business-wide owners/managers can inspect and authorize queued automatic mail. */
export async function collectionApprovalQueue(
  actorId: string,
  now = new Date(),
  mailId?: string,
  page = 1,
) {
  return readCollections(actorId, async (tx) => {
    const where = {
      kind: "AUTO",
      state: "AWAITING_APPROVAL",
      ...(mailId ? { id: mailId } : {}),
    };
    const total = await tx.dealerCollectionMail.count({ where });
    const pageSize = 20;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.max(1, Math.min(totalPages, page));
    const rows = await tx.dealerCollectionMail.findMany({
      where,
      include: { dealership: { select: { name: true } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      skip: (currentPage - 1) * pageSize,
      take: pageSize,
    });
    const queue = [];
    for (const mail of rows) {
      const {
        preview,
        valid,
        attachmentNames,
        paymentLinkRequired,
        paymentLinkReady,
      } = await automaticApprovalPreview(tx, mail, now);
      queue.push({
        id: mail.id,
        dealershipName: mail.dealership.name,
        createdAt: mail.createdAt,
        recipient: preview.recipient,
        subject: preview.message.subject,
        text: preview.message.text,
        attachments: attachmentNames,
        fingerprint: preview.signature,
        valid,
        paymentLinkRequired,
        paymentLinkReady,
        approvalNoticeAt: mail.approvalNoticeAt,
        approvalNoticeAttempts: mail.approvalNoticeAttempts,
        approvalNoticeFailure: mail.approvalNoticeFailure,
      });
    }
    return { items: queue, page: currentPage, pageSize, total, totalPages };
  });
}

export async function approveAutomaticCollectionMail(
  actorId: string,
  input: unknown,
  now = new Date(),
) {
  const value = z
    .object({
      mailId: z.string().min(1).max(100),
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .parse(input);
  requireRule(
    (await currentScope()).businessId !== QUICK_PASS_BUSINESS_ID,
    "Quick Pass automatic collection emails must be approved by replying YES to the approval email.",
  );
  requireRule(
    await collectionSenderReady(),
    "The collection email sender is not connected in this workspace.",
  );
  const approved = await editCollections(actorId, async (tx) => {
    const mail = await tx.dealerCollectionMail.findUnique({ where: { id: value.mailId } });
    requireRule(
      mail?.kind === "AUTO" && mail.state === "AWAITING_APPROVAL",
      "This automatic email is no longer waiting for approval.",
    );
    const authority = await validSender(tx, actorId);
    requireRule(authority, "You do not have permission to approve this email.");
    requireRule(
      hourlyAllowed(await readHourlyControl(tx), now),
      "Hourly automation is paused. Turn it on before approving an automatic email.",
    );
    const { preview, valid } = await automaticApprovalPreview(tx, mail, now);
    requireRule(
      valid && preview.signature === value.fingerprint,
      "The balance, recipient, or reminder changed. Review the updated email before approving it.",
    );
    const actor = await tx.user.findUniqueOrThrow({
      where: { id: actorId },
      select: { name: true },
    });
    const updated = await tx.dealerCollectionMail.update({
      where: { id: mail.id },
      data: {
        state: "APPROVED",
        approvedById: actorId,
        approvedByEmail: null,
        approvedAt: now,
        approvalFingerprint: value.fingerprint,
        approvalReplyDecision: null,
        approvalReplyMessageId: null,
        approvalReplyAt: null,
        payload: { confirmedFingerprint: value.fingerprint },
        invoiceSummary: invoiceSummary(preview.invoices),
        failure: null,
      },
    });
    await tx.auditLog.create({
      data: {
        actorId,
        action: "DEALER_COLLECTION_MAIL_APPROVED",
        entityId: mail.dealershipId,
        details: {
          communicationId: mail.id,
          invoiceIds: mail.invoiceIds,
          approverName: actor.name,
        },
      },
    });
    return updated;
  });
  const outcome = await processCollectionMail(approved.id, now, actorId);
  return { status: outcome };
}

export async function cancelAutomaticCollectionMail(actorId: string, mailIdInput: unknown) {
  const mailId = z.string().min(1).max(100).parse(mailIdInput);
  return editCollections(actorId, async (tx) => {
    const mail = await tx.dealerCollectionMail.findUnique({ where: { id: mailId } });
    requireRule(
      mail?.kind === "AUTO" && mail.state === "AWAITING_APPROVAL",
      "This automatic email is no longer waiting for approval.",
    );
    requireRule(await validSender(tx, actorId), "You do not have permission to cancel this email.");
    await tx.dealerCollectionMail.update({
      where: { id: mail.id },
      data: { state: "CANCELED", failure: reviewerCancellationFailure },
    });
    await tx.auditLog.create({
      data: {
        actorId,
        action: "DEALER_COLLECTION_MAIL_CANCELED",
        entityId: mail.dealershipId,
        details: { communicationId: mail.id, invoiceIds: mail.invoiceIds, kind: "AUTO" },
      },
    });
    return mail.businessId === QUICK_PASS_BUSINESS_ID
      ? "This email was canceled. If it is still eligible, the next hourly check may prepare a fresh approval."
      : "The automatic email was canceled and will not be sent.";
  });
}

/** Send one idempotent internal approval notice per waiting automatic email. */
export async function sendCollectionApprovalNotices(now = new Date()) {
  const sender = collectionSender();
  const origin = approvalAppOrigin();
  if (!sender || !origin) return { notified: 0, failed: 0, skipped: true };
  const [approvers, pending] = await Promise.all([
    db.user.findMany({
      where: {
        active: true,
        OR: [{ role: "OWNER" }, { role: "ADMIN", businessWideAccess: true }],
      },
      select: { id: true, email: true },
      orderBy: { id: "asc" },
    }),
    db.dealerCollectionMail.findMany({
      where: {
        kind: "AUTO",
        state: "AWAITING_APPROVAL",
        approvalNoticeAt: null,
        approvalNoticeAttempts: { lt: 5 },
      },
      include: { dealership: { select: { name: true } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 10,
    }),
  ]);
  const recipients = approvers
    .map(({ id, email }) => ({ id, email: emailAddress(email) }))
    .filter((entry): entry is { id: string; email: string } => !!entry.email);
  let notified = 0;
  let failed = 0;
  for (const mail of pending) {
    const claimed = await db.dealerCollectionMail.updateMany({
      where: {
        id: mail.id,
        state: "AWAITING_APPROVAL",
        approvalNoticeAt: null,
        approvalNoticeAttempts: mail.approvalNoticeAttempts,
      },
      data: {
        approvalNoticeAttempts: { increment: 1 },
        approvalNoticeFailure: null,
      },
    });
    if (!claimed.count) continue;
    let allAccepted = recipients.length > 0;
    const link = `${origin}/invoices/collections/approvals?mail=${encodeURIComponent(mail.id)}#approval-${encodeURIComponent(mail.id)}`;
    for (const recipient of recipients) {
      try {
        await sendTransactionalEmail(sender.key, {
          id: `collection-approval-${mail.id}-${recipient.id}`,
          idempotencyKey: `dealer-collection-approval/${mail.id}/${recipient.id}`,
          fromEmail: sender.from,
          toEmail: recipient.email,
          subject: `Approval needed: dealership collection email`,
          text: `An automatic collection email for ${mail.dealership.name} is waiting for review. Sign in to Quick Pass to review the exact message and approve or cancel it:\n\n${link}\n\nNo email has been sent to the dealership.`,
          html: `<p>An automatic collection email for <strong>${escapeHtml(mail.dealership.name)}</strong> is waiting for review.</p><p>Sign in to Quick Pass to review the exact message and approve or cancel it.</p><p><a href="${escapeHtml(link)}">Review collection email</a></p><p>No email has been sent to the dealership.</p>`,
        });
      } catch {
        allAccepted = false;
        break;
      }
    }
    const updated = await db.dealerCollectionMail.updateMany({
      where: {
        id: mail.id,
        state: "AWAITING_APPROVAL",
        approvalNoticeAt: null,
      },
      data: allAccepted
        ? { approvalNoticeAt: now, approvalNoticeFailure: null }
        : {
            approvalNoticeFailure: recipients.length
              ? mail.approvalNoticeAttempts + 1 >= 5
                ? "The approval notice was not confirmed after five attempts. Check the sender configuration."
                : "The approval email was not confirmed by the email provider; a later hourly run will retry."
              : "No active owner or business-wide manager has a valid email address.",
          },
    });
    if (updated.count && allAccepted) notified++;
    else if (updated.count && mail.approvalNoticeAttempts + 1 >= 5) failed++;
  }
  return { notified, failed, skipped: false };
}

async function recordCollectionEmailReply(
  mailId: string,
  reply: CollectionApprovalReply,
  now: Date,
) {
  return withFinanceLock(async (tx) => {
    const mail = await tx.dealerCollectionMail.findUnique({ where: { id: mailId } });
    if (!mail || mail.kind !== "AUTO" || mail.state !== "AWAITING_APPROVAL")
      return mail?.state ?? "MISSING";
    const { preview, valid, paymentLinkReady } = await automaticApprovalPreview(tx, mail, now);
    const fingerprintMatches =
      !!mail.approvalFingerprint && preview.signature === mail.approvalFingerprint;
    const noticePrecedesReply = mail.approvalNoticeAt
      ? reply.receivedAt >= mail.approvalNoticeAt
      : mail.approvalNoticeAttempts > 0;
    const approved = reply.decision === "YES" && valid && fingerprintMatches && noticePrecedesReply;
    const state = approved ? "APPROVED" : "CANCELED";
    const failure =
      reply.decision === "NO"
        ? "Canceled by the Quick Pass email approver."
        : reply.decision === "YES" && !paymentLinkReady
          ? paymentLinkRequiredFailure
          : approved
            ? null
            : "The balance, recipient, or reminder changed after the approval email. No dealership email was sent.";
    await tx.dealerCollectionMail.update({
      where: { id: mail.id },
      data: {
        state,
        approvedById: null,
        approvedByEmail: GMAIL_INBOX_ADDRESS,
        approvedAt: approved ? now : null,
        approvalReplyDecision: reply.decision,
        approvalReplyMessageId: reply.messageId,
        approvalReplyAt: reply.receivedAt,
        failure,
        ...(approved ? { invoiceSummary: invoiceSummary(preview.invoices) } : {}),
      },
    });
    await tx.auditLog.create({
      data: {
        actorId: null,
        action: approved
          ? "DEALER_COLLECTION_MAIL_APPROVED_BY_EMAIL"
          : reply.decision === "NO"
            ? "DEALER_COLLECTION_MAIL_CANCELED_BY_EMAIL"
            : "DEALER_COLLECTION_MAIL_REPLY_REJECTED",
        entityId: mail.dealershipId,
        details: {
          communicationId: mail.id,
          approvalMailbox: GMAIL_INBOX_ADDRESS,
          approvalReplyMessageId: reply.messageId,
          decision: reply.decision,
          fingerprintMatches,
          noticePrecedesReply,
        },
      },
    });
    return state;
  });
}

function quickPassApprovalNotice(
  mail: { id: string; dealership: { name: string } },
  prepared: Awaited<ReturnType<typeof automaticApprovalPreview>>["preview"],
  attachmentNames: string[],
  origin: string | null,
) {
  const marker = `QP-COLLECTION-APPROVAL-${mail.id}`;
  const dealerLabel =
    mail.dealership.name
      .replace(/[\r\n\t]+/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim()
      .slice(0, 120) || "dealership";
  const subject = `Approval needed: ${dealerLabel} [${marker}]`;
  const link = origin
    ? `${origin}/invoices/collections/approvals?mail=${encodeURIComponent(mail.id)}#approval-${encodeURIComponent(mail.id)}`
    : null;
  const details = [
    `To: ${prepared.recipient}`,
    `Subject: ${prepared.message.subject}`,
    `Attachments: ${attachmentNames.length ? attachmentNames.join(", ") : "None"}`,
    "",
    prepared.message.text,
  ].join("\n");
  const text = [
    `Review the proposed automatic collection email for ${mail.dealership.name}.`,
    "Reply to this email with exactly YES or NO as the first line of your reply.",
    "YES approves sending the message below to the dealership. NO declines this reminder stage. Replies are checked hourly.",
    "Cancel email in Quick Pass to cancel only this message; an eligible reminder may be prepared again on the next hourly check.",
    "No email has been sent to the dealership.",
    ...(link ? [`Review the message in Quick Pass: ${link}`] : []),
    "",
    details,
  ].join("\n\n");
  const html = `<p>Review the proposed automatic collection email for <strong>${escapeHtml(mail.dealership.name)}</strong>.</p><p>Reply with exactly <strong>YES</strong> or <strong>NO</strong> as the first line. Replies are checked hourly. YES approves this message; NO declines this reminder stage.</p><p>Cancel email in Quick Pass to cancel only this message. If the reminder remains eligible, the next hourly check may prepare a fresh approval.</p><p>No email has been sent to the dealership.</p>${link ? `<p><a href="${escapeHtml(link)}">Review the message in Quick Pass</a></p>` : ""}<hr><p><strong>To:</strong> ${escapeHtml(prepared.recipient ?? "")}<br><strong>Subject:</strong> ${escapeHtml(prepared.message.subject)}<br><strong>Attachments:</strong> ${escapeHtml(attachmentNames.join(", ") || "None")}</p><pre style="white-space:pre-wrap">${escapeHtml(prepared.message.text)}</pre>`;
  return { subject, text, html };
}

async function sendQuickPassCollectionApprovalNotices(
  now: Date,
  connectors: Awaited<ReturnType<typeof connectCollectionApprovalMailbox>>,
) {
  const staleProgressCutoff = new Date(now.getTime() - 10 * 60_000);
  const pending = await db.dealerCollectionMail.findMany({
    where: {
      kind: "AUTO",
      state: "AWAITING_APPROVAL",
      approvalNoticeAt: null,
      approvalNoticeAttempts: { lt: 5 },
      AND: [
        {
          OR: [
            { approvalNoticeFailure: null },
            { approvalNoticeFailure: { not: { startsWith: gmailNoticeReviewPrefix } } },
          ],
        },
        {
          OR: [
            { approvalNoticeFailure: null },
            { approvalNoticeFailure: { not: { startsWith: gmailNoticeProgressPrefix } } },
            {
              AND: [
                { approvalNoticeFailure: { startsWith: gmailNoticeProgressPrefix } },
                { updatedAt: { lt: staleProgressCutoff } },
              ],
            },
          ],
        },
      ],
    },
    include: { dealership: { select: { name: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 10,
  });
  let notified = 0;
  let failed = 0;
  const origin = approvalAppOrigin();
  for (const mail of pending) {
    const prepared = await withFinanceLock(async (tx) => {
      const current = await tx.dealerCollectionMail.findUnique({ where: { id: mail.id } });
      if (
        !current ||
        current.state !== "AWAITING_APPROVAL" ||
        current.approvalNoticeAt ||
        current.approvalNoticeAttempts >= 5
      )
        return null;
      const {
        preview,
        valid,
        attachmentNames,
        paymentLinkRequired,
        paymentLinkReady,
        structurallyValid,
      } = await automaticApprovalPreview(tx, current, now);
      if (paymentLinkRequired && !paymentLinkReady && structurallyValid) {
        await tx.dealerCollectionMail.update({
          where: { id: current.id },
          data: { approvalNoticeFailure: paymentLinkRequiredFailure },
        });
        return { blocked: true as const };
      }
      if (
        !valid ||
        (current.approvalFingerprint && current.approvalFingerprint !== preview.signature)
      ) {
        await tx.dealerCollectionMail.update({
          where: { id: current.id },
          data: {
            state: "CANCELED",
            failure: stalePreviewRetryAlreadyUsed(current.requestKey)
              ? staleApprovalRetryLimitFailure
              : `${staleApprovalNoticeFailure} A fresh approval will be prepared at the next hourly check.`,
          },
        });
        return null;
      }
      const claimed = await tx.dealerCollectionMail.updateMany({
        where: {
          id: current.id,
          state: "AWAITING_APPROVAL",
          approvalNoticeAt: null,
          approvalNoticeAttempts: current.approvalNoticeAttempts,
        },
        data: {
          approvalFingerprint: current.approvalFingerprint ?? preview.signature,
          approvalNoticeAttempts: { increment: 1 },
          approvalNoticeFailure: `${gmailNoticeProgressPrefix} Checking Gmail Sent and sending the notice.`,
        },
      });
      return claimed.count
        ? {
            blocked: false as const,
            preview,
            attachmentNames,
            attempts: current.approvalNoticeAttempts + 1,
          }
        : null;
    });
    if (!prepared || prepared.blocked) continue;

    const notice = quickPassApprovalNotice(
      mail,
      prepared.preview,
      prepared.attachmentNames,
      origin,
    );
    try {
      const attachments = await approvalAttachmentsFor(prepared.preview);
      await sendCollectionGmailEmail(connectors, {
        id: mail.id,
        purpose: "approval",
        toEmail: GMAIL_INBOX_ADDRESS,
        replyTo: GMAIL_INBOX_ADDRESS,
        subject: notice.subject,
        text: notice.text,
        html: notice.html,
        attachments,
        firstAttemptAt: mail.createdAt,
      });
      const updated = await db.dealerCollectionMail.updateMany({
        where: { id: mail.id, state: "AWAITING_APPROVAL", approvalNoticeAt: null },
        data: { approvalNoticeAt: now, approvalNoticeFailure: null },
      });
      if (updated.count) notified++;
    } catch (error) {
      const reviewRequired =
        error instanceof CollectionGmailError && error.disposition === "REVIEW";
      const failure =
        error instanceof CollectionGmailError
          ? error.message
          : error instanceof CollectionApprovalAttachmentError
            ? error.message
            : "Gmail did not confirm the approval email. Check Gmail Sent before retrying.";
      const updated = await db.dealerCollectionMail.updateMany({
        where: { id: mail.id, state: "AWAITING_APPROVAL", approvalNoticeAt: null },
        data: {
          approvalNoticeFailure: reviewRequired
            ? `${gmailNoticeReviewPrefix} ${failure}`
            : prepared.attempts >= 5
              ? `The approval email was not confirmed after five attempts. ${failure}`
              : failure,
        },
      });
      if (updated.count && (reviewRequired || prepared.attempts >= 5)) failed++;
    }
  }
  return { notified, failed, skipped: false };
}

export function collectionApprovalNoticeNeedsReview(failure: string | null | undefined) {
  return !!failure?.startsWith(gmailNoticeReviewPrefix);
}

export function collectionApprovalNoticeInProgress(failure: string | null | undefined) {
  return !!failure?.startsWith(gmailNoticeProgressPrefix);
}

export function collectionApprovalNoticeFailureText(failure: string | null | undefined) {
  if (collectionApprovalNoticeInProgress(failure))
    return "The app is checking Gmail Sent and processing this approval notice.";
  return failure?.replace(new RegExp(`^${gmailNoticeReviewPrefix}\\s*`), "") ?? "";
}

/** Manually retry a Gmail approval notice only after an authorized user checks Gmail Sent. */
export async function retryQuickPassCollectionApprovalNotice(
  actorId: string,
  mailIdInput: unknown,
  now = new Date(),
) {
  const mailId = z.string().min(1).max(100).parse(mailIdInput);
  const scope = await currentScope();
  requireRule(
    scope.businessId === QUICK_PASS_BUSINESS_ID,
    "Quick Pass approval notices cannot be retried from another workspace.",
  );
  const prepared = await editCollections(actorId, async (tx) => {
    const mail = await tx.dealerCollectionMail.findUnique({
      where: { id: mailId },
      include: { dealership: { select: { name: true } } },
    });
    requireRule(
      mail?.kind === "AUTO" &&
        mail.state === "AWAITING_APPROVAL" &&
        !mail.approvalNoticeAt &&
        collectionApprovalNoticeNeedsReview(mail.approvalNoticeFailure),
      "This approval notice is no longer waiting for a safe retry.",
    );
    requireRule(await validSender(tx, actorId), "You do not have permission to retry this notice.");
    const preview = await automaticApprovalPreview(tx, mail, now);
    requireRule(
      preview.valid &&
        !!mail.approvalFingerprint &&
        mail.approvalFingerprint === preview.preview.signature,
      "The proposed email changed. Review the updated approval before trying again.",
    );
    const claimed = await tx.dealerCollectionMail.updateMany({
      where: {
        id: mail.id,
        state: "AWAITING_APPROVAL",
        approvalNoticeAt: null,
        approvalNoticeFailure: mail.approvalNoticeFailure,
      },
      data: {
        approvalNoticeAttempts: { increment: 1 },
        approvalNoticeFailure: `${gmailNoticeProgressPrefix} Checking Gmail Sent and sending the notice.`,
      },
    });
    requireRule(claimed.count === 1, "Another process is already checking this approval notice.");
    return {
      mail,
      notice: quickPassApprovalNotice(
        mail,
        preview.preview,
        preview.attachmentNames,
        approvalAppOrigin(),
      ),
      preview: preview.preview,
    };
  });

  try {
    const connectors = await connectCollectionApprovalMailbox();
    const attachments = await approvalAttachmentsFor(prepared.preview);
    await sendCollectionGmailEmail(connectors, {
      id: prepared.mail.id,
      purpose: "approval",
      toEmail: GMAIL_INBOX_ADDRESS,
      replyTo: GMAIL_INBOX_ADDRESS,
      ...prepared.notice,
      attachments,
      firstAttemptAt: prepared.mail.createdAt,
    });
    await editCollections(actorId, async (tx) => {
      await tx.dealerCollectionMail.updateMany({
        where: { id: prepared.mail.id, state: "AWAITING_APPROVAL", approvalNoticeAt: null },
        data: { approvalNoticeAt: now, approvalNoticeFailure: null },
      });
      await audit(
        tx,
        actorId,
        "DEALER_COLLECTION_APPROVAL_NOTICE_RECONCILED",
        prepared.mail.dealershipId,
        {
          communicationId: prepared.mail.id,
        },
      );
    });
    return "The approval email was found in Gmail Sent or accepted by Gmail.";
  } catch (error) {
    const reviewRequired = error instanceof CollectionGmailError && error.disposition === "REVIEW";
    const failure =
      error instanceof CollectionGmailError
        ? error.message
        : error instanceof CollectionApprovalAttachmentError
          ? error.message
          : "Gmail could not verify the approval email. Check the connection and Gmail Sent.";
    await editCollections(actorId, async (tx) => {
      await tx.dealerCollectionMail.updateMany({
        where: { id: prepared.mail.id, state: "AWAITING_APPROVAL", approvalNoticeAt: null },
        data: {
          approvalNoticeFailure: reviewRequired ? `${gmailNoticeReviewPrefix} ${failure}` : failure,
        },
      });
    });
    throw new Error(failure);
  }
}

/** Quick Pass mailbox replies are accepted only inside Quick Pass business scope. */
export async function runQuickPassCollectionApprovals(now = new Date()) {
  const scope = await currentScope();
  if (scope.businessId !== QUICK_PASS_BUSINESS_ID)
    throw new Error("Quick Pass email approvals cannot run outside the Quick Pass workspace.");
  const pending = await db.dealerCollectionMail.findMany({
    where: { kind: "AUTO", state: "AWAITING_APPROVAL" },
    select: { id: true, createdAt: true, approvalNoticeAt: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 10,
  });
  if (!pending.length) return { notified: 0, failed: 0, skipped: false };
  let connectors: Awaited<ReturnType<typeof connectCollectionApprovalMailbox>>;
  try {
    connectors = await connectCollectionApprovalMailbox();
    for (const mail of pending) {
      const reply = await findCollectionApprovalReply(connectors, mail.id, mail.createdAt, now);
      if (reply) await recordCollectionEmailReply(mail.id, reply, now);
      else if (mail.approvalNoticeAt)
        await cancelApprovalNoticeWithoutPaymentLink(mail.id, mail.approvalNoticeAt, now);
    }
  } catch {
    await db.dealerCollectionMail.updateMany({
      where: { kind: "AUTO", state: "AWAITING_APPROVAL" },
      data: {
        approvalNoticeFailure:
          "The Quick Pass Gmail connection is unavailable. Connect qpemissions@gmail.com to receive and process email replies.",
      },
    });
    return { notified: 0, failed: 1, skipped: false };
  }
  return sendQuickPassCollectionApprovalNotices(now, connectors);
}

async function cancelApprovalNoticeWithoutPaymentLink(
  mailId: string,
  approvalNoticeAt: Date,
  now: Date,
) {
  return withFinanceLock(async (tx) => {
    const mail = await tx.dealerCollectionMail.findUnique({ where: { id: mailId } });
    if (
      !mail ||
      mail.kind !== "AUTO" ||
      mail.state !== "AWAITING_APPROVAL" ||
      !mail.approvalNoticeAt ||
      mail.approvalNoticeAt.getTime() !== approvalNoticeAt.getTime()
    )
      return false;
    const { paymentLinkRequired, paymentLinkReady } = await automaticApprovalPreview(
      tx,
      mail,
      now,
    );
    if (!paymentLinkRequired || paymentLinkReady) return false;
    const canceled = await tx.dealerCollectionMail.updateMany({
      where: {
        id: mail.id,
        state: "AWAITING_APPROVAL",
        approvalNoticeAt,
      },
      data: { state: "CANCELED", failure: paymentLinkRequiredFailure },
    });
    if (!canceled.count) return false;
    await tx.auditLog.create({
      data: {
        actorId: null,
        action: "DEALER_COLLECTION_MAIL_BLOCKED_NO_PAYMENT_LINK",
        entityId: mail.dealershipId,
        details: { communicationId: mail.id },
      },
    });
    return true;
  });
}

export async function reserveCollectionMail(actorId: string, input: unknown, now = new Date()) {
  const value = z
    .object({
      dealershipId: id,
      invoiceId: id.optional(),
      stage: z.enum(stageNames).optional(),
      request: z.uuid(),
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .parse(input);
  requireRule(
    await collectionSenderReady(),
    "The collection email sender is not connected in this workspace.",
  );
  return editCollections(actorId, async (tx) => {
    const { businessId, policy } = await collectionPolicy(tx);
    const requestKey = `manual:${value.request}`;
    const existing = await tx.dealerCollectionMail.findUnique({
      where: { businessId_requestKey: { businessId, requestKey } },
    });
    if (existing) {
      requireRule(
        existing.actorId === actorId && existing.dealershipId === value.dealershipId,
        "This confirmation has already been used.",
      );
      return existing;
    }
    const kind = value.stage ? "REMINDER" : "STATEMENT";
    const preview = await buildCommunication(tx, {
      ...value,
      invoiceIds: value.invoiceId ? [value.invoiceId] : undefined,
      kind,
      now,
    });
    requireRule(
      preview.invoices.length && preview.recipient,
      "Choose an outstanding sent invoice and configure a billing email.",
    );
    requireRule(
      preview.signature === value.fingerprint,
      "The recipient or invoice changed. Open a new preview before sending.",
    );
    const actor = await tx.user.findUniqueOrThrow({
      where: { id: actorId },
      select: { name: true },
    });
    const selectedStage = policy.stages.find((entry) => entry.name === value.stage);
    const stages = selectedStage
      ? preview.invoices.map(({ id, dueDate }) => ({
          invoiceId: id,
          dueDate,
          name: selectedStage.name,
          days: selectedStage.days,
        }))
      : [];
    const record = await tx.dealerCollectionMail.create({
      data: {
        businessId,
        dealershipId: value.dealershipId,
        kind,
        requestKey,
        actorId,
        actorName: actor.name,
        invoiceIds: preview.invoices.map((invoice) => invoice.id),
        stages,
        invoiceSummary: invoiceSummary(preview.invoices),
        payload: { confirmedFingerprint: value.fingerprint },
      },
    });
    await audit(tx, actorId, "DEALER_COLLECTION_MAIL_REQUESTED", value.dealershipId, {
      communicationId: record.id,
      kind,
      invoiceIds: record.invoiceIds,
    });
    return record;
  });
}

function invoiceSummary(invoices: Awaited<ReturnType<typeof collectionBalances>>) {
  return invoices.map(
    ({ id, number, issueDate, dueDate, totalCents, paidCents, remainingCents, days }) => ({
      id,
      number,
      issueDate,
      dueDate,
      totalCents,
      paidCents,
      remainingCents,
      days,
    }),
  );
}

async function withFinanceLock<T>(work: (tx: Tx) => Promise<T>) {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183504)`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183505)`;
      await requireEnabledBusinessFeature(tx, "dealershipBilling");
      return work(tx);
    },
    { maxWait: 10_000, timeout: 30_000 },
  );
}

async function validSender(tx: Tx, actorId: string) {
  const actor = await tx.user.findUnique({
    where: { id: actorId },
    select: { role: true, active: true, businessWideAccess: true },
  });
  return (
    actor?.active &&
    (actor.role === "OWNER" || (actor.role === "ADMIN" && actor.businessWideAccess))
  );
}

async function validCollectionApproval(tx: Tx, mail: DealerCollectionMail) {
  if (mail.approvedById && mail.approvedAt) return validSender(tx, mail.approvedById);
  return (
    mail.approvedByEmail?.toLowerCase() === GMAIL_INBOX_ADDRESS &&
    mail.approvedAt !== null &&
    mail.approvalReplyDecision === "YES" &&
    !!mail.approvalReplyMessageId &&
    !!mail.approvalReplyAt
  );
}

function mailKind(kind: string): "AUTO" | "REMINDER" | "STATEMENT" {
  return kind === "AUTO" || kind === "REMINDER" ? kind : "STATEMENT";
}

function strongestStage(stages: StageReceipt[]) {
  return [...stages].sort((a, b) => b.days - a.days)[0]?.name;
}

/** Freeze the exact payload before the first provider call. A restart uses the same idempotency key. */
export async function processCollectionMail(
  mailId: string,
  now = new Date(),
  actorId?: string,
  reviewRetryConfirmed = false,
) {
  const quickPassBusiness =
    (await currentScope()).businessId === QUICK_PASS_BUSINESS_ID;
  const sender = await collectionTransport();
  if (!sender) return "UNAVAILABLE";
  const prepared = await withFinanceLock(async (tx) => {
    const mail = await tx.dealerCollectionMail.findUnique({ where: { id: mailId } });
    if (!mail) return null;
    if (actorId)
      requireRule(
        await validSender(tx, actorId),
        "You don’t have permission to send collections email.",
      );
    const allowedState =
      mail.kind === "AUTO"
        ? ["APPROVED", "RETRY", "SENDING"].includes(mail.state) ||
          (mail.state === "REVIEW" && reviewRetryConfirmed)
        : ["PENDING", "RETRY", "SENDING"].includes(mail.state) ||
          (mail.state === "REVIEW" && reviewRetryConfirmed);
    if (!allowedState) return mail;
    if (mail.state === "REVIEW" && sender.kind !== "gmail") return mail;
    if (mail.kind === "AUTO" && !hourlyAllowed(await readHourlyControl(tx), now)) return null;
    if (mail.state === "SENDING") {
      if (mail.updatedAt.getTime() > Date.now() - 60_000) return null;
      if (sender.kind === "gmail") {
        return tx.dealerCollectionMail.update({
          where: { id: mail.id },
          data: {
            state: "REVIEW",
            failure: "Gmail may have sent this message. Check Gmail Sent before retrying.",
          },
        });
      }
    }
    const close = (state: string, failure: string) =>
      tx.dealerCollectionMail.update({
        where: { id: mail.id },
        data: { state, failure, payload: Prisma.DbNull },
      });
    if (mail.kind === "AUTO" && !(await validCollectionApproval(tx, mail)))
      return close("CANCELED", "The approving user is no longer authorized.");
    if (mail.firstAttemptAt && now.getTime() - mail.firstAttemptAt.getTime() >= retryWindow)
      return close(
        "REVIEW",
        "Provider retry window expired. Check the provider’s activity before sending a new copy.",
      );
    const stages = stagesIn(mail.stages);
    const current = await buildCommunication(tx, {
      ...mail,
      stage: strongestStage(stages),
      kind: mailKind(mail.kind),
      now,
    });
    if (
      mail.kind === "AUTO" &&
      quickPassBusiness &&
      !automaticCollectionPaymentLinkReady(QUICK_PASS_BUSINESS_ID, current.invoices)
    )
      return close("CANCELED", paymentLinkRequiredFailure);
    if (!current.recipient && current.maySend && current.invoices.length)
      return close(
        mail.firstAttemptAt ? "REVIEW" : "FAILED",
        "Add an active billing email before sending reminders.",
      );
    if (!current.maySend || !current.invoices.length)
      return close(
        mail.firstAttemptAt ? "REVIEW" : "CANCELED",
        "The account was paused, has no balance, or its billing email is no longer available.",
      );
    if (
      mail.kind === "AUTO" &&
      stages.some(
        (stage) =>
          !current.invoices.some(
            (invoice) =>
              invoice.id === stage.invoiceId &&
              invoice.dueDate === stage.dueDate &&
              current.activeStage(invoice.id)?.name === stage.name,
          ),
      )
    )
      return close(
        mail.firstAttemptAt ? "REVIEW" : "CANCELED",
        "An invoice associated with this reminder changed.",
      );
    if (
      mail.kind === "AUTO" &&
      mail.approvalFingerprint &&
      current.signature !== mail.approvalFingerprint
    )
      return close(
        mail.firstAttemptAt ? "REVIEW" : "CANCELED",
        "The balance, recipient, or reminder changed after approval. No dealership email was sent.",
      );
    const frozen = payloadSchema.safeParse(mail.payload);
    const confirmed = z.object({ confirmedFingerprint: z.string() }).safeParse(mail.payload);
    if (
      (frozen.success &&
        (current.signature !== frozen.data.fingerprint || sender.from !== frozen.data.fromEmail)) ||
      (confirmed.success && current.signature !== confirmed.data.confirmedFingerprint)
    )
      return close(
        mail.firstAttemptAt ? "REVIEW" : "CANCELED",
        "The invoice, template or billing recipient changed. Generate a new preview after reviewing prior provider activity.",
      );
    let payload;
    try {
      payload = frozen.success
        ? frozen.data
        : {
            ...current.message,
            fingerprint: current.signature,
            html: `<div style="white-space:pre-wrap">${escapeHtml(current.message.text)}</div>`,
            fromEmail: sender.from,
            toEmail: current.recipient,
            replyTo: current.replyTo,
            attachments: await attachmentsFor(
              current,
              mail.kind === "STATEMENT",
              quickPassBusiness,
            ),
          };
    } catch {
      return close(
        "FAILED",
        "Could not generate the invoice attachments. Check invoice details or send a smaller selection.",
      );
    }
    const portable = JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonValue;
    return tx.dealerCollectionMail.update({
      where: { id: mail.id },
      data: {
        state: "SENDING",
        payload: portable,
        invoiceSummary: invoiceSummary(current.invoices),
        firstAttemptAt: mail.firstAttemptAt ?? now,
        attempts: { increment: 1 },
        failure: null,
      },
    });
  });
  if (!prepared || prepared.state !== "SENDING") return prepared?.state ?? "SKIPPED";

  return withFinanceLock(async (tx) => {
    const mail = await tx.dealerCollectionMail.findUniqueOrThrow({ where: { id: prepared.id } });
    if (mail.state !== "SENDING" || mail.attempts !== prepared.attempts) return mail.state;
    const payload = payloadSchema.parse(mail.payload);
    const current = await buildCommunication(tx, {
      ...mail,
      stage: strongestStage(stagesIn(mail.stages)),
      kind: mailKind(mail.kind),
      now,
    });
    const automaticPaused =
      mail.kind === "AUTO" && !hourlyAllowed(await readHourlyControl(tx), now);
    const missingManualAuthority = mail.actorId
      ? !(await validSender(tx, mail.actorId))
      : mail.kind !== "AUTO";
    const missingApprovalAuthority =
      mail.kind === "AUTO" && !(await validCollectionApproval(tx, mail));
    const outdatedStage =
      mail.kind === "AUTO" &&
      stagesIn(mail.stages).some(
        (stage) => current.activeStage(stage.invoiceId)?.name !== stage.name,
      );
    if (
      automaticPaused ||
      missingManualAuthority ||
      missingApprovalAuthority ||
      outdatedStage ||
      !current.maySend ||
      current.signature !== payload.fingerprint
    ) {
      const state = mail.attempts > 1 ? "REVIEW" : "CANCELED";
      await tx.dealerCollectionMail.update({
        where: { id: mail.id },
        data: {
          state,
          failure: "The balance, recipient, or schedule changed before sending.",
          payload: Prisma.DbNull,
        },
      });
      return state;
    }
    let providerId: string;
    try {
      providerId =
        sender.kind === "gmail"
          ? await sendCollectionGmailEmail(sender.connectors, {
              ...payload,
              id: mail.id,
              purpose: "delivery",
              firstAttemptAt: mail.firstAttemptAt ?? now,
            })
          : await sendTransactionalEmail(sender.key, {
              ...payload,
              id: mail.id,
              idempotencyKey: `dealer-collections/${mail.id}`,
            });
    } catch (error) {
      if (error instanceof CollectionGmailError) {
        const state =
          error.disposition === "FAILED"
            ? "FAILED"
            : error.disposition === "REVIEW"
              ? "REVIEW"
              : mail.attempts < maxAttempts
                ? "RETRY"
                : "REVIEW";
        await tx.dealerCollectionMail.update({
          where: { id: mail.id },
          data: {
            state,
            failure: error.message,
            ...(state === "FAILED" ? { payload: Prisma.DbNull } : {}),
          },
        });
        return state;
      }
      const canRetry = !(error instanceof EmailSendError) || error.retryable;
      const state = canRetry ? (mail.attempts < maxAttempts ? "RETRY" : "REVIEW") : "FAILED";
      await tx.dealerCollectionMail.update({
        where: { id: mail.id },
        data: {
          state,
          failure: canRetry
            ? "Provider acceptance could not be confirmed. Check the provider if reviews are required."
            : "Provider rejected this email. Check the sender and billing recipient.",
          ...(state === "RETRY" ? {} : { payload: Prisma.DbNull }),
        },
      });
      return state;
    }
    await tx.dealerCollectionMail.update({
      where: { id: mail.id },
      data: { state: "ACCEPTED", providerId, acceptedAt: now, payload: Prisma.DbNull },
    });
    await tx.auditLog.create({
      data: {
        actorId: mail.approvedById ?? mail.actorId,
        action: "DEALER_COLLECTION_MAIL_ACCEPTED",
        entityId: mail.dealershipId,
        details: {
          communicationId: mail.id,
          invoiceIds: mail.invoiceIds,
          kind: mail.kind,
          balances: current.invoices.map(({ id, remainingCents }) => ({ id, remainingCents })),
        },
      },
    });
    return "ACCEPTED";
  });
}

export function communicationStatus(mail: Pick<DealerCollectionMail, "state">) {
  const labels: Record<string, string> = {
    APPROVED: "Approved · queued to send",
    AWAITING_APPROVAL: "Waiting for owner approval",
    ACCEPTED: "Accepted by email provider",
    CANCELED: "Canceled before sending",
    FAILED: "Failed",
    RETRY: "Retry pending",
    SENDING: "Sending",
    PENDING: "Queued",
    REVIEW: "Needs review",
  };
  return labels[mail.state] ?? mail.state;
}
