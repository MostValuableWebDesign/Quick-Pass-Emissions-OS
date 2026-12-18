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

import {
  addUnbilledNote,
  editPaymentNote,
  previouslyUnbilledSuggestion,
  removeUneditedUnbilledNote,
} from "@/modules/finance/invoice-email-note";

const invoice = {
  number: "INV-104",
  dealershipName: "Fixture & Sons Motors",
  dueDate: "2026-10-20",
  serviceDates: ["2026-10-03", "2026-10-01"],
  remainingCents: 12000,
};
const signature = {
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
      "Hi Fixture & Sons Motors,",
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
    expect(draft.body).toContain(`Pay by card using the secure Stripe link: ${url}`);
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
    expect(html).toContain("Sent from qpemissions@gmail.com");
    expect(html).toContain('value="billing@example.test"');
    expect(html).toContain("Additional payment note (optional)");
    expect(html).toContain("This will also issue the invoice.");
    expect(html).toContain('value="qpemissions@gmail.com"');
    expect(html).toContain(`Blind copy <strong>${invoiceBccEmail}</strong>`);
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
    expect(html).toContain("Download PDF");
    expect(html).not.toContain('type="submit"');
    expect(html).not.toContain("Recipient email");
  });

  it("keeps the issue date in the send form and optional fields in a closed disclosure", () => {
    const html = renderToStaticMarkup(
      createElement(InvoiceEmailComposer, {
        invoiceId: "fixture-invoice",
        invoice,
        issueDate: "2026-10-05",
        minIssueDate: "2026-10-03",
        maxIssueDate: "2026-10-31",
        isDraft: true,
        eligible: true,
        contacts: [{ name: "Billing", email: "billing@example.test" }],
        sender: { name: invoiceIssuer.name, email: invoiceIssuer.email },
      }),
    );
    expect(html.match(/<form\b/g)).toHaveLength(1);
    expect(html).toMatch(/<form[\s\S]*name="issueDate"[\s\S]*<\/form>/);
    expect(html).toContain('min="2026-10-03" max="2026-10-31"');
    expect(html).not.toContain("Save issue date");
    expect(html).not.toContain("Draft invoice dates");
    const options = html.match(
      /<details class="neat-invoice__optional">([\s\S]*?)<\/details>/,
    )?.[1];
    expect(options).toBeDefined();
    for (const field of [
      "additionalRecipients",
      "paymentInstructions",
      "senderName",
      "senderPhone",
      "includeBcc",
    ])
      expect(options).toContain(`name="${field}"`);
    expect(html).toContain("Their links accept real payment.");
    expect(html).toContain("More email options");
  });

  it("shows future issue-date approval and disables email until that date", () => {
    const html = renderToStaticMarkup(
      createElement(InvoiceEmailComposer, {
        invoiceId: "fixture-invoice",
        invoice,
        issueDate: "2026-11-20",
        minIssueDate: "2026-10-03",
        maxIssueDate: "2026-12-31",
        invoiceVersion: 3,
        today: "2026-11-17",
        isDraft: true,
        eligible: true,
        contacts: [{ name: "Billing", email: "billing@example.test" }],
        sender: { name: invoiceIssuer.name, email: invoiceIssuer.email },
      }),
    );
    expect(html).toContain('max="2026-12-31"');
    expect(html).toContain(
      "This stays in draft until the scheduled job runs on or after the issue date, then becomes Approved.",
    );
    expect(html).toMatch(/type="submit"[^>]*disabled=""/);
    expect(html).toContain('data-test-send="true" disabled=""');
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
    expect(html).toContain("Resend invoice");
    expect(html).toContain('name="sendMode" value="RESEND"');
    expect(html).toContain('name="resendRequestId"');
    expect(html).toContain("This will not create another invoice.");
    expect(html).toContain("Confirm and resend");
  });

  it("defaults invoice emails to the first saved contact but keeps other contacts available", () => {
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
    const salesLabel = html.indexOf("<strong>Sales</strong>");
    const salesInput = html.lastIndexOf("<input", salesLabel);
    const serviceLabel = html.indexOf("<strong>Service</strong>");
    const serviceInput = html.lastIndexOf("<input", serviceLabel);
    expect(html.slice(salesInput, salesLabel)).toContain("checked");
    expect(html.slice(serviceInput, serviceLabel)).not.toContain("checked");
    expect(html).toContain("service@example.test");
  });
});

