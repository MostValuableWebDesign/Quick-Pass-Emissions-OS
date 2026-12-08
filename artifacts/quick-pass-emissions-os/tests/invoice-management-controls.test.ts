import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/phase4-actions", () => ({
  voidDealerInvoice: vi.fn(),
  returnSentInvoiceToDraft: vi.fn(),
  createInvoicePaymentLink: vi.fn(),
  refreshInvoicePayment: vi.fn(),
  cancelInvoicePaymentLink: vi.fn(),
  retryInvoicePaymentRetirement: vi.fn(),
  recordDealerPayment: vi.fn(),
  reverseDealerPayment: vi.fn(),
}));

import {
  InvoicePayments,
  InvoiceReturnToDraft,
  InvoiceVoidAction,
} from "@/components/invoice-management-controls";

type Invoice = ComponentProps<typeof InvoicePayments>["invoice"];
const invoice = {
  id: "fixture-invoice",
  number: "QP-2026-0099",
  version: 7,
  state: "SENT",
  approvedAt: new Date("2026-11-25T12:00:00Z"),
  archivedAt: null,
  dealership: { name: "Fixture dealership" },
  totalCents: 6000,
  payments: [],
  stripePaymentToken: "fixture-token",
  stripePaymentLink: { state: "OPEN", stripeInvoiceId: "fixture-stripe", reviewReason: null },
} as unknown as Invoice;

function returnControl(changes: Partial<Invoice> = {}, unresolved = false) {
  return renderToStaticMarkup(
    createElement(InvoiceReturnToDraft, {
      invoice: { ...invoice, ...changes },
      resendUnresolved: unresolved,
    }),
  );
}

function payments(changes: Partial<Invoice> = {}, remainingCents = 6000) {
  return renderToStaticMarkup(
    createElement(InvoicePayments, {
      invoice: { ...invoice, ...changes },
      remainingCents,
      paidCents: 6000 - remainingCents,
      enteredBy: {},
      management: true,
    }),
  );
}

function link(state: NonNullable<Invoice["stripePaymentLink"]>["state"]) {
  return { ...invoice.stripePaymentLink!, state };
}

