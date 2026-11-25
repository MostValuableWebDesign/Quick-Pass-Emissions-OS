import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InvoiceEmailComposer } from "@/components/invoice-email-composer";
import {
  buildInvoiceEmail,
  invoiceBccEmail,
  invoiceServicePeriod,
} from "@/modules/finance/invoice-email";
import { invoiceIssuer } from "@/modules/finance/invoice-document";

const invoice = {
  number: "INV-104",
  dealershipName: "Fixture & Sons Motors",
  dueDate: "2026-10-20",
  serviceDates: ["2026-10-03", "2026-10-01"],
  remainingCents: 12000,
};
const signature = {
  contactName: "Fixture Billing",
  paymentInstructions: "the payment instructions agreed with Quick Pass",
  senderName: "Fixture Manager",
  senderPhone: "555-0100",
  senderEmail: "manager@example.test",
};

describe("manual dealership invoice emails", () => {
  it("fills the user's message with the correct outstanding balance, period and signature", () => {
    const draft = buildInvoiceEmail(invoice, signature);
    expect(draft.subject).toBe("Quick Pass Emissions — Payment Due for Fixture & Sons Motors");
    for (const text of [
      "Hi Fixture Billing,",
      "Oct 1, 2026 to Oct 3, 2026",
      "INV-104",
      "Outstanding balance: $120.00",
      signature.paymentInstructions,
      signature.senderName,
      signature.senderPhone,
      "If payment has already been sent, please reply with the payment date and reference number",
    ])
      expect(draft.body).toContain(text);
    expect(draft.body).not.toContain("will be added when this invoice is sent");
    expect(draft.body).not.toContain("Payment due date");
    expect(draft.body).not.toContain(signature.senderEmail);
    expect(draft.body).not.toContain(invoiceIssuer.website);
    expect(draft.body).not.toMatch(/\[[^\]]+\]/);
  });

  it("uses one business date for a single-day service period and omits an absent signature phone", () => {
    expect(invoiceServicePeriod(["2026-10-03", "2026-10-03"])).toBe("Oct 3, 2026");
    const draft = buildInvoiceEmail(invoice, { ...signature, senderPhone: "" });
    expect(draft.body).not.toContain("undefined");
    expect(draft.body).not.toContain("555-0100");
  });

  it("uses a paid invoice-copy subject and does not promise a payment link on a zero balance", () => {
    const draft = buildInvoiceEmail(
      { ...invoice, remainingCents: 0 },
      {
        ...signature,
        paymentInstructions: "",
      },
    );
    expect(draft.subject).toContain("Invoice Copy");
    expect(draft.subject).not.toContain("Payment Due");
    expect(draft.body).toContain("Outstanding balance: $0.00");
    expect(draft.body).toContain("No balance remains due");
    expect(draft.body).not.toContain("Stripe payment link will be added");
  });

  it("includes the exact invoice payment URL when one has been prepared", () => {
    const url = "https://app.example.test/api/invoices/pay/invoice-specific-token";
    const draft = buildInvoiceEmail(invoice, signature, url);
    expect(draft.body).toContain(`Pay securely online using Stripe: ${url}`);
    expect(draft.body).not.toContain("will be added when this invoice is sent");
  });

  it("includes the company name once when no personal sender name is entered", () => {
    const draft = buildInvoiceEmail(invoice, {
      ...signature,
      senderName: "",
      senderPhone: "",
      senderEmail: invoiceIssuer.email,
    });
    expect(draft.body.match(/Quick Pass Emissions/g)).toHaveLength(1);
    expect(draft.body).not.toContain("quickpassemissions.com");
    expect(draft.body).not.toContain("qpemissions@gmail.com");
  });

  it("lets an unapproved draft send a Gmail invoice with a PDF attached", () => {
    const html = renderToStaticMarkup(
      createElement(InvoiceEmailComposer, {
        invoiceId: "fixture-invoice",
        invoice,
        isDraft: true,
        eligible: true,
        contacts: [{ name: "Fixture Billing", email: "billing@example.test" }],
        sender: { name: invoiceIssuer.name, email: invoiceIssuer.email },
      }),
    );
    expect(html).toContain('href="/api/invoices/fixture-invoice/pdf"');
    expect(html).toContain("Send invoice");
    expect(html).toContain("with the invoice PDF attached");
    expect(html).toContain("Sends directly from qpemissions@gmail.com");
    expect(html).toContain('value="billing@example.test"');
    expect(html).toContain("Additional payment note (optional)");
    expect(html).toContain("Sending issues this draft invoice.");
    expect(html).toContain('value="qpemissions@gmail.com"');
    expect(html).toContain(`Blind copy this invoice to <strong>${invoiceBccEmail}</strong>`);
    expect(html).not.toContain("Hidden from the dealership recipient.");
    expect(html).toContain('name="includeBcc"');
    expect(html).toContain('checked=""');
    expect(html).toContain('readOnly=""');
    expect(html).toContain("<dialog");
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain("Send this invoice?");
  });

  it("does not offer payment-due email drafts for ineligible invoices", () => {
    const html = renderToStaticMarkup(
      createElement(InvoiceEmailComposer, {
        invoiceId: "fixture-invoice",
        invoice,
        eligible: false,
        contacts: [],
        sender: { name: signature.senderName, email: signature.senderEmail },
      }),
    );
    expect(html).toContain("Download invoice PDF");
    expect(html).not.toContain('type="submit"');
    expect(html).not.toContain("Recipient email");
  });

  it("offers a confirmed resend without creating another invoice", () => {
    const html = renderToStaticMarkup(
      createElement(InvoiceEmailComposer, {
        invoiceId: "fixture-invoice",
        invoice,
        isResend: true,
        resendRequestId: "6ee9130f-05e8-4fe0-89dc-b675990ac918",
        eligible: true,
        contacts: [{ name: "Fixture Billing", email: "billing@example.test" }],
        sender: { name: invoiceIssuer.name, email: invoiceIssuer.email },
      }),
    );
    expect(html).toContain("Resend invoice email");
    expect(html).toContain('name="sendMode" value="RESEND"');
    expect(html).toContain('name="resendRequestId"');
    expect(html).toContain("This does not create a second invoice.");
    expect(html).toContain("Confirm and resend invoice");
  });

  it("requires choosing a contact rather than guessing among multiple non-billing recipients", () => {
    const html = renderToStaticMarkup(
      createElement(InvoiceEmailComposer, {
        invoiceId: "fixture-invoice",
        invoice,
        eligible: true,
        contacts: [
          { name: "Sales", email: "sales@example.test", purpose: "Sales" },
          { name: "Service", email: "service@example.test", purpose: "Service" },
        ],
        sender: { name: signature.senderName, email: signature.senderEmail },
      }),
    );
    expect(html.match(/<input[^>]*type="email"[^>]*value="([^"]*)"/)?.[1]).toBe("");
  });
});
