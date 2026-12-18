import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  proxy: vi.fn(),
  detail: vi.fn(),
  updateIssueDate: vi.fn(),
  record: vi.fn(),
  findSent: vi.fn(),
  revalidate: vi.fn(),
  paymentLink: vi.fn(),
  authorizePayment: vi.fn(),
  stageEmail: vi.fn(),
  raw: vi.fn(),
  beginResend: vi.fn(),
  finishResend: vi.fn(),
  failResend: vi.fn(),
  findResend: vi.fn(),
  pdf: vi.fn(),
}));
vi.mock("@/lib/tenancy/integrations", () => ({
  environmentConnectors: async () => ({ proxy: mocks.proxy }),
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/access", () => ({ currentUser: async () => ({ id: "owner" }) }));
vi.mock("@/lib/time", () => ({
  businessDate: () => "2026-11-17",
  addDays: (date: string, days: number) => {
    const result = new Date(`${date}T00:00:00.000Z`);
    result.setUTCDate(result.getUTCDate() + days);
    return result.toISOString().slice(0, 10);
  },
}));
vi.mock("@/modules/finance/service", () => ({
  invoiceDetail: mocks.detail,
  updateDraftInvoiceIssueDate: mocks.updateIssueDate,
  authorizeInvoicePaymentBeforeSend: mocks.authorizePayment,
  stageInvoiceEmailContent: mocks.stageEmail,
  recordGmailInvoiceSent: mocks.record,
  beginInvoiceResend: mocks.beginResend,
  finishInvoiceResend: mocks.finishResend,
  updateInvoiceResendFailure: mocks.failResend,
}));
vi.mock("@/modules/finance/invoice-document", () => ({
  invoiceIssuer: { email: "qpemissions@gmail.com" },
  invoiceSnapshotSchema: { parse: () => ({ name: "Fixture dealer" }) },
}));
vi.mock("@/modules/finance/invoice-pdf", () => ({
  createInvoicePdf: async (invoice: unknown) => {
    mocks.pdf(invoice);
    return new Uint8Array([1]);
  },
}));
vi.mock("@/modules/finance/stripe-payments", () => ({
  prepareInvoicePaymentLink: mocks.paymentLink,
}));
vi.mock("@/modules/finance/invoice-gmail", () => ({
  findSentGmailMessage: mocks.findSent,
  findSentGmailResendMessage: mocks.findResend,
  invoiceEmailRequestHeader: "X-Quick-Pass-Email-Request-ID",
  invoiceGmailMessageId: () => "<qp-2026-0002@quickpassemissions.com>",
  invoiceGmailRawMessage: mocks.raw,
}));

import {
  addUnbilledNote,
  editPaymentNote,
  previouslyUnbilledSuggestion,
} from "@/modules/finance/invoice-email-note";
import { buildInvoiceEmail } from "@/modules/finance/invoice-email";
import { sendInvoiceFromGmail, sendInvoiceTestToSelf } from "@/app/invoice-email-actions";

const invoice = {
  id: "fixture-invoice",
  dealershipId: "fixture-dealer",
  version: 0,
  number: "QP-2026-0002",
  state: "DRAFT",
  approvedAt: null,
  archivedAt: null,
  totalCents: 1500,
  issueDate: "2026-11-10",
  dueDate: "2026-11-25",
  voidDate: null,
  payments: [],
  lines: [{ date: "2026-11-17" }],
  snapshot: {},
};
const emailRequestId = "5bcf2ed1-84f5-40fd-8fca-ea5875ab5f63";
const form = () => {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    invoiceId: invoice.id,
    recipients: "billing@example.com",
    contactName: "Billing",
    paymentInstructions: "Pay by check",
  }))
    data.set(key, value);
  return data;
};

