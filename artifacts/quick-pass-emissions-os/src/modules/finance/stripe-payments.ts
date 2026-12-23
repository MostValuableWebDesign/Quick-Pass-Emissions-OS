import { checkDealerCredit } from "../collections/ledger";
import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { DealerInvoice, DealerPayment, DealerInvoicePaymentLink } from "@prisma/client";
import { db } from "@/lib/db";
import { hasEnvironmentIntegrations, requireEnvironmentIntegrations } from "@/lib/tenancy/scope";
import { businessDate } from "@/lib/time";
import { readAsActor } from "@/lib/read-as-actor";
import { uniqueReceiptReference } from "./references";
import { invoiceBillingEmail } from "./invoice-billing-email";
import { requireEnabledBusinessFeature } from "@/modules/business-features/policy";
import { BusinessError, financeRoles, phase4, requireRule, type Tx } from "../phase4";
import {
  ensurePaymentWebhook,
  assertStripeConnection,
  paymentAppUrl,
  stripeApi,
  stripeForm,
  stripeInvoiceHasPendingPayment,
  StripeCustomerEmailRequiredError,
  StripeIdempotencyConflictError,
  verifiedInvoicePayment,
  type StripeInvoice,
} from "./stripe-api";

export function remainingInvoiceCents(
  invoice: Pick<DealerInvoice, "totalCents"> & {
    payments: Pick<DealerPayment, "amountCents">[];
  },
) {
  return (
    invoice.totalCents - invoice.payments.reduce((sum, payment) => sum + payment.amountCents, 0)
  );
}

function payable(invoice: DealerInvoice & { payments: DealerPayment[] }) {
  requireRule(
    (invoice.state === "SENT" ||
      (invoice.state === "APPROVED" && invoice.paymentAuthorizedBeforeSend)) &&
      !!invoice.approvedAt &&
      !invoice.archivedAt &&
      remainingInvoiceCents(invoice) > 0,
    "This invoice is not available for online payment. Contact Quick Pass Emissions.",
  );
}

function stripeInvoiceDueDate(invoiceDueDate: string, requestStartedAt: Date) {
  const sourceDueAt = Date.parse(`${invoiceDueDate}T23:59:59Z`);
  const oneDayAfterRequest = requestStartedAt.getTime() + 24 * 60 * 60 * 1000;
  return Math.floor(Math.max(sourceDueAt, oneDayAfterRequest) / 1000);
}

/** Creates an app URL; only authorized invoices can proceed to Stripe checkout. */
export async function prepareInvoicePaymentLink(
  actorId: string,
  invoiceId: string,
  options: { explicit?: boolean; expectedBalanceCents?: number } = {},
) {
  await requireEnvironmentIntegrations();
  const origin = paymentAppUrl();
  await readAsActor(actorId, financeRoles, (tx) =>
    requireEnabledBusinessFeature(tx, "dealershipBilling"),
  );
  await assertStripeConnection();
  const token = await phase4(actorId, financeRoles, async (tx) => {
    await requireEnabledBusinessFeature(tx, "dealershipBilling");
    const invoice = await tx.dealerInvoice.findUnique({
      where: { id: invoiceId },
      include: { payments: true, stripePaymentLink: true },
    });
    requireRule(
      invoice &&
        !invoice.archivedAt &&
        invoice.state !== "VOIDED" &&
        remainingInvoiceCents(invoice) > 0,
      "Only an active invoice with an unpaid balance can receive a payment link.",
    );
    if (invoice.state === "DRAFT")
      await checkDealerCredit(tx, {
        dealershipId: invoice.dealershipId,
        totalCents: invoice.totalCents,
        excludeInvoiceId: invoice.id,
      });
    if (options.explicit) payable(invoice);
    if (options.expectedBalanceCents !== undefined)
      requireRule(
        remainingInvoiceCents(invoice) === options.expectedBalanceCents,
        "The invoice balance changed. Refresh and review it before sending.",
      );
    requireRule(
      invoice.stripePaymentLink?.state !== "REVIEW",
      "The previous Stripe link needs review before another link can be issued.",
    );
    if (invoice.stripePaymentToken) return invoice.stripePaymentToken;
    requireRule(
      options.explicit || invoice.payments.length === 0,
      "Create a payment link in the Payments panel for the updated balance before sending.",
    );
    const token = randomUUID() + randomUUID();
    await tx.dealerInvoice.update({
      where: { id: invoiceId },
      data: { stripePaymentToken: token },
    });
    return token;
  });
  // Runs only from an explicit owner action; no email or charge is sent by Stripe.
  await ensurePaymentWebhook();
  return { hostedUrl: `${origin}/api/invoices/pay/${token}` };
}

