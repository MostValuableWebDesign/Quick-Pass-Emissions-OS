import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ stripeApi: vi.fn() }));
vi.mock("@/modules/finance/stripe-api", () => ({
  stripeApi: mock.stripeApi,
  stripeForm: (values: Record<string, string | number | boolean>) =>
    new URLSearchParams(Object.entries(values).map(([key, value]) => [key, String(value)])),
}));
vi.mock("@/modules/phase4", () => ({
  BusinessError: class BusinessError extends Error {},
}));

import { reviseStripeInvoiceDueDate } from "@/modules/finance/stripe-invoice-revisions";
import type { StripeInvoice } from "@/modules/finance/stripe-api";

const oldDueDate = Math.floor(Date.parse("2026-12-17T23:59:59Z") / 1000);
const newDueDate = Math.floor(Date.parse("2026-12-02T23:59:59Z") / 1000);
const input = {
  invoiceId: "invoice-1",
  invoiceNumber: "QP-2026-0002",
  stripeInvoiceId: "in_old",
  stripeCustomerId: "cus_customer",
  requestId: "request-1",
  amountCents: 6000,
  dueDate: "2026-12-02",
};

function invoice(overrides: Partial<StripeInvoice> = {}): StripeInvoice {
  return {
    id: "in_old",
    status: "open",
    customer: input.stripeCustomerId!,
    hosted_invoice_url: "https://invoice.stripe.test/old",
    amount_due: input.amountCents,
    amount_paid: 0,
    amount_remaining: input.amountCents,
    currency: "usd",
    status_transitions: { paid_at: null },
    metadata: {
      quick_pass_invoice_id: input.invoiceId,
      quick_pass_payment_request_id: input.requestId,
    },
    due_date: oldDueDate,
    description: "Payment for Quick Pass invoice QP-2026-0002 (original due date 2026-12-17)",
    collection_method: "send_invoice",
    auto_advance: false,
    livemode: true,
    ...overrides,
  };
}

describe("Stripe due-date invoice revisions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("revises an open unpaid invoice without sending or charging", async () => {
    const original = invoice();
    const draft = invoice({
      id: "in_revision",
      status: "draft",
      hosted_invoice_url: null,
      from_invoice: { invoice: original.id },
    });
    const configured = invoice({
      ...draft,
      due_date: newDueDate,
      description: "Payment for Quick Pass invoice QP-2026-0002",
      payment_settings: { payment_method_types: ["card", "us_bank_account"] },
    });
    const finalized = invoice({
      ...configured,
      status: "open",
      hosted_invoice_url: "https://invoice.stripe.test/revision",
    });
    mock.stripeApi.mockImplementation(async (path: string, method: string, params?: URLSearchParams) => {
      if (path === `/v1/invoices/${original.id}` && method === "GET") {
        return mock.stripeApi.mock.calls.some((call) => call[0] === `/v1/invoices/${draft.id}/finalize`)
          ? invoice({ status: "void", hosted_invoice_url: null, latest_revision: draft.id })
          : original;
      }
      if (path === "/v1/invoices" && method === "POST") return draft;
      if (path === `/v1/invoices/${draft.id}` && method === "POST") {
        expect(params?.get("due_date")).toBe(String(newDueDate));
        expect(params?.get("auto_advance")).toBe("false");
        expect(params?.get("description")).toBe("Payment for Quick Pass invoice QP-2026-0002");
        expect(params?.get("payment_settings[payment_method_types][1]")).toBe("us_bank_account");
        return configured;
      }
      if (path === `/v1/invoices/${draft.id}/finalize` && method === "POST") {
        expect(params?.get("auto_advance")).toBe("false");
        return finalized;
      }
      throw new Error(`Unexpected Stripe request: ${method} ${path}`);
    });

    await expect(reviseStripeInvoiceDueDate(input)).resolves.toEqual({
      stripeInvoiceId: "in_revision",
      hostedUrl: "https://invoice.stripe.test/revision",
    });
    expect(mock.stripeApi).toHaveBeenCalledTimes(5);
    expect(mock.stripeApi.mock.calls.some((call) => call[0].endsWith("/send"))).toBe(false);
    expect(mock.stripeApi.mock.calls.some((call) => call[0].endsWith("/pay"))).toBe(false);
  });

  it("recovers a completed revision after the app-link update was interrupted", async () => {
    const revised = invoice({
      id: "in_revision",
      due_date: newDueDate,
      description: "Payment for Quick Pass invoice QP-2026-0002",
      hosted_invoice_url: "https://invoice.stripe.test/revision",
      from_invoice: { invoice: "in_old" },
      payment_settings: { payment_method_types: ["card", "us_bank_account"] },
    });
    mock.stripeApi.mockImplementation(async (path: string, method: string) => {
      if (path === `/v1/invoices/${input.stripeInvoiceId}` && method === "GET")
        return invoice({
          status: "void",
          hosted_invoice_url: null,
          latest_revision: revised.id,
        });
      if (path === `/v1/invoices/${revised.id}` && method === "GET") return revised;
      throw new Error(`Unexpected Stripe request: ${method} ${path}`);
    });
    await expect(reviseStripeInvoiceDueDate(input)).resolves.toEqual({
      stripeInvoiceId: revised.id,
      hostedUrl: revised.hosted_invoice_url,
    });
    expect(mock.stripeApi).toHaveBeenCalledTimes(2);
  });

  it("refuses to revise a paid invoice", async () => {
    mock.stripeApi.mockResolvedValue(invoice({ status: "paid", amount_paid: input.amountCents }));
    await expect(reviseStripeInvoiceDueDate(input)).rejects.toThrow(
      "Only an open, unpaid Stripe invoice can be revised.",
    );
    expect(mock.stripeApi).toHaveBeenCalledTimes(1);
  });

  it("does not create a revision for another invoice's payment page", async () => {
    mock.stripeApi.mockResolvedValue(
      invoice({ metadata: { quick_pass_invoice_id: "another-invoice" } }),
    );
    await expect(reviseStripeInvoiceDueDate(input)).rejects.toThrow(
      "Stripe invoice identity could not be verified.",
    );
    expect(mock.stripeApi).toHaveBeenCalledTimes(1);
  });
});
