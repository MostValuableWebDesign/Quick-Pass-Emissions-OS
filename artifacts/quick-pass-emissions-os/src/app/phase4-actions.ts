"use server";
import { environmentConnectors } from "@/lib/tenancy/integrations";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { currentUser } from "@/lib/access";
import { businessDate } from "@/lib/time";
import { safeReturnPath } from "@/lib/navigation";
import { fields } from "@/lib/validation";
import { BusinessError } from "@/modules/phase4";
import * as finance from "@/modules/finance/service";
import * as stripePayments from "@/modules/finance/stripe-payments";
import { findSentGmailMessage, invoiceGmailMessageId } from "@/modules/finance/invoice-gmail";
import { invoiceIssuer } from "@/modules/finance/invoice-document";
import type { ActionState } from "./actions";
async function perform(
  work: (actorId: string) => Promise<unknown>,
  successMessage = "Saved successfully.",
): Promise<ActionState> {
  const actor = await currentUser();
  try {
    await work(actor.id);
    revalidatePath("/", "layout");
    return { ok: true, message: successMessage };
  } catch (error) {
    if (error instanceof BusinessError) return { ok: false, message: error.message };
    if (error instanceof z.ZodError)
      return { ok: false, message: error.issues[0]?.message ?? "Check your entries." };
    return {
      ok: false,
      message: "Unable to save. Check your entries and connection, then refresh and try again.",
    };
  }
}
export async function saveDealer(_: ActionState, form: FormData) {
  return perform((actor) =>
    finance.saveDealer(actor, {
      ...fields(form),
      ...(form.has("active") ? { active: form.get("active") === "true" } : {}),
    }),
  );
}
export async function saveContact(_: ActionState, form: FormData) {
  return perform((actor) =>
    finance.saveContact(actor, {
      ...fields(form),
      ...(form.has("active") ? { active: form.get("active") === "true" } : {}),
    }),
  );
}
export async function authorizeTerms(_: ActionState, form: FormData) {
  return perform((actor) => finance.authorizeTerms(actor, fields(form)));
}
export async function recordService(_: ActionState, form: FormData) {
  return perform((actor) => finance.recordService(actor, fields(form)));
}
export async function voidService(_: ActionState, form: FormData) {
  return perform((actor) => finance.voidService(actor, fields(form)));
}
export async function reviewInvoice(_: ActionState, form: FormData) {
  return perform((actor) => finance.reviewInvoice(actor, fields(form)));
}
export async function voidDealerInvoice(_: ActionState, form: FormData) {
  return perform(
    (actor) =>
      finance.reviewInvoice(actor, {
        id: form.get("id"),
        version: form.get("version"),
        decision: "VOID",
        date: businessDate(),
        reference: "",
        reason: "Voided by management for replacement billing.",
      }),
    "Invoice voided. Its saved services are available for a new invoice.",
  );
}
export async function updateDraftInvoiceIssueDate(_: ActionState, form: FormData) {
  return perform(
    (actor) => finance.updateDraftInvoiceIssueDate(actor, fields(form)),
    "Issue date and due date updated.",
  );
}
export async function returnSentInvoiceToDraft(_: ActionState, form: FormData) {
  return perform(
    (actor) => finance.returnSentInvoiceToDraft(actor, fields(form)),
    "Invoice returned to draft. Its previous delivery remains in history.",
  );
}
export async function recordDealerPayment(_: ActionState, form: FormData) {
  let receipt: Awaited<ReturnType<typeof finance.recordManualDealerPayment>> | undefined;
  const result = await perform(async (actor) => {
    receipt = await finance.recordManualDealerPayment(actor, fields(form));
  });
  if (!result.ok) return result;
  const saved = receipt?.retry ? "This receipt was already recorded." : "Payment recorded.";
  const message = receipt?.needsReview
    ? saved + " The previous Stripe link needs review; no replacement link was created."
    : receipt && receipt.remainingCents > 0 && receipt.replacementLinkReady
      ? saved + " A replacement Stripe link for the remaining balance is ready in the invoice. It was not emailed to the dealership."
      : receipt?.replacementLinkFailed
        ? saved + " The replacement Stripe link could not be prepared. Use the Payments panel to retry; no email was sent."
        : saved;
  return {
    ...result,
    message,
  };
}
export async function reverseDealerPayment(_: ActionState, form: FormData) {
  return perform((actor) => finance.reverseDealerPayment(actor, fields(form)));
}
export async function recordEntry(_: ActionState, form: FormData) {
  return perform((actor) =>
    finance.recordEntry(actor, {
      ...fields(form),
      separateRecord: form.get("separateRecord") === "true",
    }),
  );
}
export async function reviewEntry(_: ActionState, form: FormData) {
  return perform((actor) => finance.reviewEntry(actor, fields(form)));
}
export async function createInvoice(_: ActionState, form: FormData) {
  let invoiceId: string | undefined;
  let multiple = false;
  const result = await perform(async (actor) => {
    const invoice = await finance.createInvoice(actor, {
      ...fields(form),
      serviceIds: form.getAll("serviceIds"),
    });
    invoiceId = invoice.id;
    multiple = (invoice.invoices?.length ?? 1) > 1;
  });
  if (result.ok && invoiceId) {
    if (multiple)
      redirect(
        `/invoices?dealershipId=${encodeURIComponent(String(form.get("dealershipId")))}&status=DRAFT`,
      );
    const rawReturn = form.get("returnTo");
    const returnTo =
      typeof rawReturn === "string" ? safeReturnPath(rawReturn, (await currentUser()).role) : null;
    redirect(`/invoices/${invoiceId}${returnTo ? `?from=${encodeURIComponent(returnTo)}` : ""}`);
  }
  return result;
}
export async function addServicesToDraftInvoice(
  _: ActionState,
  form: FormData,
) {
  return perform(
    (actor) =>
      finance.addServicesToDraftInvoice(actor, {
        ...fields(form),
        serviceIds: form.getAll("serviceIds"),
      }),
    "Selected services were added to the draft and its total was recalculated.",
  );
}
export async function setDealerInvoiceArchived(_: ActionState, form: FormData) {
  const archived = form.get("archived") === "true";
  return perform(
    (actor) =>
      finance.setInvoiceArchived(actor, {
        ...fields(form),
        archived,
      }),
    archived ? "Invoice archived." : "Invoice restored to the active list.",
  );
}
export async function createInvoicePaymentLink(_: ActionState, form: FormData) {
  return perform(async (actor) => {
    const data = z
      .object({
        invoiceId: z.string().trim().min(1).max(64),
      })
      .parse(fields(form));
    const { invoice } = await finance.invoiceDetail(actor, data.invoiceId);
    if (invoice?.state === "APPROVED" && !invoice.paymentAuthorizedBeforeSend)
      await finance.authorizeInvoicePaymentBeforeSend(actor, invoice.id, true);
    await stripePayments.createInvoicePaymentLink(actor, data.invoiceId);
    revalidatePath(`/invoices/${data.invoiceId}`);
  }, "The secure payment link is ready.");
}
export async function refreshInvoicePayment(_: ActionState, form: FormData) {
  let check: Awaited<ReturnType<typeof stripePayments.refreshInvoicePayment>> | undefined;
  const result = await perform(async (actor) => {
    const invoiceId = z.string().trim().min(1).max(64).parse(form.get("invoiceId"));
    check = await stripePayments.refreshInvoicePayment(actor, invoiceId);
    revalidatePath(`/invoices/${invoiceId}`);
  });
  if (!result.ok) return result;
  const money = (cents: number) =>
    new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
  let message: string;
  switch (check?.state) {
    case "unpaid":
      message = `Stripe confirms unpaid. ${money(check.amountRemainingCents)} remains due.`;
      break;
    case "partial":
      message = `Stripe reports a partial payment: ${money(check.amountPaidCents)} received and ${money(check.amountRemainingCents)} remaining. Quick Pass has not recorded a receipt.`;
      break;
    case "paid":
      message =
        check.outcome === "recorded"
          ? "Stripe confirms paid. The payment was recorded in Quick Pass."
          : "Stripe confirms paid. Quick Pass had already recorded this payment.";
      break;
    case "review":
      message =
        "Stripe reports a payment, but it needs review before Quick Pass can record a receipt. Do not request another payment.";
      break;
    case "retirementPending":
      message =
        "Stripe has not confirmed cancellation of the previous link. Retry cancellation when the payment status is settled.";
      break;
    case "void":
      message =
        "Stripe confirms this payment page was canceled. This does not clear the Quick Pass invoice balance.";
      break;
    case "draft":
      message = "Stripe still has this invoice in draft; it is not confirmed paid.";
      break;
    case "uncollectible":
      message = `Stripe marks this invoice uncollectible. ${money(check.amountRemainingCents)} remains unpaid.`;
      break;
    default:
      message =
        "Stripe did not return a verifiable paid or unpaid status. No Quick Pass receipt was added; contact Quick Pass before retrying.";
  }
  return { ...result, message };
}
export async function cancelInvoicePaymentLink(_: ActionState, form: FormData) {
  return perform(async (actor) => {
    const invoiceId = z.string().trim().min(1).max(64).parse(form.get("invoiceId"));
    await stripePayments.cancelInvoicePaymentLink(actor, invoiceId);
    revalidatePath(`/invoices/${invoiceId}`);
  }, "Online payment was safely cancelled. Existing email payment links are now disabled.");
}
export async function retryInvoicePaymentRetirement(_: ActionState, form: FormData) {
  let pending = false;
  const result = await perform(async (actor) => {
    const invoiceId = z.string().trim().min(1).max(64).parse(form.get("invoiceId"));
    pending = await stripePayments.retryBalanceLinkRetirement(actor, invoiceId);
  }, "The previous link is resolved. Review the updated payment history and balance.");
  return result.ok && pending
    ? {
        ok: false,
        message: "Stripe has not confirmed cancellation. The payment link still needs review.",
      }
    : result;
}
export async function deleteDraftInvoice(_: ActionState, form: FormData): Promise<ActionState> {
  const actor = await currentUser();
  const parsed = z
    .object({
      id: z.string().trim().min(1).max(64),
      version: z.coerce.number().int().nonnegative(),
    })
    .safeParse(fields(form));
  if (!parsed.success)
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the invoice." };

  try {
    const detail = await finance.invoiceDetail(actor.id, parsed.data.id);
    const invoice = detail.invoice;
    if (!invoice) return { ok: false, message: "Invoice not found." };
    if (invoice.version !== parsed.data.version)
      return { ok: false, message: "Invoice changed. Refresh and review it before deleting." };
    if (
      invoice.state !== "DRAFT" ||
      invoice.approvedAt ||
      invoice.sentDate ||
      invoice.deliveryReference ||
      invoice.payments.length > 0
    )
      return {
        ok: false,
        message: "Only unsent draft invoices with no payments can be deleted.",
      };

    const connectors = await environmentConnectors();
    const profileResponse = await connectors.proxy("google-mail", "/gmail/v1/users/me/profile", {
      method: "GET",
    });
    if (!profileResponse.ok)
      return {
        ok: false,
        message: "Could not verify Gmail Sent. The draft was not deleted.",
      };
    const profile = (await profileResponse.json()) as { emailAddress?: string };
    if (profile.emailAddress?.toLowerCase() !== invoiceIssuer.email)
      return {
        ok: false,
        message: "Connect qpemissions@gmail.com to verify the draft was not sent.",
      };
    const priorMessageId = await findSentGmailMessage(
      connectors,
      invoiceGmailMessageId(invoice.number),
    );
    if (priorMessageId)
      return {
        ok: false,
        message: "Gmail Sent contains an email for this invoice. Archive it instead of deleting.",
      };
    await finance.deleteDraftInvoice(actor.id, parsed.data);
  } catch (error) {
    if (error instanceof BusinessError) return { ok: false, message: error.message };
    if (error instanceof z.ZodError)
      return { ok: false, message: error.issues[0]?.message ?? "Check the invoice." };
    return {
      ok: false,
      message: "Could not safely delete this draft. It was left unchanged.",
    };
  }

  revalidatePath("/invoices");
  revalidatePath("/dealerships");
  revalidatePath("/", "layout");
  redirect("/invoices");
}