export async function createInvoicePaymentLink(actorId: string, invoiceId: string) {
  return prepareInvoicePaymentLink(actorId, invoiceId, { explicit: true });
}

async function paymentWrite<T>(work: (tx: Tx) => Promise<T>) {
  return db.$transaction(
    async (tx) => {
      // Match the existing finance mutation lock order. Read-only pages never use these.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183504)`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183505)`;
      return work(tx);
    },
    {
      maxWait: 10000,
      timeout: 30000,
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    },
  );
}

async function preparationStep<T>(
  invoiceId: string,
  requestId: string,
  work: (tx: Tx, link: DealerInvoicePaymentLink) => Promise<T>,
) {
  return paymentWrite(async (tx) => {
    const link = await tx.dealerInvoicePaymentLink.findUnique({ where: { invoiceId } });
    requireRule(
      link?.state === "CREATING" && link.requestId === requestId,
      "This payment request was cancelled or changed. Open the invoice again.",
    );
    return work(tx, link);
  });
}

export async function paymentLinkAvailable(token: string) {
  if (!(await hasEnvironmentIntegrations())) return false;
  if (!/^[a-f0-9-]{72}$/.test(token)) return false;
  const invoice = await db.dealerInvoice.findUnique({
    where: { stripePaymentToken: token },
    include: { payments: true, stripePaymentLink: { select: { state: true } } },
  });
  if (!invoice || invoice.stripePaymentLink?.state === "REVIEW") return false;
  try {
    payable(invoice);
    return true;
  } catch {
    return false;
  }
}