describe("integrated invoice controls", () => {
  it("offers an icon-only void action with confirmation and current invoice identity", () => {
    const html = renderToStaticMarkup(createElement(InvoiceVoidAction, { invoice }));
    expect(html).toContain('name="id" value="fixture-invoice"');
    expect(html).toContain('name="version" value="7"');
    expect(html).toContain("Void invoice");
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain("This cannot be undone.");
    expect(html).toContain("release the saved services");
    expect(html).toContain("No replacement invoice will be created or sent.");
    expect(html).toContain("<svg");
  });

  it.each([
    { state: "VOIDED" as const },
    { archivedAt: new Date() },
    { payments: [{ amountCents: 1000 }] as Invoice["payments"] },
    { stripePaymentLink: link("PAID") },
    { stripePaymentLink: link("REVIEW") },
  ])("does not offer voiding for unsafe invoice %j", (changes) => {
    expect(
      renderToStaticMarkup(
        createElement(InvoiceVoidAction, {
          invoice: { ...invoice, ...changes },
        }),
      ),
    ).toBe("");
  });

  it.each(["OPEN", "CREATING", "PAID", "REVIEW"] as const)(
    "keeps return-to-draft blocked when Stripe is %s",
    (state) => {
      const html = returnControl({ stripePaymentLink: link(state) });
      expect(html).toContain("Return to draft");
      expect(html).not.toContain("<form");
      expect(html).not.toContain("<dialog");
    },
  );

  it.each(["VOID", "FAILED", null] as const)(
    "offers a confirmed draft transition when the link is %s",
    (state) => {
      const html = returnControl({ stripePaymentLink: state ? link(state) : null });
      expect(html).toContain('class="invoice-integrated__return-form"');
      expect(html).toContain('name="id" value="fixture-invoice"');
      expect(html).toContain('name="version" value="7"');
      expect(html).toContain('role="alertdialog"');
      expect(html).toContain("previous dealership email cannot be recalled");
      expect(html).toContain("recorded payments cannot be reopened");
    },
  );

  it("blocks draft transitions with recorded receipts or an unresolved email attempt", () => {
    const receipt = { id: "receipt", amountCents: 1000 } as Invoice["payments"][number];
    expect(returnControl({ stripePaymentLink: null, payments: [receipt] })).not.toContain("<form");
    expect(returnControl({ stripePaymentLink: null }, true)).not.toContain("<form");
  });

  it.each(["DRAFT", "APPROVED", "VOIDED"] as const)(
    "does not offer a return-to-draft control for %s invoices",
    (state) => expect(returnControl({ state })).toBe(""),
  );

  it("hides the return-to-draft control and Stripe actions for archived invoices", () => {
    const changes = { archivedAt: new Date("2026-11-26T12:00:00Z") };
    expect(returnControl(changes)).toBe("");
    const html = payments(changes);
    expect(html).not.toContain("Open secure payment page");
    expect(html).not.toContain(">Cancel link</button>");
    expect(html).not.toContain(">Check Stripe status</button>");
    expect(html).toContain("Payment history");
  });

  it("shows OPEN as unpaid and retains confirmed cancellation and status checks", () => {
    const html = payments();
    expect(html).toContain(">Unpaid</span>");
    expect(html).toContain('href="/api/invoices/pay/fixture-token"');
    expect(html).toContain("$60.00");
    expect(html).toContain(">Check Stripe status</button>");
    expect(html).toContain(">Cancel link</button>");
    expect(html).toContain("Cancel this online payment request?");
    expect(html).toContain("verify Stripe has not received payment");
    expect(html).toContain("Keep payment link");
    expect(html).not.toContain(">Paid</span>");
  });

  it("offers cash and check receipt entry with invoice and dealership context", () => {
    const html = payments();
    expect(html).toContain("Record a payment");
    expect(html).toContain("Fixture dealership");
    expect(html).toContain("QP-2026-0099");
    expect(html).toContain('value="CHECK"');
    expect(html).toContain('value="CASH"');
    expect(html).toContain('name="requestId"');
    expect(payments({}, 0)).not.toContain("Record a payment");
  });

  it.each(["VOID", "FAILED", "OPEN", "CREATING"] as const)(
    "retains payment-link creation when the token is missing and state is %s",
    (state) => {
      const html = payments({ stripePaymentToken: null, stripePaymentLink: link(state) });
      expect(html).toContain(">Create payment link</button>");
    },
  );

  it("does not offer an open or create action during Stripe review even with an old token", () => {
    const html = payments({
      stripePaymentLink: { ...link("REVIEW"), reviewReason: "Review this receipt." },
    });
    expect(html).toContain("Review needed");
    expect(html).toContain("Review this receipt.");
    expect(html).toContain(">Check Stripe status</button>");
    expect(html).not.toContain('href="/api/invoices/pay/');
    expect(html).not.toContain(">Create payment link</button>");
    expect(html).not.toContain(">Cancel link</button>");
  });

  it("shows a paid Stripe invoice without a payable link", () => {
    const html = payments({ stripePaymentLink: link("PAID") }, 0);
    expect(html).toContain(">Paid</span>");
    expect(html).toContain("confirmed by Stripe");
    expect(html).not.toContain("Open secure payment page");
    expect(html).not.toContain(">Cancel link</button>");
    expect(html).not.toContain("Record dealership payment");
  });

  it("preserves receipt evidence and prevents manual reversals of Stripe receipts", () => {
    const receipt = {
      id: "fixture-receipt",
      date: "2026-11-25",
      amountCents: 6000,
      reference: "receipt-reference",
      evidence: "receipt-evidence",
      reversesId: null,
      stripeInvoiceId: "fixture-stripe",
      reversal: null,
    } as Invoice["payments"][number];
    const html = payments({ stripePaymentLink: link("PAID"), payments: [receipt] }, 0);
    expect(html).toContain("Confirmed by Stripe");
    expect(html).toContain("receipt-evidence");
    expect(html).toContain("Refunds are managed in Stripe");
    expect(html).not.toContain("Reverse this receipt");
    expect(payments({ payments: [{ ...receipt, stripeInvoiceId: null }] })).toContain(
      "Reverse this receipt",
    );
  });
});
