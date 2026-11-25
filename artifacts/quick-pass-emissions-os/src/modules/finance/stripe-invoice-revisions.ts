import { BusinessError } from "../phase4";
import { stripeApi, stripeForm, type StripeInvoice } from "./stripe-api";

export type InvoiceRevisionInput = {
  invoiceId: string;
  invoiceNumber: string;
  stripeInvoiceId: string;
  stripeCustomerId: string | null;
  requestId: string;
  amountCents: number;
  dueDate: string;
};

export type InvoiceRevisionResult = {
  stripeInvoiceId: string;
  hostedUrl: string;
};

const invoiceFromId = (invoice: StripeInvoice) =>
  typeof invoice.from_invoice === "string"
    ? invoice.from_invoice
    : (invoice.from_invoice?.invoice ?? null);

const latestRevisionId = (invoice: StripeInvoice) =>
  typeof invoice.latest_revision === "string"
    ? invoice.latest_revision
    : (invoice.latest_revision?.id ?? null);

function requireInvoiceMatch(
  invoice: StripeInvoice,
  expected: InvoiceRevisionInput,
  allowDraft = false,
) {
  if (
    invoice.customer !== expected.stripeCustomerId ||
    invoice.metadata.quick_pass_invoice_id !== expected.invoiceId ||
    invoice.metadata.quick_pass_payment_request_id !== expected.requestId ||
    invoice.amount_due !== expected.amountCents ||
    invoice.amount_paid !== 0 ||
    invoice.amount_remaining !== expected.amountCents ||
    invoice.currency !== "usd" ||
    (invoice.status !== "open" && !(allowDraft && invoice.status === "draft"))
  )
    throw new BusinessError("Stripe invoice identity or unpaid balance could not be verified.");
}

function dueTimestamp(dueDate: string) {
  const timestamp = Math.floor(Date.parse(`${dueDate}T23:59:59Z`) / 1000);
  if (!Number.isFinite(timestamp)) throw new BusinessError("Invoice due date is invalid.");
  return timestamp;
}

function memo(invoiceNumber: string) {
  return `Payment for Quick Pass invoice ${invoiceNumber}`;
}

/**
 * Updates an open Stripe invoice by revision when its finalized due date or memo is stale.
 * The original is voided only after the replacement draft has been validated.
 */