/** No payer inputs can choose the invoice, amount, currency, or dealership. */
export async function startInvoicePayment(token: string) {
  await requireEnvironmentIntegrations();
  requireRule(/^[a-f0-9-]{72}$/.test(token), "This payment link is unavailable.");
  const reservation = await paymentWrite(async (tx) => {
    const invoice = await tx.dealerInvoice.findUnique({
      where: { stripePaymentToken: token },
      include: {
        payments: true,
        dealership: {
          include: {
            contacts: {
              where: { active: true },
              select: { email: true, purpose: true },
              orderBy: { createdAt: "asc" },
            },
          },
        },
        stripePaymentLink: true,
      },
    });
    requireRule(invoice, "This payment link is unavailable.");
    payable(invoice);
    const current = invoice.stripePaymentLink;
    // Validate before reserving a new request, but allow existing payable pages to be reused.
    if (!(current?.state === "OPEN" || (current?.state === "CREATING" && current.stripeInvoiceId)))
      invoiceBillingEmail(invoice.snapshot, invoice.dealership);
    requireRule(
      current?.state !== "REVIEW",
      "This payment needs review. Contact Quick Pass Emissions.",
    );
    if (current?.state === "OPEN") {
      requireRule(
        current.amountCents === remainingInvoiceCents(invoice),
        "The balance changed. Contact Quick Pass Emissions.",
      );
      return { invoice, link: current, reuse: true };
    }
    if (current?.state === "PAID")
      requireRule(
        current.stripeInvoiceId &&
          invoice.payments.some((p) => p.stripeInvoiceId === current.stripeInvoiceId),
        "Check the previous Stripe receipt before collecting again.",
      );
    if (current?.state === "CREATING") {
      requireRule(
        current.updatedAt.getTime() < Date.now() - 90_000,
        "The payment page is being prepared. Please try again in a moment.",
      );
      requireRule(
        !!current.stripeInvoiceId ||
          current.requestStartedAt.getTime() > Date.now() - 23 * 3600_000,
        "This payment request needs review. Contact Quick Pass Emissions.",
      );
      await tx.dealerInvoicePaymentLink.update({
        where: { invoiceId: invoice.id },
        data: { state: "CREATING" },
      });
      return { invoice, link: current, reuse: false };
    }
    const link = await tx.dealerInvoicePaymentLink.upsert({
      where: { invoiceId: invoice.id },
      create: {
        invoiceId: invoice.id,
        amountCents: remainingInvoiceCents(invoice),
        requestId: randomUUID(),
      },
      update: {
        amountCents: remainingInvoiceCents(invoice),
        requestId: randomUUID(),
        requestStartedAt: new Date(),
        state: "CREATING",
        stripeInvoiceId: null,
        stripeCustomerId: null,
        hostedUrl: null,
        reviewReason: null,
        retireRequested: false,
      },
    });
    return { invoice, link, reuse: false };
  });
  const { invoice, link } = reservation;
  if (reservation.reuse) {
    const currentUrl = (url: string) =>
      paymentWrite(async (tx) => {
        const current = await tx.dealerInvoicePaymentLink.findUnique({
          where: { invoiceId: invoice.id },
          include: { invoice: { include: { payments: true } } },
        });
        requireRule(
          current?.state === "OPEN" &&
            current.requestId === link.requestId &&
            current.invoice.stripePaymentToken === token &&
            remainingInvoiceCents(current.invoice) === link.amountCents,
          "The balance changed. Contact Quick Pass Emissions.",
        );
        payable(current.invoice);
        return url;
      });
    const remote = await stripeApi<StripeInvoice>(`/v1/invoices/${link.stripeInvoiceId}`, "GET");
    if (remote.status === "paid") {
      await reconcilePaidStripeInvoice(remote, null);
      throw new BusinessError("Payment has already been received.");
    }
    if (remote.status === "void") {
      await paymentWrite(async (tx) => {
        await tx.dealerInvoicePaymentLink.updateMany({
          where: { invoiceId: invoice.id, requestId: link.requestId, state: "OPEN" },
          data: { state: "VOID", hostedUrl: null },
        });
      });
      return startInvoicePayment(token);
    }
    requireRule(
      remote.status === "open" &&
        remote.amount_due === link.amountCents &&
        remote.amount_paid === 0 &&
        remote.amount_remaining === link.amountCents &&
        remote.currency === "usd" &&
        remote.hosted_invoice_url,
      "This payment page is unavailable. Contact Quick Pass Emissions.",
    );
    requireRule(
      remote.customer === link.stripeCustomerId &&
        remote.metadata.quick_pass_invoice_id === invoice.id &&
        remote.metadata.quick_pass_payment_request_id === link.requestId,
      "Stripe payment identity needs review before continuing.",
    );
    const enabledMethods = remote.payment_settings?.payment_method_types ?? [];
    if (!enabledMethods.includes("card") || !enabledMethods.includes("us_bank_account")) {
      const updated = await stripeApi<StripeInvoice>(
        `/v1/invoices/${link.stripeInvoiceId}`,
        "POST",
        stripeForm({
          "payment_settings[payment_method_types][0]": "card",
          "payment_settings[payment_method_types][1]": "us_bank_account",
        }),
        `qp-payment-methods-${link.requestId}`,
      );
      requireRule(
        updated.status === "open" &&
          updated.amount_due === link.amountCents &&
          updated.amount_paid === 0 &&
          updated.amount_remaining === link.amountCents &&
          updated.currency === "usd" &&
          updated.hosted_invoice_url &&
          updated.customer === link.stripeCustomerId &&
          updated.metadata.quick_pass_invoice_id === invoice.id &&
          updated.metadata.quick_pass_payment_request_id === link.requestId &&
          updated.payment_settings?.payment_method_types?.includes("card") &&
          updated.payment_settings.payment_method_types.includes("us_bank_account"),
        "Stripe could not confirm card and ACH payment options. Contact Quick Pass Emissions.",
      );
      return currentUrl(updated.hosted_invoice_url);
    }
    return currentUrl(remote.hosted_invoice_url);
  }
  const requestId = link.requestId;
  const customerId = await preparationStep(invoice.id, requestId, async (tx, current) => {
    if (current.stripeCustomerId) return current.stripeCustomerId;
    // Keep this identity payload stable for resumable, idempotent older attempts.
    // The billing email is attached in the next step before any invoice is created.
    const customer = await stripeApi<{ id: string }>(
      "/v1/customers",
      "POST",
      stripeForm({
        name: invoice.dealership.name,
        "metadata[quick_pass_invoice_id]": invoice.id,
      }),
      `qp-customer-${requestId}`,
    );
    await tx.dealerInvoicePaymentLink.update({
      where: { invoiceId: invoice.id },
      data: { stripeCustomerId: customer.id },
    });
    return customer.id;
  });
  let remote = await preparationStep(invoice.id, requestId, async (tx, current) => {
    if (current.stripeInvoiceId)
      return stripeApi<StripeInvoice>(`/v1/invoices/${current.stripeInvoiceId}`, "GET");
    const email = invoiceBillingEmail(invoice.snapshot, invoice.dealership);
    // Older attempts already saved a Stripe customer without an email. Repair that
    // same customer before retrying invoice creation; do not create a duplicate request.
    await stripeApi(
      `/v1/customers/${customerId}`,
      "POST",
      stripeForm({ email }),
      `qp-customer-email-${requestId}-${createHash("sha256").update(email).digest("hex").slice(0, 16)}`,
    );
    const dueDate = stripeInvoiceDueDate(invoice.dueDate, link.requestStartedAt);
    const createInvoice = (idempotencyKey: string, invoiceDueDate = dueDate) =>
      stripeApi<StripeInvoice>(
        "/v1/invoices",
        "POST",
        stripeForm({
          customer: customerId,
          collection_method: "send_invoice",
          auto_advance: false,
          // Keep the source due date when it is later; overdue balance invoices
          // need a Stripe due date at least one day after this stable request began.
          due_date: invoiceDueDate,
          pending_invoice_items_behavior: "exclude",
          "payment_settings[payment_method_types][0]": "card",
          "payment_settings[payment_method_types][1]": "us_bank_account",
          description: `Payment for Quick Pass invoice ${invoice.number}`,
          "metadata[quick_pass_invoice_id]": invoice.id,
          "metadata[quick_pass_payment_request_id]": requestId,
        }),
        idempotencyKey,
      );
    const recoverIdempotencyConflict = async (error: unknown) => {
      if (!(error instanceof StripeIdempotencyConflictError)) throw error;
      const priorInvoices = await stripeApi<{ data: StripeInvoice[]; has_more: boolean }>(
        `/v1/invoices?customer=${encodeURIComponent(customerId)}&limit=100`,
        "GET",
      );
      const matching = priorInvoices.data.filter(
        (candidate) =>
          candidate.customer === customerId &&
          candidate.metadata.quick_pass_invoice_id === invoice.id &&
          candidate.metadata.quick_pass_payment_request_id === requestId,
      );
      requireRule(
        matching.length <= 1 && !priorInvoices.has_more,
        "Stripe's request history needs review before continuing.",
      );
      if (matching[0]) return matching[0];
      return createInvoice(`qp-invoice-due-date-v2-${requestId}`);
    };
    let created: StripeInvoice;
    try {
      created = await createInvoice(`qp-invoice-${requestId}`);
    } catch (error) {
      if (error instanceof StripeCustomerEmailRequiredError) {
        try {
          created = await createInvoice(`qp-invoice-email-ready-${requestId}`);
        } catch (emailError) {
          created = await recoverIdempotencyConflict(emailError);
        }
      } else {
        created = await recoverIdempotencyConflict(error);
      }
    }
    await tx.dealerInvoicePaymentLink.update({
      where: { invoiceId: invoice.id },
      data: { stripeInvoiceId: created.id },
    });
    return created;
  });
  if (remote.status === "draft") {
    if (remote.amount_due === 0) {
      await preparationStep(invoice.id, requestId, async () =>
        stripeApi(
          "/v1/invoiceitems",
          "POST",
          stripeForm({
            customer: customerId,
            invoice: remote.id,
            amount: link.amountCents,
            currency: "usd",
            description: `Unpaid balance — Quick Pass invoice ${invoice.number}`,
          }),
          `qp-invoice-item-${requestId}`,
        ),
      );
    } else {
      requireRule(
        remote.amount_due === link.amountCents,
        "Stripe's balance needs review. Contact Quick Pass Emissions.",
      );
    }
  }
  remote = await preparationStep(invoice.id, requestId, async (tx) => {
    if (remote.status === "draft")
      remote = await stripeApi<StripeInvoice>(
        `/v1/invoices/${remote.id}/finalize`,
        "POST",
        stripeForm({ auto_advance: false }),
        `qp-finalize-${requestId}`,
      );
    requireRule(
      remote.status === "open" &&
        remote.currency === "usd" &&
        remote.amount_due === link.amountCents &&
        remote.amount_remaining === link.amountCents &&
        remote.amount_paid === 0 &&
        remote.hosted_invoice_url?.startsWith("https://invoice.stripe.com/"),
      "Stripe could not confirm the exact unpaid balance. Contact Quick Pass Emissions.",
    );
    const latest = await tx.dealerInvoice.findUnique({
      where: { id: invoice.id },
      include: { payments: true, stripePaymentLink: true },
    });
    requireRule(latest, "Invoice not found.");
    payable(latest);
    requireRule(
      latest.stripePaymentLink?.requestId === requestId &&
        latest.stripePaymentLink.state === "CREATING" &&
        remainingInvoiceCents(latest) === link.amountCents,
      "The invoice changed. Contact Quick Pass Emissions.",
    );
    await tx.dealerInvoicePaymentLink.update({
      where: { invoiceId: invoice.id },
      data: { state: "OPEN", hostedUrl: remote.hosted_invoice_url },
    });
    await tx.auditLog.create({
      data: {
        action: "DEALER_INVOICE_STRIPE_LINK_CREATED",
        entityId: invoice.id,
        details: { stripeInvoiceId: remote.id, amountCents: link.amountCents },
      },
    });
    return remote;
  });
  return remote.hosted_invoice_url!;
}

