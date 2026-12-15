"use server";
import { environmentConnectors } from "@/lib/tenancy/integrations";

import type { ReplitConnectors } from "@replit/connectors-sdk";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentUser } from "@/lib/access";
import { businessDate } from "@/lib/time";
import { dateString } from "@/lib/validation";
import * as finance from "@/modules/finance/service";
import { invoiceBalanceForDisplay, receivable } from "@/modules/finance/rules";
import { invoiceSnapshotSchema, invoiceIssuer } from "@/modules/finance/invoice-document";
import { createInvoicePdf } from "@/modules/finance/invoice-pdf";
import { invoiceEmailContentSchema } from "@/modules/finance/invoice-email-note";
import { buildInvoiceEmail } from "@/modules/finance/invoice-email";
import { prepareInvoicePaymentLink } from "@/modules/finance/stripe-payments";
import { BusinessError } from "@/modules/phase4";
import type { ActionState } from "./actions";
import {
  findSentGmailResendMessage,
  findSentGmailMessage,
  invoiceEmailRequestHeader,
  invoiceGmailMessageId,
  invoiceGmailRawMessage,
} from "@/modules/finance/invoice-gmail";
import { invoiceRecipientAddresses } from "@/modules/finance/invoice-recipients";

export type InvoiceGmailSendState = {
  ok: boolean;
  message: string;
  sent?: boolean;
  uncertain?: boolean;
  resendAttemptId?: string;
  previewPaymentUrl?: string;
};

const requestSchema = z
  .object({
    invoiceId: z.string().trim().min(1).max(64),
    issueDate: dateString.optional(),
    sendMode: z.enum(["ISSUE", "RESEND", "REISSUE"]).default("ISSUE"),
    resendRequestId: z.uuid().optional(),
    recipients: z
      .array(
        z
          .email()
          .max(254)
          .transform((value) => value.toLowerCase()),
      )
      .min(1, "Select at least one dealership email contact.")
      .max(20, "Send to no more than 20 email contacts at a time.")
      .transform((values) => [...new Set(values)]),
    subject: invoiceEmailContentSchema.shape.subject.default(""),
    paymentInstructions: invoiceEmailContentSchema.shape.paymentInstructions.default(""),
    senderName: z.string().trim().max(160).default(""),
    senderPhone: z.string().trim().max(50).default(""),
    includeBcc: z
      .literal("on")
      .optional()
      .transform((value) => value === "on"),
  })
  .transform((data) => ({
    ...data,
    recipient: data.recipients.join(", "),
  }));

const testInvoiceRequestSchema = z.object({
  invoiceId: z.string().trim().min(1).max(64),
  issueDate: dateString.optional(),
  subject: invoiceEmailContentSchema.shape.subject.default(""),
  paymentInstructions: invoiceEmailContentSchema.shape.paymentInstructions.default(""),
  senderName: z.string().trim().max(160).default(""),
  senderPhone: z.string().trim().max(50).default(""),
});

type GmailMessageMetadata = { payload?: { headers?: { name?: string; value?: string }[] } };

function recipientMatchesHeader(value: string | undefined, target: string) {
  const addresses = value?.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? [];
  try {
    return invoiceRecipientAddresses(target).every((recipient) =>
      addresses.some((address) => address.toLowerCase() === recipient),
    );
  } catch {
    return false;
  }
}

async function sentInvoiceMetadata(
  connectors: ReplitConnectors,
  messageId: string,
  target: string,
) {
  const response = await connectors.proxy(
    "google-mail",
    `/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=metadata&metadataHeaders=To&metadataHeaders=${invoiceEmailRequestHeader}`,
    { method: "GET" },
  );
  if (!response.ok) return null;
  const result = (await response.json()) as GmailMessageMetadata;
  const toHeader = result.payload?.headers?.find(
    (header) => header.name?.toLowerCase() === "to",
  )?.value;
  if (!recipientMatchesHeader(toHeader, target)) return null;
  const requestId = result.payload?.headers?.find(
    (header) => header.name?.toLowerCase() === invoiceEmailRequestHeader.toLowerCase(),
  )?.value;
  return { requestId: z.uuid().safeParse(requestId).data };
}