export async function reviseStripeInvoiceDueDate(
  expected: InvoiceRevisionInput,
): Promise<InvoiceRevisionResult> {
  if (!expected.stripeCustomerId)
    throw new BusinessError("Stripe customer identity is missing for this invoice.");

  const targetDueDate = dueTimestamp(expected.dueDate);
  const targetMemo = memo(expected.invoiceNumber);
  let original = await stripeApi<StripeInvoice>(
    `/v1/invoices/${encodeURIComponent(expected.stripeInvoiceId)}`,
    "GET",
  );
  if (
    original.customer !== expected.stripeCustomerId ||
    original.metadata.quick_pass_invoice_id !== expected.invoiceId ||
    original.metadata.quick_pass_payment_request_id !== expected.requestId ||
    original.currency !== "usd"
  )
    throw new BusinessError("Stripe invoice identity could not be verified.");

  let draft: StripeInvoice | null = null;
  if (original.status === "void") {
    const revisionId = latestRevisionId(original);
    if (!revisionId)
      throw new BusinessError("The Stripe invoice was voided without a recoverable revision.");
    const latest = await stripeApi<StripeInvoice>(
      `/v1/invoices/${encodeURIComponent(revisionId)}`,
      "GET",
    );
    if (invoiceFromId(latest) !== original.id)
      throw new BusinessError("Stripe revision does not belong to this invoice.");
    if (latest.status === "open") {
      requireInvoiceMatch(latest, expected);
      const methods = latest.payment_settings?.payment_method_types ?? [];
      if (latest.due_date === targetDueDate && latest.description === targetMemo) {
        if (!methods.includes("card") || !methods.includes("us_bank_account")) {
          const updated = await stripeApi<StripeInvoice>(
            `/v1/invoices/${encodeURIComponent(latest.id)}`,
            "POST",
            stripeForm({
              "payment_settings[payment_method_types][0]": "card",
              "payment_settings[payment_method_types][1]": "us_bank_account",
            }),
            `qp-payment-methods-${expected.requestId}`,
          );
          requireInvoiceMatch(updated, expected);
          if (
            !updated.hosted_invoice_url ||
            !updated.payment_settings?.payment_method_types?.includes("card") ||
            !updated.payment_settings.payment_method_types.includes("us_bank_account")
          )
            throw new BusinessError("Stripe did not confirm card and ACH payment options.");
          return { stripeInvoiceId: updated.id, hostedUrl: updated.hosted_invoice_url };
        }
        if (!latest.hosted_invoice_url)
          throw new BusinessError("Stripe payment page is unavailable.");
        return { stripeInvoiceId: latest.id, hostedUrl: latest.hosted_invoice_url };
      }
      original = latest;
    } else if (latest.status === "draft") {
      draft = latest;
    } else {
      throw new BusinessError("The latest Stripe revision is not payable.");
    }
  }

  if (!draft && original.status === "open") {
    requireInvoiceMatch(original, expected);
    const paymentMethods = original.payment_settings?.payment_method_types ?? [];
    if (original.due_date === targetDueDate && original.description === targetMemo) {
      if (!paymentMethods.includes("card") || !paymentMethods.includes("us_bank_account")) {
        const updated = await stripeApi<StripeInvoice>(
          `/v1/invoices/${encodeURIComponent(original.id)}`,
          "POST",
          stripeForm({
            "payment_settings[payment_method_types][0]": "card",
            "payment_settings[payment_method_types][1]": "us_bank_account",
          }),
          `qp-payment-methods-${expected.requestId}`,
        );
        requireInvoiceMatch(updated, expected);
        if (
          !updated.hosted_invoice_url ||
          !updated.payment_settings?.payment_method_types?.includes("card") ||
          !updated.payment_settings.payment_method_types.includes("us_bank_account")
        )
          throw new BusinessError("Stripe did not confirm card and ACH payment options.");
        return { stripeInvoiceId: updated.id, hostedUrl: updated.hosted_invoice_url };
      }
      if (!original.hosted_invoice_url)
        throw new BusinessError("Stripe payment page is unavailable.");
      return { stripeInvoiceId: original.id, hostedUrl: original.hosted_invoice_url };
    }
    draft = await stripeApi<StripeInvoice>(
      "/v1/invoices",
      "POST",
      stripeForm({
        "from_invoice[action]": "revision",
        "from_invoice[invoice]": original.id,
      }),
      `qp-invoice-revision-${expected.requestId}-${expected.dueDate}`,
    );
  } else if (!draft) {
    throw new BusinessError("Only an open, unpaid Stripe invoice can be revised.");
  }

  if (!draft) throw new BusinessError("Stripe did not prepare an invoice revision.");
  requireInvoiceMatch(draft, expected, true);
  if (invoiceFromId(draft) !== original.id)
    throw new BusinessError("Stripe revision does not belong to this invoice.");

  const configuredDraft = await stripeApi<StripeInvoice>(
    `/v1/invoices/${encodeURIComponent(draft.id)}`,
    "POST",
    stripeForm({
      auto_advance: false,
      due_date: targetDueDate,
      description: targetMemo,
      "payment_settings[payment_method_types][0]": "card",
      "payment_settings[payment_method_types][1]": "us_bank_account",
      "metadata[quick_pass_invoice_id]": expected.invoiceId,
      "metadata[quick_pass_payment_request_id]": expected.requestId,
    }),
    `qp-invoice-revision-fields-${draft.id}-${expected.dueDate}`,
  );
  requireInvoiceMatch(configuredDraft, expected, true);
  if (
    configuredDraft.status !== "draft" ||
    configuredDraft.due_date !== targetDueDate ||
    configuredDraft.description !== targetMemo ||
    configuredDraft.auto_advance !== false ||
    configuredDraft.collection_method !== "send_invoice" ||
    invoiceFromId(configuredDraft) !== original.id
  )
    throw new BusinessError("Stripe revision did not match the requested invoice details.");

  const finalized = await stripeApi<StripeInvoice>(
    `/v1/invoices/${encodeURIComponent(configuredDraft.id)}/finalize`,
    "POST",
    stripeForm({ auto_advance: false }),
    `qp-invoice-revision-finalize-${configuredDraft.id}`,
  );
  requireInvoiceMatch(finalized, expected);
  if (
    finalized.due_date !== targetDueDate ||
    finalized.description !== targetMemo ||
    finalized.auto_advance !== false ||
    finalized.collection_method !== "send_invoice" ||
    !finalized.hosted_invoice_url ||
    !finalized.payment_settings?.payment_method_types?.includes("card") ||
    !finalized.payment_settings.payment_method_types.includes("us_bank_account") ||
    invoiceFromId(finalized) !== original.id
  )
    throw new BusinessError("Stripe did not confirm the finalized invoice revision.");

  original = await stripeApi<StripeInvoice>(
    `/v1/invoices/${encodeURIComponent(original.id)}`,
    "GET",
  );
  if (original.status !== "void" || latestRevisionId(original) !== finalized.id)
    throw new BusinessError("Stripe did not confirm that the original invoice was replaced.");

  return { stripeInvoiceId: finalized.id, hostedUrl: finalized.hosted_invoice_url };
}