/** The event body never constitutes proof: fetch both event and invoice from the connected account. */
export async function receiveStripePaymentEvent(eventId: string, invoiceId: string) {
  if (!/^evt_[A-Za-z0-9]+$/.test(eventId) || !/^in_[A-Za-z0-9]+$/.test(invoiceId)) return "ignored";
  if (!(await db.dealerInvoicePaymentLink.findUnique({ where: { stripeInvoiceId: invoiceId } })))
    return "ignored";
  const event = await stripeApi<{
    id: string;
    type: string;
    data: { object: { id: string } };
  }>(`/v1/events/${eventId}`, "GET");
  if (event.id !== eventId || event.type !== "invoice.paid" || event.data.object.id !== invoiceId)
    return "ignored";
  const remote = await stripeApi<StripeInvoice>(`/v1/invoices/${invoiceId}`, "GET");
  return reconcilePaidStripeInvoice(remote, event.id);
}

async function reconcilePaidStripeInvoice(remote: StripeInvoice, eventId: string | null) {
  if (remote.status !== "paid") return "ignored";
  const intentId = await verifiedInvoicePayment(remote);
  return paymentWrite(async (tx) => {
    const link = await tx.dealerInvoicePaymentLink.findUnique({
      where: { stripeInvoiceId: remote.id },
      include: { invoice: { include: { payments: true } } },
    });
    if (!link) return "ignored";
    if (await tx.dealerPayment.findUnique({ where: { stripeInvoiceId: remote.id } }))
      return "duplicate";
    requireRule(
      remote.metadata.quick_pass_invoice_id === link.invoiceId &&
        remote.metadata.quick_pass_payment_request_id === link.requestId &&
        remote.customer === link.stripeCustomerId,
      "Stripe payment identity does not match the saved request.",
    );
    const invoice = link.invoice;
    const retiring = link.state === "REVIEW" && link.retireRequested;
    if (
      (!["CREATING", "OPEN"].includes(link.state) && !retiring) ||
      !(
        invoice.state === "SENT" ||
        (invoice.state === "APPROVED" && invoice.paymentAuthorizedBeforeSend)
      ) ||
      invoice.archivedAt ||
      !invoice.approvedAt ||
      remote.currency !== "usd" ||
      remote.amount_due !== link.amountCents ||
      remote.amount_paid !== link.amountCents ||
      remote.amount_remaining !== 0 ||
      !intentId ||
      !Number.isSafeInteger(remote.status_transitions.paid_at) ||
      !remote.status_transitions.paid_at ||
      (!retiring && remainingInvoiceCents(invoice) !== link.amountCents)
    ) {
      await tx.dealerInvoicePaymentLink.update({
        where: { invoiceId: invoice.id },
        data: {
          state: "REVIEW",
          hostedUrl: null,
          reviewReason:
            "Stripe received payment, but its amount or invoice status needs review. No receipt was added.",
        },
      });
      await tx.auditLog.create({
        data: {
          action: "DEALER_INVOICE_STRIPE_PAYMENT_REVIEW",
          entityId: invoice.id,
          details: { stripeInvoiceId: remote.id, eventId },
        },
      });
      return "review";
    }
    const date = businessDate(new Date(remote.status_transitions.paid_at * 1000));
    await uniqueReceiptReference(tx, `STRIPE:${remote.id}`);
    await tx.dealerPayment.create({
      data: {
        invoiceId: invoice.id,
        amountCents: link.amountCents,
        date,
        reference: `STRIPE:${remote.id}`,
        evidence: `Stripe-confirmed payment for ${invoice.number}.`,
        createdBy: "STRIPE",
        stripeInvoiceId: remote.id,
        stripePaymentIntentId: intentId,
      },
    });
    await tx.dealerInvoicePaymentLink.update({
      where: { invoiceId: invoice.id },
      data: { state: "PAID", hostedUrl: null, reviewReason: null, retireRequested: false },
    });
    await tx.dealerInvoice.update({
      where: { id: invoice.id },
      data: { version: { increment: 1 } },
    });
    await tx.auditLog.create({
      data: {
        action: "DEALER_INVOICE_STRIPE_PAYMENT_RECORDED",
        entityId: invoice.id,
        details: {
          stripeInvoiceId: remote.id,
          eventId,
          amountCents: link.amountCents,
          date,
          excessCents: Math.max(0, link.amountCents - remainingInvoiceCents(invoice)),
        },
      },
    });
    return "recorded";
  });
}

