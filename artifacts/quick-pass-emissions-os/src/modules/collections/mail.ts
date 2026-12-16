import { createHash } from "node:crypto";
import { Prisma, type DealerCollectionMail } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { businessDate } from "@/lib/time";
import { id } from "@/lib/validation";
import { EmailSendError, sendTransactionalEmail } from "@/lib/email/owner-summary";
import { requireEnabledBusinessFeature } from "../business-features/policy";
import { readHourlyControl, hourlyAllowed } from "../automation/hourly-control";
import { audit, requireRule, type Tx } from "../phase4";
import { invoiceIssuerProfile } from "../setup/branding";
import { invoiceSnapshotSchema } from "../finance/invoice-document";
import { createInvoicePdf } from "../finance/invoice-pdf";
import { editCollections, readCollections, stagesIn } from "./accounts";
import { collectionBalances, collectionPolicy } from "./ledger";
import { collectionMessage, createCollectionStatementPdf } from "./documents";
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

export function collectionSender() {
  const key = process.env.COLLECTIONS_RESEND_API_KEY?.trim();
  const from = z.email().safeParse(process.env.COLLECTIONS_FROM_EMAIL?.trim());
  return key && from.success ? { key, from: from.data } : null;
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

export function collectionApprovalEmailReady() {
  return !!collectionSender() && !!approvalAppOrigin();
}

export function collectionApprovalAppUrlReady() {
  return !!approvalAppOrigin();
}

function emailAddress(value: string | null | undefined) {
  const result = z.email().max(254).safeParse(value?.trim().toLowerCase());
  return result.success ? result.data : undefined;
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
      contacts: { where: { active: true }, orderBy: { id: "asc" } },
    },
  });
  requireRule(dealer, "Dealership not found.");
  const recipient =
    dealer.contacts
      .filter((entry) => /billing|invoice|account/i.test(entry.purpose))
      .map((entry) => emailAddress(entry.email))
      .find(Boolean) ?? emailAddress(dealer.email);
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
    if (invoice.paymentUrl) continue;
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
      filename: `Invoice-${invoice.number.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`,
      content: Buffer.from(pdf).toString("base64"),
    });
    requireRule(
      attachments.reduce((total, item) => total + item.content.length, 0) < 24_000_000,
      "The attachments are too large. Send reminders for fewer invoices.",
    );
  }
  return attachments;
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
  return {
    mail,
    preview,
    attachmentNames: [
      ...(preview.invoices.length > 1 ? ["Account-statement.pdf"] : []),
      ...preview.invoices.flatMap((invoice) =>
        invoice.paymentUrl ? [] : [`Invoice-${invoice.number.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`],
      ),
    ],
    valid:
      preview.maySend &&
      !!preview.recipient &&
      preview.invoices.length > 0 &&
      stages.length > 0 &&
      stagesCurrent,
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
      const { preview, valid, attachmentNames } = await automaticApprovalPreview(tx, mail, now);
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
    collectionSender(),
    "Collections email is not configured. Ask the deployment operator to set up the sender.",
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
        approvedAt: now,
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
      data: { state: "CANCELED", failure: "Canceled by an authorized reviewer." },
    });
    await tx.auditLog.create({
      data: {
        actorId,
        action: "DEALER_COLLECTION_MAIL_CANCELED",
        entityId: mail.dealershipId,
        details: { communicationId: mail.id, invoiceIds: mail.invoiceIds, kind: "AUTO" },
      },
    });
    return "The automatic email was canceled and will not be sent.";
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
    collectionSender(),
    "Collections email is not configured. Ask the deployment operator to set up the sender.",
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

function mailKind(kind: string): "AUTO" | "REMINDER" | "STATEMENT" {
  return kind === "AUTO" || kind === "REMINDER" ? kind : "STATEMENT";
}

function strongestStage(stages: StageReceipt[]) {
  return [...stages].sort((a, b) => b.days - a.days)[0]?.name;
}

/** Freeze the exact payload before the first provider call. A restart uses the same idempotency key. */
export async function processCollectionMail(mailId: string, now = new Date(), actorId?: string) {
  const sender = collectionSender();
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
        ? ["APPROVED", "RETRY", "SENDING"].includes(mail.state)
        : ["PENDING", "RETRY", "SENDING"].includes(mail.state);
    if (!allowedState) return mail;
    if (mail.kind === "AUTO" && !hourlyAllowed(await readHourlyControl(tx), now)) return null;
    if (mail.state === "SENDING" && mail.updatedAt.getTime() > Date.now() - 60_000) return null;
    const close = (state: string, failure: string) =>
      tx.dealerCollectionMail.update({
        where: { id: mail.id },
        data: { state, failure, payload: Prisma.DbNull },
      });
    if (
      mail.kind === "AUTO" &&
      (!mail.approvedById || !mail.approvedAt || !(await validSender(tx, mail.approvedById)))
    )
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
            attachments: await attachmentsFor(current, mail.kind === "STATEMENT"),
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
      mail.kind === "AUTO" &&
      (!mail.approvedById || !mail.approvedAt || !(await validSender(tx, mail.approvedById)));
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
      providerId = await sendTransactionalEmail(sender.key, {
        ...payload,
        id: mail.id,
        idempotencyKey: `dealer-collections/${mail.id}`,
      });
    } catch (error) {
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