describe("previously unbilled invoice note", () => {
  const label = "Includes previously unbilled inspections";
  const render = (
    billingMonth?: string | null,
    initialEmailContent?: { subject: string; paymentInstructions: string },
    paymentAuthorizedBeforeSend = false,
    issueDate = "2026-12-01",
  ) =>
    renderToStaticMarkup(
      createElement(InvoiceEmailComposer, {
        invoiceId: "example-invoice",
        invoice,
        billingMonth,
        initialEmailContent,
        isDraft: !initialEmailContent && !paymentAuthorizedBeforeSend,
        isResend: !!initialEmailContent,
        paymentAuthorizedBeforeSend,
        issueDate,
        today: "2027-01-01",
        eligible: true,
        contacts: [],
        sender: { name: signature.senderName, email: signature.senderEmail },
      }),
    );
  const paragraph = previouslyUnbilledSuggestion("2026-10", "2026-12-01")!;

  it("checks the option and adds the suggested note by default when billing is two months late", () => {
    const html = render("2026-10");
    expect(html).toMatch(/type="checkbox" checked=""/);
    expect(html).toContain(label);
    expect(html).toContain(paragraph);
    expect(html).toContain("Attached is your invoice for emissions testing");
  });

  it("does not suggest an apology for routine next-month billing", () => {
    for (const month of ["2026-12", "2026-11", null, "2026-00", "2027-01"]) {
      const html = render(month);
      expect(html).not.toContain(label);
      expect(html).toContain("Additional payment note");
      expect(html).not.toContain("During a review");
    }
    expect(previouslyUnbilledSuggestion("2026-12", "2027-02-01")).toContain("December 2026");
    expect(previouslyUnbilledSuggestion("2026-12", "2027-01-01")).toBeNull();
    expect(previouslyUnbilledSuggestion("2026-11", "2027-01-01")).toContain("November 2026");
  });

  it("keeps the two-month-old option after a test copy authorizes payment", () => {
    const html = render("2026-10", undefined, true);
    expect(html).toMatch(/type="checkbox" checked=""/);
    expect(html).toContain(paragraph);
  });

  it("does not add the prior-month note to a resend", () => {
    const html = render("2026-10", {
      subject: "Existing invoice email",
      paymentInstructions: "Use the saved payment instructions.",
    });
    expect(html).not.toContain(label);
    expect(html).not.toContain(paragraph);
    expect(html).toContain("Use the saved payment instructions.");
  });

  it("adds exactly one paragraph and removes only the untouched insertion", () => {
    const original = { text: "Use purchase order 42." };
    const selected = addUnbilledNote(original, paragraph);
    expect(selected.text).toContain("October 2026");
    expect(addUnbilledNote(selected, paragraph)).toBe(selected);
    expect(removeUneditedUnbilledNote(selected)).toEqual(original);
    const newline = editPaymentNote(selected, selected.text + "\n");
    const appended = editPaymentNote(newline, newline.text + "\nThanks again.");
    expect(removeUneditedUnbilledNote(appended).text).toBe(original.text + "\n\nThanks again.");
    const manuallyEntered = { text: paragraph };
    expect(removeUneditedUnbilledNote(addUnbilledNote(manuallyEntered, paragraph))).toEqual(
      manuallyEntered,
    );
  });

  it("keeps sender edits after clearing and does not re-add an edited suggestion", () => {
    const selected = addUnbilledNote({ text: "Keep this." }, paragraph);
    const edited = editPaymentNote(
      selected,
      selected.text.replace("We apologize", "Our team apologizes"),
    );
    expect(removeUneditedUnbilledNote(edited).text).toBe(edited.text);
    expect(addUnbilledNote(removeUneditedUnbilledNote(edited), paragraph).text).toBe(edited.text);
    expect(addUnbilledNote(editPaymentNote(edited, ""), paragraph).text).toBe(paragraph);
  });

  it("prefills editable resend text after a calendar change without asking for a new confirmation", () => {
    const html = render("2026-11", {
      subject: "November invoice follow-up",
      paymentInstructions: paragraph,
    });
    expect(html).not.toContain(label);
    expect(html).toContain(paragraph);
    expect(html).toContain('name="subject"');
    expect(html).toContain('value="November invoice follow-up"');
  });
});