async function findRemoteInvoice(link: DealerInvoicePaymentLink) {
  if (link.stripeInvoiceId)
    return stripeApi<StripeInvoice>(`/v1/invoices/${link.stripeInvoiceId}`, "GET");
  if (link.stripeCustomerId) {
    // An invoice create may have succeeded while its response was lost. Use the saved,
    // request-specific customer and exact metadata; never assume an absent local ID means unpaid.
    const found = await stripeApi<{ has_more: boolean; data: StripeInvoice[] }>(
      `/v1/invoices?customer=${encodeURIComponent(link.stripeCustomerId)}&limit=100`,
      "GET",
    );
    const matches = found.data.filter(
      (invoice) =>
        invoice.metadata.quick_pass_invoice_id === link.invoiceId &&
        invoice.metadata.quick_pass_payment_request_id === link.requestId,
    );
    requireRule(
      !found.has_more && matches.length <= 1,
      "Stripe's request history needs review before cancellation.",
    );
    return matches[0];
  }
}

function matchesLink(remote: StripeInvoice, link: DealerInvoicePaymentLink) {
  return (
    (!link.stripeInvoiceId || remote.id === link.stripeInvoiceId) &&
    remote.customer === link.stripeCustomerId &&
    remote.metadata.quick_pass_invoice_id === link.invoiceId &&
    remote.metadata.quick_pass_payment_request_id === link.requestId
  );
}