async function markInvoiceSent(
  actorId: string,
  invoiceId: string,
  messageId: string,
  date: string,
  emailRequestId?: string,
) {
  const reference = `GMAIL:${messageId}`;
  const latest = await finance.invoiceDetail(actorId, invoiceId);
  if (!latest.invoice) throw new Error("Invoice not found.");
  if (latest.invoice.state === "SENT" && latest.invoice.deliveryReference === reference) return;
  await finance.recordGmailInvoiceSent(actorId, {
    id: invoiceId,
    version: latest.invoice.version,
    date,
    reference,
    ...(emailRequestId ? { emailRequestId } : {}),
  });
  revalidatePath(`/invoices/${invoiceId}`);
  revalidatePath("/invoices");
  revalidatePath("/dealerships");
  revalidatePath(`/dealerships/${latest.invoice.dealershipId}`);
}

export async function sendInvoiceFromGmail(
  _previous: InvoiceGmailSendState | null,
  formData: FormData,
): Promise<InvoiceGmailSendState> {
  const requestValues = Object.fromEntries(
    [...formData.entries()].filter(
      ([key]) => key !== "recipients" && key !== "additionalRecipients",
    ),
  );
  const additionalRecipients = String(formData.get("additionalRecipients") ?? "")
    .split(/[;,\n]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  const parsed = requestSchema.safeParse({
    ...requestValues,
    recipients: [...formData.getAll("recipients").map(String), ...additionalRecipients],
  });
  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? "Check the invoice email details.",
    };
  }

  const actor = await currentUser();
  const data = parsed.data;
  const sendDate = businessDate();
  let resendRequestId: string | undefined;
  let gmailSendStarted = false;
  try {
    const isResend = data.sendMode === "RESEND";
    const isReissue = data.sendMode === "REISSUE";
    const trackedSend = isResend || isReissue;
    if (trackedSend && !data.resendRequestId)
      return { ok: false, message: "Refresh the invoice page before resending." };
    let detail = await finance.invoiceDetail(actor.id, data.invoiceId);
    const initialInvoice = detail.invoice;
    if (!initialInvoice) return { ok: false, message: "Invoice not found." };
    let invoice: NonNullable<typeof detail.invoice> = initialInvoice;
    if (invoice.archivedAt)
      return {
        ok: false,
        message: "Restore this archived invoice before sending it.",
      };
    if (invoice.state === "SENT" && !isResend)
      return { ok: true, sent: true, message: "This invoice has already been sent." };
    if (invoice.state === "VOIDED")
      return { ok: false, message: "A voided invoice cannot be sent." };
    if (
      isReissue &&
      (!["DRAFT", "APPROVED"].includes(invoice.state) ||
        !invoice.sentDate ||
        !invoice.deliveryReference ||
        invoice.payments.length > 0)
    )
      return {
        ok: false,
        message:
          "Refresh the invoice; only a payment-cleared draft returned from sent status can be reissued.",
      };
    if (
      !trackedSend &&
      ["DRAFT", "APPROVED"].includes(invoice.state) &&
      invoice.sentDate &&
      invoice.deliveryReference
    )
      return {
        ok: false,
        message: "Refresh the invoice and use the tracked send-again action.",
      };
    if (data.issueDate && invoice.state !== "DRAFT")
      return { ok: false, message: "Refresh the invoice; only a draft can change its issue date." };
    const requestedIssueDate = data.issueDate ?? invoice.issueDate;
    if (requestedIssueDate > sendDate)
      return {
        ok: false,
        message:
          "This invoice cannot be emailed before its issue date. No email or payment link was sent.",
      };
    let dueDate = invoice.dueDate;
    let balance = receivable(
      { ...invoice, dueDate, state: invoice.approvedAt ? invoice.state : "DRAFT" },
      invoice.payments,
      sendDate,
    );
    let remainingCents =
      invoice.state === "DRAFT"
        ? Math.max(0, invoice.totalCents - balance.paidCents)
        : balance.remainingCents;
    if (!isResend && invoice.payments.some((payment) => payment.date < invoice.issueDate))
      return {
        ok: false,
        message:
          "A payment is dated before the invoice date. Review the invoice history before sending.",
      };

    const connectors = await environmentConnectors();
    const profileResponse = await connectors.proxy("google-mail", "/gmail/v1/users/me/profile", {
      method: "GET",
    });
    if (!profileResponse.ok)
      return { ok: false, message: "Unable to verify the connected Gmail account." };
    const profile = (await profileResponse.json()) as { emailAddress?: string };
    if (profile.emailAddress?.toLowerCase() !== invoiceIssuer.email)
      return {
        ok: false,
        message: "Connect Gmail as qpemissions@gmail.com before sending invoices.",
      };

    if (trackedSend) {
      const requestedId = data.resendRequestId!;
      const reservation = await finance.beginInvoiceResend(actor.id, {
        invoiceId: invoice.id,
        requestId: requestedId,
        recipient: data.recipient,
        emailContent: { subject: data.subject, paymentInstructions: data.paymentInstructions },
      });
      const attempt = reservation.attempt;
      if (reservation.status === "SENT")
        return {
          ok: true,
          sent: true,
          message: isReissue
            ? "This draft invoice was already sent again and recorded."
            : "This resend was already confirmed in Gmail Sent.",
        };
      if (reservation.status === "RECONCILE") {
        try {
          const sentId = await findSentGmailResendMessage(connectors, {
            requestId: attempt.requestId,
            invoiceNumber: invoice.number,
            recipient: attempt.recipient,
            createdAt: attempt.createdAt,
          });
          if (sentId) {
            await finance.finishInvoiceResend(actor.id, {
              requestId: attempt.requestId,
              gmailMessageId: sentId,
            });
            revalidatePath(`/invoices/${invoice.id}`);
            revalidatePath("/invoices");
            revalidatePath("/dealerships");
            return {
              ok: true,
              sent: true,
              message: isReissue
                ? "The earlier send is already in Gmail Sent; no duplicate was sent."
                : "The earlier resend is already in Gmail Sent; no duplicate was sent.",
            };
          }
          await finance.updateInvoiceResendFailure(actor.id, attempt.requestId, "UNCERTAIN");
          revalidatePath(`/invoices/${invoice.id}`);
          return {
            ok: false,
            uncertain: true,
            resendAttemptId: attempt.id,
            message:
              "A previous resend may have gone through. Nothing was resent. Check Gmail Sent before resolving this attempt.",
          };
        } catch {
          return {
            ok: false,
            uncertain: true,
            resendAttemptId: attempt.id,
            message: "Could not verify this resend in Gmail Sent. Nothing was resent.",
          };
        }
      }
      resendRequestId = requestedId;
      try {
        const existing = await findSentGmailResendMessage(connectors, {
          requestId: requestedId,
          invoiceNumber: invoice.number,
          recipient: data.recipient,
          createdAt: attempt.createdAt,
        });
        if (existing) {
          await finance.finishInvoiceResend(actor.id, {
            requestId: requestedId,
            gmailMessageId: existing,
          });
          revalidatePath(`/invoices/${invoice.id}`);
          return {
            ok: true,
            sent: true,
            message: isReissue
              ? "This invoice was already sent again; no duplicate was sent."
              : "This resend was already in Gmail Sent; no duplicate was sent.",
          };
        }
      } catch {
        await finance.updateInvoiceResendFailure(actor.id, requestedId, "UNCERTAIN");
        revalidatePath(`/invoices/${invoice.id}`);
        return {
          ok: false,
          uncertain: true,
          resendAttemptId: attempt.id,
          message:
            "Could not verify Gmail Sent. Nothing was resent; check the invoice before retrying.",
        };
      }
    } else {
      const stableMessageId = invoiceGmailMessageId(invoice.number);
      let priorMessageId: string | null;
      try {
        priorMessageId = await findSentGmailMessage(connectors, stableMessageId);
      } catch {
        return {
          ok: false,
          message: "Could not check Gmail Sent for a duplicate. No invoice email was sent.",
        };
      }
      if (priorMessageId) {
        const prior = await sentInvoiceMetadata(connectors, priorMessageId, data.recipient);
        if (!prior)
          return {
            ok: false,
            message:
              "An email for this invoice is already in Gmail Sent with a different recipient. It was not sent again; check Gmail Sent.",
          };
        try {
          await markInvoiceSent(actor.id, invoice.id, priorMessageId, sendDate, prior.requestId);
          return {
            ok: true,
            sent: true,
            message: "This invoice was already sent from Gmail; its status is now recorded.",
          };
        } catch {
          return {
            ok: false,
            sent: true,
            uncertain: true,
            message:
              "Gmail shows this invoice was sent, but the app could not update its status. Do not send it again; refresh the invoice and check its status.",
          };
        }
      }
    }

    if (invoice.state === "DRAFT" && data.issueDate && data.issueDate !== invoice.issueDate) {
      await finance.updateDraftInvoiceIssueDate(actor.id, {
        id: invoice.id,
        version: invoice.version,
        issueDate: data.issueDate,
      });
      revalidatePath(`/invoices/${invoice.id}`);
      revalidatePath("/invoices");
      revalidatePath(`/dealerships/${invoice.dealershipId}`);
      detail = await finance.invoiceDetail(actor.id, invoice.id);
      if (!detail.invoice) return { ok: false, message: "Invoice not found." };
      invoice = detail.invoice;
      dueDate = invoice.dueDate;
      balance = receivable(
        { ...invoice, dueDate, state: invoice.approvedAt ? invoice.state : "DRAFT" },
        invoice.payments,
        sendDate,
      );
      remainingCents =
        invoice.state === "DRAFT"
          ? Math.max(0, invoice.totalCents - balance.paidCents)
          : balance.remainingCents;
    }

    const snapshot = invoiceSnapshotSchema.parse(invoice.snapshot);
    let paymentLink: Awaited<ReturnType<typeof prepareInvoicePaymentLink>> | undefined;
    try {
      if (remainingCents > 0)
        paymentLink = await prepareInvoicePaymentLink(actor.id, invoice.id, {
          expectedBalanceCents: remainingCents,
        });
    } catch (error) {
      if (resendRequestId)
        await finance.updateInvoiceResendFailure(actor.id, resendRequestId, "FAILED");
      throw error;
    }
    const email = buildInvoiceEmail(
      {
        number: invoice.number,
        dealershipName: snapshot.name,
        dueDate,
        serviceDates: invoice.lines.map((line) => line.date),
        totalCents: invoice.totalCents,
        paidCents: balance.paidCents,
        remainingCents,
      },
      {
        subject: data.subject,
        paymentInstructions: data.paymentInstructions,
        senderName: data.senderName,
        senderPhone: data.senderPhone,
        senderEmail: invoiceIssuer.email,
      },
      paymentLink?.hostedUrl ?? undefined,
    );
    const issuedBalance = receivable({ ...invoice, state: "SENT" }, invoice.payments, sendDate);
    const pdf = await createInvoicePdf({
      ...invoice,
      dueDate,
      status: issuedBalance.status,
      snapshot,
      demo: detail.demo,
      paidCents: issuedBalance.paidCents,
      remainingCents,
      paymentUrl: paymentLink?.hostedUrl,
    });
    const emailRequestId = trackedSend
      ? undefined
      : await finance.stageInvoiceEmailContent(actor.id, invoice.id, {
          subject: data.subject,
          paymentInstructions: data.paymentInstructions,
        });
    const raw = invoiceGmailRawMessage({
      to: data.recipient,
      subject: email.subject,
      body: email.body,
      invoiceNumber: invoice.number,
      pdf,
      includeBcc: data.includeBcc,
      resendRequestId,
      emailRequestId,
    });

    let sendResponse: Response;
    try {
      gmailSendStarted = true;
      sendResponse = await connectors.proxy("google-mail", "/gmail/v1/users/me/messages/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ raw }),
      });
    } catch {
      if (resendRequestId)
        await finance.updateInvoiceResendFailure(actor.id, resendRequestId, "UNCERTAIN");
      return {
        ok: false,
        uncertain: true,
        resendAttemptId: resendRequestId,
        message:
          "Gmail did not confirm the send. Check Gmail Sent before retrying; the email may already have been sent.",
      };
    }
    if (!sendResponse.ok) {
      if (resendRequestId)
        await finance.updateInvoiceResendFailure(
          actor.id,
          resendRequestId,
          sendResponse.status >= 500 ? "UNCERTAIN" : "FAILED",
        );
      return {
        ok: false,
        uncertain: sendResponse.status >= 500,
        resendAttemptId: resendRequestId,
        message:
          sendResponse.status >= 500
            ? "Gmail did not confirm the send. Check Gmail Sent before retrying; the email may already have been sent."
            : "Gmail rejected the email. No send was confirmed; check the recipient and Gmail connection.",
      };
    }
    let sent: { id?: string };
    try {
      sent = (await sendResponse.json()) as { id?: string };
    } catch {
      if (resendRequestId)
        await finance.updateInvoiceResendFailure(actor.id, resendRequestId, "UNCERTAIN");
      return {
        ok: false,
        uncertain: true,
        resendAttemptId: resendRequestId,
        message:
          "Gmail accepted the request but its response could not be read. Check Gmail Sent before retrying.",
      };
    }
    if (!sent.id) {
      if (resendRequestId)
        await finance.updateInvoiceResendFailure(actor.id, resendRequestId, "UNCERTAIN");
      return {
        ok: false,
        uncertain: true,
        resendAttemptId: resendRequestId,
        message:
          "Gmail accepted the request but did not confirm a message ID. Check Gmail Sent before retrying.",
      };
    }

    try {
      if (resendRequestId)
        await finance.finishInvoiceResend(actor.id, {
          requestId: resendRequestId,
          gmailMessageId: sent.id,
        });
      else await markInvoiceSent(actor.id, invoice.id, sent.id, sendDate, emailRequestId);
      revalidatePath(`/invoices/${invoice.id}`);
      revalidatePath("/invoices");
      revalidatePath("/dealerships");
      revalidatePath(`/dealerships/${invoice.dealershipId}`);
    } catch {
      if (resendRequestId)
        await finance.updateInvoiceResendFailure(actor.id, resendRequestId, "UNCERTAIN");
      return {
        ok: false,
        sent: true,
        uncertain: true,
        resendAttemptId: resendRequestId,
        message: resendRequestId
          ? "Gmail sent the resend, but the app could not record it. Check Gmail Sent before retrying."
          : "Gmail sent the invoice, but the app could not update its status. Do not send it again; refresh the invoice and check its status.",
      };
    }
    return {
      ok: true,
      sent: true,
      message: resendRequestId
        ? isReissue
          ? `Invoice ${invoice.number} was sent again to ${data.recipient} from draft; the original delivery remains in history.`
          : `Invoice ${invoice.number} was resent to ${data.recipient}; the invoice and VIR totals were not changed.`
        : `Invoice ${invoice.number} was sent to ${data.recipient} from qpemissions@gmail.com and marked as sent.`,
    };
  } catch (error) {
    if (resendRequestId && !gmailSendStarted)
      await finance.updateInvoiceResendFailure(actor.id, resendRequestId, "FAILED").catch(() => {});
    if (error instanceof BusinessError) return { ok: false, message: error.message };
    return {
      ok: false,
      message: "Unable to send the invoice. No email send was confirmed.",
    };
  }
}