describe("confirmed Gmail invoice send", () => {
  it("applies the selected draft issue date before preparing the email and payment page", async () => {
    const updatedInvoice = {
      ...invoice,
      version: 1,
      issueDate: "2026-11-17",
      dueDate: "2026-12-02",
    };
    mocks.detail
      .mockResolvedValueOnce({ invoice, demo: false })
      .mockResolvedValueOnce({ invoice: updatedInvoice, demo: false })
      .mockResolvedValueOnce({ invoice: updatedInvoice, demo: false });
    mocks.updateIssueDate.mockResolvedValue(updatedInvoice);
    const data = form();
    data.set("issueDate", "2026-11-17");

    expect(await sendInvoiceFromGmail(null, data)).toMatchObject({ ok: true, sent: true });
    expect(mocks.updateIssueDate).toHaveBeenCalledWith("owner", {
      id: invoice.id,
      version: invoice.version,
      issueDate: "2026-11-17",
    });
    expect(mocks.pdf).toHaveBeenCalledWith(
      expect.objectContaining({ issueDate: "2026-11-17", dueDate: "2026-12-02" }),
    );
    expect(mocks.updateIssueDate.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.paymentLink.mock.invocationCallOrder[0]!,
    );
    expect(mocks.record).toHaveBeenCalledWith("owner", {
      id: invoice.id,
      version: 1,
      date: "2026-11-17",
      reference: "GMAIL:confirmed-gmail-id",
      emailRequestId,
    });
  });

  it("uses a selected draft date before sending a test copy with a real payment link", async () => {
    const updatedInvoice = {
      ...invoice,
      version: 1,
      issueDate: "2026-11-17",
      dueDate: "2026-12-02",
    };
    mocks.detail
      .mockResolvedValueOnce({ invoice, demo: false })
      .mockResolvedValueOnce({ invoice: updatedInvoice, demo: false });
    mocks.updateIssueDate.mockResolvedValue(updatedInvoice);
    const data = form();
    data.set("issueDate", "2026-11-17");

    expect(await sendInvoiceTestToSelf(null, data)).toMatchObject({ ok: true, sent: true });
    expect(mocks.updateIssueDate).toHaveBeenCalledWith("owner", {
      id: invoice.id,
      version: invoice.version,
      issueDate: "2026-11-17",
    });
    expect(mocks.pdf).toHaveBeenCalledWith(
      expect.objectContaining({ issueDate: "2026-11-17", dueDate: "2026-12-02" }),
    );
    expect(mocks.updateIssueDate.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.paymentLink.mock.invocationCallOrder[0]!,
    );
  });

  it("does not email or prepare payment for a future-dated invoice", async () => {
    const futureInvoice = {
      ...invoice,
      issueDate: "2026-11-20",
      dueDate: "2026-12-05",
    };
    mocks.detail.mockResolvedValue({ invoice: futureInvoice, demo: false });
    const data = form();
    data.set("issueDate", futureInvoice.issueDate);

    expect(await sendInvoiceFromGmail(null, data)).toMatchObject({
      ok: false,
      message: expect.stringContaining("cannot be emailed before its issue date"),
    });
    expect(mocks.proxy).not.toHaveBeenCalled();
    expect(mocks.paymentLink).not.toHaveBeenCalled();
    expect(mocks.raw).not.toHaveBeenCalled();
  });

  it("does not send a test email or create a payment link before the issue date", async () => {
    const futureInvoice = {
      ...invoice,
      issueDate: "2026-11-20",
      dueDate: "2026-12-05",
    };
    mocks.detail.mockResolvedValue({ invoice: futureInvoice, demo: false });
    const data = form();
    data.set("issueDate", futureInvoice.issueDate);

    expect(await sendInvoiceTestToSelf(null, data)).toMatchObject({
      ok: false,
      message: expect.stringContaining("cannot be emailed before its issue date"),
    });
    expect(mocks.proxy).not.toHaveBeenCalled();
    expect(mocks.authorizePayment).not.toHaveBeenCalled();
    expect(mocks.paymentLink).not.toHaveBeenCalled();
    expect(mocks.raw).not.toHaveBeenCalled();
  });

  it("authorizes real payment for a test copy without emailing the dealer or marking it sent", async () => {
    const data = form();
    data.set("includeBcc", "on");
    data.append("recipients", "another-dealership-contact@example.com");

    expect(await sendInvoiceTestToSelf(null, data)).toMatchObject({
      ok: true,
      sent: true,
      message: expect.stringContaining("qpemissions@gmail.com only"),
      previewPaymentUrl: "https://app.example.test/api/invoices/pay/test-token",
    });
    expect(mocks.raw).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "qpemissions@gmail.com",
        includeBcc: false,
        testOnly: true,
        subject: expect.stringContaining("[TEST COPY]"),
        body: expect.stringContaining("https://app.example.test/api/invoices/pay/test-token"),
      }),
    );
    expect(mocks.raw.mock.calls[0]?.[0].body).toContain(
      "does not send the invoice to the dealership",
    );
    expect(mocks.pdf).toHaveBeenCalledWith(expect.objectContaining({ dueDate: "2026-11-25" }));
    expect(mocks.paymentLink).toHaveBeenCalledWith("owner", invoice.id, {
      expectedBalanceCents: 1500,
    });
    expect(mocks.authorizePayment).toHaveBeenCalledWith("owner", invoice.id);
    expect(mocks.authorizePayment.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.paymentLink.mock.invocationCallOrder[0]!,
    );
    expect(mocks.record).not.toHaveBeenCalled();
    expect(mocks.finishResend).not.toHaveBeenCalled();
  });

  it("uses the edited preview wording and subject in the mocked test payload", async () => {
    const suggestion = previouslyUnbilledSuggestion("2026-09", invoice.issueDate)!;
    const inserted = addUnbilledNote({ text: "Please reference our purchase order." }, suggestion);
    const { text: paymentInstructions } = editPaymentNote(
      inserted,
      inserted.text.replace(
        "We apologize for the delay in billing.",
        "Thank you for your patience.",
      ),
    );
    const subject = "September inspection follow-up";
    const formData = form();
    formData.set("paymentInstructions", paymentInstructions);
    formData.set("subject", subject);
    const result = await sendInvoiceTestToSelf(null, formData);
    expect(result.ok).toBe(true);
    const preview = buildInvoiceEmail(
      {
        number: invoice.number,
        dealershipName: "Fixture dealer",
        dueDate: invoice.dueDate,
        serviceDates: invoice.lines.map((line) => line.date),
        remainingCents: invoice.totalCents,
      },
      {
        paymentInstructions,
        subject,
        senderName: "",
        senderPhone: "",
        senderEmail: "qpemissions@gmail.com",
      },
      "https://app.example.test/api/invoices/pay/test-token",
    );
    expect(mocks.raw).toHaveBeenCalledWith(
      expect.objectContaining({
        testOnly: true,
        subject: `[TEST COPY] ${preview.subject}`,
        body: expect.stringContaining(preview.body),
      }),
    );
    expect(preview.body).toContain("Please reference our purchase order.");
    expect(preview.body).toContain("Thank you for your patience.");
    expect(preview.body.match(/During a review of our records/g)).toHaveLength(1);
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("does not prepare or email a payment link when authorization fails", async () => {
    mocks.authorizePayment.mockRejectedValue(new Error("Not authorized"));
    expect(await sendInvoiceTestToSelf(null, form())).toMatchObject({ ok: false });
    expect(mocks.paymentLink).not.toHaveBeenCalled();
    expect(mocks.raw).not.toHaveBeenCalled();
  });

  it("uses an existing invoice's saved due date in a test copy", async () => {
    mocks.detail.mockResolvedValue({
      invoice: { ...invoice, dueDate: "2026-12-17" },
      demo: false,
    });
    expect(await sendInvoiceTestToSelf(null, form())).toMatchObject({ ok: true, sent: true });
    expect(mocks.pdf).toHaveBeenCalledWith(expect.objectContaining({ dueDate: "2026-12-17" }));
  });

  it("uses an existing invoice's saved due date when sending to the dealership", async () => {
    mocks.detail.mockResolvedValue({
      invoice: { ...invoice, dueDate: "2026-12-17" },
      demo: false,
    });
    expect(await sendInvoiceFromGmail(null, form())).toMatchObject({ ok: true, sent: true });
    expect(mocks.pdf).toHaveBeenCalledWith(expect.objectContaining({ dueDate: "2026-12-17" }));
    expect(mocks.record).toHaveBeenCalledWith("owner", expect.objectContaining({ id: invoice.id }));
  });

  it("sends an already-paid authorized invoice without requesting another payment", async () => {
    mocks.detail.mockResolvedValue({
      invoice: {
        ...invoice,
        state: "APPROVED",
        approvedAt: new Date(),
        payments: [{ amountCents: 1500, date: "2026-11-16" }],
        issueDate: "2026-11-15",
        dueDate: "2026-11-30",
      },
      demo: false,
    });
    expect(await sendInvoiceFromGmail(null, form())).toMatchObject({ ok: true, sent: true });
    expect(mocks.paymentLink).not.toHaveBeenCalled();
    expect(mocks.raw).toHaveBeenCalledWith(
      expect.objectContaining({ body: expect.stringContaining("Outstanding balance: $0.00") }),
    );
  });

  it("uses the remaining balance on a partially paid resend without recording another payment", async () => {
    mocks.detail.mockResolvedValue({
      invoice: {
        ...invoice,
        state: "SENT",
        approvedAt: new Date(),
        payments: [{ amountCents: 500, date: "2026-11-17" }],
      },
      demo: false,
    });
    const requestId = "6ee9130f-05e8-4fe0-89dc-b675990ac918";
    mocks.beginResend.mockResolvedValue({
      status: "READY",
      attempt: { id: "attempt", requestId, createdAt: new Date() },
    });
    mocks.findResend.mockResolvedValue(null);
    const data = form();
    data.set("sendMode", "RESEND");
    data.set("resendRequestId", requestId);
    expect(await sendInvoiceFromGmail(null, data)).toMatchObject({ ok: true, sent: true });
    expect(mocks.raw).toHaveBeenCalledWith(
      expect.objectContaining({ body: expect.stringContaining("Outstanding balance: $10.00") }),
    );
    expect(mocks.paymentLink).toHaveBeenCalledWith("owner", invoice.id, {
      expectedBalanceCents: 1000,
    });
    expect(mocks.raw.mock.calls[0]?.[0].body).toContain(
      "Original total: $15.00\n- Payments received: $5.00",
    );
    expect(mocks.raw.mock.calls[0]?.[0].body).toContain(
      "Pay by card using the secure Stripe link: https://app.example.test/api/invoices/pay/test-token",
    );
    expect(mocks.pdf).toHaveBeenCalledWith(
      expect.objectContaining({
        totalCents: 1500,
        paidCents: 500,
        remainingCents: 1000,
        dueDate: invoice.dueDate,
      }),
    );
    expect(mocks.record).not.toHaveBeenCalled();
  });
  it("resends the same sent invoice without issuing another invoice", async () => {
    mocks.detail.mockResolvedValue({
      invoice: { ...invoice, state: "SENT", approvedAt: new Date() },
      demo: false,
    });
    const requestId = "6ee9130f-05e8-4fe0-89dc-b675990ac918";
    mocks.beginResend.mockResolvedValue({
      status: "READY",
      attempt: { id: "attempt", requestId, createdAt: new Date() },
    });
    mocks.findResend.mockResolvedValue(null);
    const data = form();
    data.set("sendMode", "RESEND");
    data.set("resendRequestId", requestId);
    const result = await sendInvoiceFromGmail(null, data);
    expect(result.ok).toBe(true);
    expect(mocks.finishResend).toHaveBeenCalledWith("owner", {
      requestId,
      gmailMessageId: "confirmed-gmail-id",
    });
    expect(mocks.record).not.toHaveBeenCalled();
    expect(mocks.raw).toHaveBeenCalledWith(
      expect.objectContaining({ resendRequestId: requestId, invoiceNumber: invoice.number }),
    );
  });
  it("tracks a draft returned from sent status as a new delivery", async () => {
    const requestId = "6ee9130f-05e8-4fe0-89dc-b675990ac918";
    mocks.detail.mockResolvedValue({
      invoice: {
        ...invoice,
        state: "DRAFT",
        approvedAt: new Date(),
        sentDate: "2026-11-17",
        deliveryReference: "GMAIL:original-message",
        dueDate: "2026-11-25",
      },
      demo: false,
    });
    mocks.beginResend.mockResolvedValue({
      status: "READY",
      attempt: { id: "attempt", requestId, createdAt: new Date() },
    });
    mocks.findResend.mockResolvedValue(null);
    const data = form();
    data.set("sendMode", "REISSUE");
    data.set("resendRequestId", requestId);

    expect(await sendInvoiceFromGmail(null, data)).toMatchObject({
      ok: true,
      sent: true,
      message: expect.stringContaining("sent again"),
    });
    expect(mocks.beginResend).toHaveBeenCalledWith("owner", {
      invoiceId: invoice.id,
      requestId,
      recipient: "billing@example.com",
      emailContent: { subject: "", paymentInstructions: "Pay by check" },
    });
    expect(mocks.raw).toHaveBeenCalledWith(expect.objectContaining({ resendRequestId: requestId }));
    expect(mocks.finishResend).toHaveBeenCalledWith("owner", {
      requestId,
      gmailMessageId: "confirmed-gmail-id",
    });
  });
  it("requires the tracked send-again mode for a draft with delivery history", async () => {
    mocks.detail.mockResolvedValue({
      invoice: {
        ...invoice,
        state: "DRAFT",
        approvedAt: new Date(),
        sentDate: "2026-11-17",
        deliveryReference: "GMAIL:original-message",
      },
      demo: false,
    });

    expect(await sendInvoiceFromGmail(null, form())).toMatchObject({
      ok: false,
      message: expect.stringContaining("tracked send-again action"),
    });
    expect(mocks.raw).not.toHaveBeenCalled();
    expect(mocks.beginResend).not.toHaveBeenCalled();
  });
  it("does not send another email when an earlier resend is uncertain", async () => {
    mocks.detail.mockResolvedValue({
      invoice: { ...invoice, state: "SENT", approvedAt: new Date() },
      demo: false,
    });
    const requestId = "6ee9130f-05e8-4fe0-89dc-b675990ac918";
    mocks.beginResend.mockResolvedValue({
      status: "RECONCILE",
      attempt: {
        id: "attempt",
        requestId,
        recipient: "billing@example.com",
        createdAt: new Date(),
      },
    });
    mocks.findResend.mockResolvedValue(null);
    const data = form();
    data.set("sendMode", "RESEND");
    data.set("resendRequestId", requestId);
    expect(await sendInvoiceFromGmail(null, data)).toMatchObject({ ok: false, uncertain: true });
    expect(mocks.proxy.mock.calls.some((call) => call[1].endsWith("/send"))).toBe(false);
    expect(mocks.record).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.detail.mockResolvedValue({ invoice, demo: false });
    mocks.record.mockResolvedValue({ ...invoice, state: "SENT" });
    mocks.stageEmail.mockResolvedValue(emailRequestId);
    mocks.findSent.mockResolvedValue(null);
    mocks.paymentLink.mockResolvedValue({
      hostedUrl: "https://app.example.test/api/invoices/pay/test-token",
    });
    mocks.raw.mockReturnValue("encoded-message");
    mocks.proxy.mockImplementation(async (_service: string, path: string) =>
      Response.json(
        path.endsWith("/profile")
          ? { emailAddress: "qpemissions@gmail.com" }
          : path.includes("format=metadata")
            ? { payload: { headers: [{ name: "To", value: "billing@example.com" }] } }
            : { id: "confirmed-gmail-id" },
      ),
    );
  });

  it("records confirmed sends and refreshes both invoice and dealership views", async () => {
    const result = await sendInvoiceFromGmail(null, form());
    expect(result).toMatchObject({ ok: true, sent: true });
    expect(mocks.raw).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.stringContaining("https://app.example.test/api/invoices/pay/test-token"),
      }),
    );
    expect(mocks.record).toHaveBeenCalledWith("owner", {
      id: invoice.id,
      version: 0,
      date: "2026-11-17",
      reference: "GMAIL:confirmed-gmail-id",
      emailRequestId,
    });
    expect(mocks.stageEmail).toHaveBeenCalledWith("owner", invoice.id, {
      subject: "",
      paymentInstructions: "Pay by check",
    });
    expect(mocks.raw).toHaveBeenCalledWith(expect.objectContaining({ emailRequestId }));
    expect(mocks.pdf).toHaveBeenCalledWith(expect.objectContaining({ dueDate: "2026-11-25" }));
    for (const path of [
      "/invoices",
      `/invoices/${invoice.id}`,
      "/dealerships",
      "/dealerships/fixture-dealer",
    ])
      expect(mocks.revalidate).toHaveBeenCalledWith(path);
  });

  it("sends one message to every selected dealership contact", async () => {
    const data = form();
    data.append("recipients", "accounts@example.com");
    const result = await sendInvoiceFromGmail(null, data);
    expect(result).toMatchObject({ ok: true, sent: true });
    expect(mocks.raw).toHaveBeenCalledWith(
      expect.objectContaining({ to: "billing@example.com, accounts@example.com" }),
    );
  });

  it("never sends Gmail if an exact-balance payment link cannot be prepared", async () => {
    mocks.paymentLink.mockRejectedValue(new Error("provider unavailable"));
    expect(await sendInvoiceFromGmail(null, form())).toMatchObject({ ok: false });
    expect(mocks.proxy.mock.calls.some((call) => call[1].endsWith("/messages/send"))).toBe(false);
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("reconciles an existing sent email without sending another", async () => {
    mocks.findSent.mockResolvedValue("existing-message");
    expect(await sendInvoiceFromGmail(null, form())).toMatchObject({ ok: true, sent: true });
    expect(mocks.record).toHaveBeenCalledWith(
      "owner",
      expect.objectContaining({
        reference: "GMAIL:existing-message",
      }),
    );
    expect(mocks.proxy.mock.calls.some((call) => call[1].endsWith("/messages/send"))).toBe(false);
  });

  it("reconciles confirmed wording using Gmail's request ID instead of unsent edits", async () => {
    mocks.findSent.mockResolvedValue("existing-message");
    mocks.proxy.mockImplementation(async (_service: string, path: string) =>
      Response.json(
        path.endsWith("/profile")
          ? { emailAddress: "qpemissions@gmail.com" }
          : {
              payload: {
                headers: [
                  { name: "To", value: "billing@example.com" },
                  { name: "X-Quick-Pass-Email-Request-ID", value: emailRequestId },
                ],
              },
            },
      ),
    );
    const data = form();
    data.set("paymentInstructions", "Edited after the original send.");
    expect(await sendInvoiceFromGmail(null, data)).toMatchObject({ ok: true, sent: true });
    expect(mocks.record).toHaveBeenCalledWith("owner", {
      id: invoice.id,
      version: 0,
      date: "2026-11-17",
      reference: "GMAIL:existing-message",
      emailRequestId,
    });
    expect(mocks.stageEmail).not.toHaveBeenCalled();
    expect(mocks.raw).not.toHaveBeenCalled();
  });

  it("does not mark a rejected send as sent", async () => {
    mocks.proxy.mockImplementation(async (_service: string, path: string) =>
      path.endsWith("/profile")
        ? Response.json({ emailAddress: "qpemissions@gmail.com" })
        : new Response(null, { status: 400 }),
    );
    expect(await sendInvoiceFromGmail(null, form())).toMatchObject({ ok: false });
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("blocks retries when Gmail sent the email but status recording failed", async () => {
    mocks.record.mockRejectedValue(new Error("write unavailable"));
    expect(await sendInvoiceFromGmail(null, form())).toMatchObject({
      ok: false,
      sent: true,
      uncertain: true,
    });
  });
});