/** Called while holding the finance lock so a stale provider worker cannot create another page. */
export async function closeInvoicePaymentLink(
  tx: Tx,
  invoiceId: string,
  balanceRetirement = false,
) {
  const link = await tx.dealerInvoicePaymentLink.findUnique({ where: { invoiceId } });
  if (!link || link.state === "VOID" || link.state === "PAID") return;
  requireRule(
    link.state !== "REVIEW" || (balanceRetirement && link.retireRequested),
    "This Stripe payment needs review before making changes.",
  );
  if (link.state === "CREATING")
    requireRule(
      link.updatedAt.getTime() < Date.now() - 90_000,
      "The payment request may still be running. Wait 90 seconds, then cancel or try again.",
    );
  const remote = await findRemoteInvoice(link);
  // No saved customer means preparation never passed its separately committed first
  // step, so no provider invoice could be created. The finance lock fences old workers.
  if (remote) {
    requireRule(
      matchesLink(remote, link),
      "Stripe payment identity needs review before cancellation.",
    );
    requireRule(
      remote.status !== "paid" && remote.amount_paid === 0,
      "Stripe already received a payment. Refresh payment status before recording another receipt.",
    );
    if (remote.status === "draft") {
      const deleted = await stripeApi<{ deleted: boolean }>(`/v1/invoices/${remote.id}`, "DELETE");
      requireRule(deleted.deleted, "Stripe did not confirm cancellation.");
    } else if (remote.status === "open" || remote.status === "uncollectible") {
      if (balanceRetirement)
        requireRule(
          !(await stripeInvoiceHasPendingPayment(remote.id)),
          "A Stripe payment may still be in progress.",
        );
      const closed = await stripeApi<StripeInvoice>(
        `/v1/invoices/${remote.id}/void`,
        "POST",
        stripeForm({}),
        `qp-void-${link.requestId}`,
      );
      requireRule(
        closed.status === "void" && closed.amount_paid === 0,
        "Stripe did not confirm cancellation.",
      );
    } else
      requireRule(
        remote.status === "void",
        "Review this Stripe payment before changing the invoice.",
      );
  }
  await tx.dealerInvoicePaymentLink.update({
    where: { invoiceId },
    data: {
      state: "VOID",
      hostedUrl: null,
      reviewReason: null,
      retireRequested: false,
      ...(remote ? { stripeInvoiceId: remote.id } : {}),
    },
  });
  await tx.auditLog.create({
    data: {
      action: "DEALER_INVOICE_STRIPE_LINK_VOIDED",
      entityId: invoiceId,
      details: { stripeInvoiceId: remote?.id ?? link.stripeInvoiceId },
    },
  });
}