/** Internal-only test email; explicitly authorizes its link for real payment. */
export async function sendInvoiceTestToSelf(
  _previous: InvoiceGmailSendState | null,
  formData: FormData,
): Promise<InvoiceGmailSendState> {
  const parsed = testInvoiceRequestSchema.safeParse({
    invoiceId: formData.get("invoiceId"),
    issueDate: formData.get("issueDate") || undefined,
    subject: formData.get("subject") ?? "",
    paymentInstructions: formData.get("paymentInstructions") ?? "",
    senderName: formData.get("senderName") ?? "",
    senderPhone: formData.get("senderPhone") ?? "",
  });
  if (!parsed.success)
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? "Check the test invoice email details.",
    };

  const actor = await currentUser();
  let previewPaymentUrl: string | undefined;
  try {
    let detail = await finance.invoiceDetail(actor.id, parsed.data.invoiceId);
    let invoice = detail.invoice;
    if (!invoice) return { ok: false, message: "Invoice not found." };
    if (invoice.archivedAt || invoice.state === "VOIDED")
      return {
        ok: false,
        message: "Restore this invoice before sending a test copy.",
      };
    if (parsed.data.issueDate && invoice.state !== "DRAFT")
      return { ok: false, message: "Refresh the invoice; only a draft can change its issue date." };
    const requestedIssueDate = parsed.data.issueDate ?? invoice.issueDate;
    if (requestedIssueDate > businessDate())
      return {
        ok: false,
        message:
          "This invoice cannot be emailed before its issue date. No test email or payment link was created.",
      };
    const connectors = await environmentConnectors();
    const profileResponse = await connectors.proxy("google-mail", "/gmail/v1/users/me/profile", {
      method: "GET",
    });
    if (!profileResponse.ok)
      return { ok: false, message: "Unable to verify the connected Gmail account." };
    const profile = (await profileResponse.json()) as { emailAddress?: string };
    if (profile.emailAddress?.toLowerCase() !== invoiceIssuer.email)
      return {
        ok: false,
        message: "Connect Gmail as qpemissions@gmail.com before sending a test email.",
      };

    if (
      invoice.state === "DRAFT" &&
      parsed.data.issueDate &&
      parsed.data.issueDate !== invoice.issueDate
    ) {
      await finance.updateDraftInvoiceIssueDate(actor.id, {
        id: invoice.id,
        version: invoice.version,
        issueDate: parsed.data.issueDate,
      });
      revalidatePath(`/invoices/${invoice.id}`);
      revalidatePath("/invoices");
      revalidatePath(`/dealerships/${invoice.dealershipId}`);
      detail = await finance.invoiceDetail(actor.id, invoice.id);
      if (!detail.invoice) return { ok: false, message: "Invoice not found." };
      invoice = detail.invoice;
    }

    const today = businessDate();
    const dueDate = invoice.dueDate;
    const effectiveInvoice = {
      ...invoice,
      dueDate,
      state: invoice.approvedAt ? invoice.state : "DRAFT",
    };
    const summary = receivable(effectiveInvoice, invoice.payments, today);
    const remainingCents = invoiceBalanceForDisplay(effectiveInvoice, invoice.payments, today);
    const snapshot = invoiceSnapshotSchema.parse(invoice.snapshot);
    if (remainingCents > 0) {
      await finance.authorizeInvoicePaymentBeforeSend(actor.id, invoice.id);
      const prepared = await prepareInvoicePaymentLink(actor.id, invoice.id, {
        expectedBalanceCents: remainingCents,
      });
      previewPaymentUrl = prepared.hostedUrl;
      revalidatePath(`/invoices/${invoice.id}`);
      revalidatePath("/invoices");
      revalidatePath("/dealerships");
      revalidatePath(`/dealerships/${invoice.dealershipId}`);
    }
    const email = buildInvoiceEmail(
      {
        number: invoice.number,
        dealershipName: snapshot.name,
        dueDate,
        serviceDates: invoice.lines.map((line) => line.date),
        totalCents: invoice.totalCents,
        paidCents: summary.paidCents,
        remainingCents,
      },
      {
        subject: parsed.data.subject,
        paymentInstructions: parsed.data.paymentInstructions,
        senderName: parsed.data.senderName,
        senderPhone: parsed.data.senderPhone,
        senderEmail: invoiceIssuer.email,
      },
      previewPaymentUrl,
    );
    const pdf = await createInvoicePdf({
      ...invoice,
      dueDate,
      status: summary.status,
      snapshot,
      demo: detail.demo,
      paidCents: summary.paidCents,
      remainingCents,
      paymentUrl: previewPaymentUrl,
    });
    const raw = invoiceGmailRawMessage({
      to: invoiceIssuer.email,
      subject: `[TEST COPY] ${email.subject}`,
      body: [
        "TEST COPY — sent only to Quick Pass Emissions. This does not send the invoice to the dealership. The payment link accepts real payment against this invoice.",
        "",
        email.body,
      ].join("\n"),
      invoiceNumber: invoice.number,
      pdf,
      includeBcc: false,
      testOnly: true,
    });
    const response = await connectors.proxy("google-mail", "/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
    });
    if (!response.ok)
      return {
        ok: false,
        previewPaymentUrl,
        message:
          response.status >= 500
            ? "Gmail did not confirm the test email. Check Gmail Sent before trying again. Payment may already be authorized."
            : "Gmail rejected the test email. No test send was confirmed. Payment may already be authorized.",
      };
    return {
      ok: true,
      sent: true,
      previewPaymentUrl,
      message: `Test copy sent to ${invoiceIssuer.email} only. ${previewPaymentUrl ? "The link accepts real payment." : "No unpaid balance remains."} No dealership email was sent by this action.`,
    };
  } catch (error) {
    return {
      ok: false,
      previewPaymentUrl,
      message:
        error instanceof BusinessError
          ? error.message
          : "Unable to send the test copy. No dealership email was sent. Payment may already be authorized.",
    };
  }
}