const retirementReason =
  "Stripe has not confirmed cancellation of the previous balance. A payment may be in progress. Check Stripe status or retry cancellation before creating a replacement link.";

/** The invoice token is cleared in the same transaction as this durable retirement request. */
export async function queueBalanceLinkRetirement(tx: Tx, invoiceId: string) {
  const link = await tx.dealerInvoicePaymentLink.findUnique({ where: { invoiceId } });
  if (!link || ["VOID", "PAID"].includes(link.state)) return null;
  if (link.state === "REVIEW")
    return { requestId: link.requestId, retryable: link.retireRequested };
  await tx.dealerInvoicePaymentLink.update({
    where: { invoiceId },
    data: {
      state: "REVIEW",
      retireRequested: true,
      reviewReason: retirementReason,
      hostedUrl: null,
    },
  });
  return { requestId: link.requestId, retryable: true };
}

/** Runs after the manual ledger commit. Provider failure never unwinds the receipt. */
export async function finishBalanceLinkRetirement(
  actorId: string,
  invoiceId: string,
  requestId: string,
) {
  try {
    await phase4(actorId, financeRoles, async (tx) => {
      await requireEnabledBusinessFeature(tx, "dealershipBilling");
      const link = await tx.dealerInvoicePaymentLink.findUnique({ where: { invoiceId } });
      if (link?.requestId === requestId && link.retireRequested)
        await closeInvoicePaymentLink(tx, invoiceId, true);
    });
  } catch {
    // A simultaneous provider payment can win the race to void. Use the same
    // evidence checks as the webhook and leave uncertain attempts pinned.
    await refreshInvoicePayment(actorId, invoiceId).catch(() => undefined);
  }
  return readAsActor(actorId, financeRoles, async (tx) => {
    await requireEnabledBusinessFeature(tx, "dealershipBilling");
    const link = await tx.dealerInvoicePaymentLink.findUnique({ where: { invoiceId } });
    return link?.requestId === requestId && link.state === "REVIEW";
  });
}

export async function retryBalanceLinkRetirement(actorId: string, invoiceId: string) {
  const link = await readAsActor(actorId, financeRoles, async (tx) => {
    await requireEnabledBusinessFeature(tx, "dealershipBilling");
    return tx.dealerInvoicePaymentLink.findUnique({ where: { invoiceId } });
  });
  requireRule(link?.retireRequested, "No previous Stripe link is awaiting cancellation.");
  return finishBalanceLinkRetirement(actorId, invoiceId, link.requestId);
}

export async function cancelInvoicePaymentLink(actorId: string, invoiceId: string) {
  return phase4(actorId, financeRoles, async (tx) => {
    const invoice = await tx.dealerInvoice.findUnique({ where: { id: invoiceId } });
    requireRule(invoice, "Invoice not found.");
    await closeInvoicePaymentLink(tx, invoiceId);
    await tx.dealerInvoice.update({
      where: { id: invoiceId },
      data: { stripePaymentToken: null },
    });
    await tx.auditLog.create({
      data: {
        actorId,
        action: "DEALER_INVOICE_ONLINE_PAYMENT_CANCELLED",
        entityId: invoiceId,
        details: { invoiceNumber: invoice.number },
      },
    });
  });
}

export async function refreshInvoicePayment(actorId: string, invoiceId: string) {
  const link = await readAsActor(actorId, financeRoles, async (tx) => {
    await requireEnabledBusinessFeature(tx, "dealershipBilling");
    return tx.dealerInvoicePaymentLink.findUnique({ where: { invoiceId } });
  });
  if (!link || (!link.stripeInvoiceId && !link.retireRequested))
    return { state: "unavailable" } as const;
  const remote = await findRemoteInvoice(link);
  if (!remote) return { state: "unavailable" } as const;
  requireRule(
    matchesLink(remote, link) && remote.currency === "usd",
    "Stripe payment identity does not match the saved request.",
  );
  if (!link.stripeInvoiceId && link.retireRequested)
    await paymentWrite(async (tx) => {
      await tx.dealerInvoicePaymentLink.updateMany({
        where: {
          invoiceId,
          requestId: link.requestId,
          retireRequested: true,
          stripeInvoiceId: null,
        },
        data: { stripeInvoiceId: remote.id },
      });
    });
  if (remote.status === "paid") {
    const result = await reconcilePaidStripeInvoice(remote, null);
    if (result === "recorded" || result === "duplicate")
      return { state: "paid", outcome: result } as const;
    return result === "review" ? ({ state: "review" } as const) : ({ state: "unknown" } as const);
  }
  if (remote.status === "void") {
    if (remote.amount_paid === 0 && link.retireRequested)
      await phase4(actorId, financeRoles, async (tx) => {
        await requireEnabledBusinessFeature(tx, "dealershipBilling");
        const current = await tx.dealerInvoicePaymentLink.findUnique({ where: { invoiceId } });
        if (current?.requestId === link.requestId && current.retireRequested)
          await closeInvoicePaymentLink(tx, invoiceId, true);
      });
    return remote.amount_paid === 0 ? ({ state: "void" } as const) : ({ state: "review" } as const);
  }
  if (remote.status === "draft") return { state: "draft" } as const;
  if (remote.amount_paid > 0 && remote.amount_remaining > 0)
    return {
      state: "partial",
      amountPaidCents: remote.amount_paid,
      amountRemainingCents: remote.amount_remaining,
    } as const;
  if (link.retireRequested) return { state: "retirementPending" } as const;
  if (remote.status === "open" && remote.amount_paid === 0 && remote.amount_remaining > 0)
    return { state: "unpaid", amountRemainingCents: remote.amount_remaining } as const;
  if (remote.status === "uncollectible")
    return { state: "uncollectible", amountRemainingCents: remote.amount_remaining } as const;
  return { state: "unknown" } as const;
}