export async function checkInvoiceResend(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = z
    .object({
      invoiceId: z.string().trim().min(1).max(64),
      attemptId: z.string().trim().min(1).max(64),
    })
    .safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success)
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the resend request." };
  const actor = await currentUser();
  try {
    const [detail, attempt] = await Promise.all([
      finance.invoiceDetail(actor.id, parsed.data.invoiceId),
      finance.invoiceResendAttempt(actor.id, parsed.data.attemptId),
    ]);
    if (!detail.invoice || attempt?.invoiceId !== detail.invoice.id)
      return { ok: false, message: "Resend request not found." };
    const connectors = await environmentConnectors();
    const profile = await connectors.proxy("google-mail", "/gmail/v1/users/me/profile", {
      method: "GET",
    });
    if (!profile.ok) return { ok: false, message: "Could not verify the connected Gmail account." };
    const identity = (await profile.json()) as { emailAddress?: string };
    if (identity.emailAddress?.toLowerCase() !== invoiceIssuer.email)
      return { ok: false, message: "Connect Gmail as qpemissions@gmail.com before checking." };
    const sentId = await findSentGmailResendMessage(connectors, {
      requestId: attempt.requestId,
      invoiceNumber: detail.invoice.number,
      recipient: attempt.recipient,
      createdAt: attempt.createdAt,
    });
    if (sentId) {
      await finance.finishInvoiceResend(actor.id, {
        requestId: attempt.requestId,
        gmailMessageId: sentId,
      });
      revalidatePath(`/invoices/${detail.invoice.id}`);
      revalidatePath("/invoices");
      revalidatePath("/dealerships");
      return {
        ok: true,
        message: "Gmail Sent confirms this resend. The invoice totals were unchanged.",
      };
    }
    await finance.updateInvoiceResendFailure(actor.id, attempt.requestId, "UNCERTAIN");
    revalidatePath(`/invoices/${detail.invoice.id}`);
    return {
      ok: true,
      message:
        "No matching resend is visible in Gmail Sent yet. Nothing was resent. Check Gmail Sent before releasing this request.",
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof BusinessError ? error.message : "Could not verify Gmail Sent.",
    };
  }
}

export async function resolveInvoiceResendNotSent(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = z
    .object({
      invoiceId: z.string().trim().min(1).max(64),
      attemptId: z.string().trim().min(1).max(64),
      confirmNoEmail: z.literal("true"),
    })
    .safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success)
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? "Confirm the Sent-folder check.",
    };
  const actor = await currentUser();
  try {
    const attempt = await finance.invoiceResendAttempt(actor.id, parsed.data.attemptId);
    if (attempt?.invoiceId !== parsed.data.invoiceId)
      return { ok: false, message: "Resend request not found." };
    await finance.resolveInvoiceResendNotSent(actor.id, {
      id: attempt.id,
      confirmNoEmail: parsed.data.confirmNoEmail,
    });
    revalidatePath(`/invoices/${parsed.data.invoiceId}`);
    return {
      ok: true,
      message: "Resend request released. You can now start a new confirmed resend.",
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof BusinessError ? error.message : "Could not release this resend.",
    };
  }
}
