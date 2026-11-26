import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const calls = {
    findUnique: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    release: vi.fn(),
    removeLines: vi.fn(),
    audit: vi.fn(),
    findMany: vi.fn(),
    updateMany: vi.fn(),
    linkUpdateMany: vi.fn(),
    linkUpdate: vi.fn(),
    reviseStripeInvoiceDueDate: vi.fn(),
  };
  return {
    ...calls,
    tx: {
      dealerInvoice: {
        findUnique: calls.findUnique,
        findMany: calls.findMany,
        update: calls.update,
        updateMany: calls.updateMany,
        delete: calls.remove,
      },
      dealerService: { updateMany: calls.release },
      dealerInvoiceLine: { deleteMany: calls.removeLines },
      dealerInvoicePaymentLink: {
        updateMany: calls.linkUpdateMany,
        update: calls.linkUpdate,
      },
    },
  };
});

vi.mock("@/modules/phase4", () => ({
  BusinessError: class BusinessError extends Error {},
  financeRoles: ["OWNER", "ADMIN"],
  reviewers: ["OWNER", "ADMIN"],
  phase4: async (_actor: string, _roles: string[], work: (tx: unknown) => Promise<unknown>) =>
    work(mocks.tx),
  requireRule: (condition: unknown, message: string) => {
    if (!condition) throw new Error(message);
  },
  audit: mocks.audit,
}));
vi.mock("@/lib/read-as-actor", () => ({
  readAsActor: async (
    _actor: string,
    _roles: string[],
    work: (tx: unknown) => Promise<unknown>,
  ) => work(mocks.tx),
}));
vi.mock("@/modules/finance/stripe-invoice-revisions", () => ({
  reviseStripeInvoiceDueDate: mocks.reviseStripeInvoiceDueDate,
}));

import {
  deleteDraftInvoice,
  recalculateInvoiceDueDates,
  invoiceDueDateBackfillCount,
  reviewInvoice,
  setInvoiceArchived,
} from "@/modules/finance/service";

const draft = {
  id: "fixture-invoice",
  number: "QP-2026-0099",
  version: 2,
  state: "DRAFT",
  approvedAt: null,
  sentDate: null,
  deliveryReference: null,
  archivedAt: null,
  dealershipId: "fixture-dealer",
  totalCents: 1500,
  payments: [],
  lines: [{ serviceId: "fixture-service" }],
};

describe("invoice archive and draft deletion safeguards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findUnique.mockResolvedValue(draft);
    mocks.update.mockResolvedValue({ ...draft, version: 3 });
    mocks.findMany.mockResolvedValue([]);
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.linkUpdateMany.mockResolvedValue({ count: 1 });
    mocks.linkUpdate.mockResolvedValue({});
  });

  it("archives without changing balances, payments or service allocations", async () => {
    await setInvoiceArchived("owner", { id: draft.id, version: 2, archived: true });
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: draft.id },
      data: { archivedAt: expect.any(Date), version: { increment: 1 } },
    });
    expect(mocks.release).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("restores an archived invoice to the active list", async () => {
    mocks.findUnique.mockResolvedValue({ ...draft, archivedAt: new Date() });
    await setInvoiceArchived("owner", { id: draft.id, version: 2, archived: false });
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: draft.id },
      data: { archivedAt: null, version: { increment: 1 } },
    });
  });

  it("releases services and retains an audit record before deleting a draft", async () => {
    await deleteDraftInvoice("owner", { id: draft.id, version: 2 });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.anything(),
      "owner",
      "DEALER_INVOICE_DELETED",
      draft.id,
      expect.objectContaining({ number: draft.number, serviceIds: ["fixture-service"] }),
    );
    expect(mocks.release).toHaveBeenCalledWith({
      where: { invoiceId: draft.id },
      data: { invoiceId: null },
    });
    expect(mocks.removeLines).toHaveBeenCalledWith({ where: { invoiceId: draft.id } });
    expect(mocks.remove).toHaveBeenCalledWith({ where: { id: draft.id } });
  });

  it.each([
    { state: "SENT" },
    { state: "APPROVED" },
    { state: "VOIDED" },
    { approvedAt: new Date() },
    { sentDate: "2026-11-17" },
    { deliveryReference: "GMAIL:fixture" },
    { payments: [{ amountCents: 1500 }] },
    { version: 3 },
  ])("refuses unsafe deletion for %j", async (changes) => {
    mocks.findUnique.mockResolvedValue({ ...draft, ...changes });
    await expect(
      deleteDraftInvoice("owner", { id: draft.id, version: 2 }),
    ).rejects.toThrow("Only an unsent draft");
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it("counts existing invoices whose due date differs from 15 days after issue", async () => {
    mocks.findMany.mockResolvedValue([
      { issueDate: "2026-11-10", dueDate: "2026-12-17" },
      { issueDate: "2026-11-18", dueDate: "2026-12-03" },
    ]);
    await expect(invoiceDueDateBackfillCount("owner")).resolves.toBe(1);
  });

  it("recalculates a draft due date from its issue date and records the change", async () => {
    mocks.findMany.mockResolvedValue([
      {
        id: "invoice-needs-update",
        version: 4,
        state: "DRAFT",
        issueDate: "2026-11-10",
        sentDate: null,
        dueDate: "2026-12-17",
        stripePaymentLink: null,
      },
      {
        id: "invoice-already-correct",
        version: 2,
        state: "SENT",
        issueDate: "2026-11-18",
        sentDate: "2026-11-18",
        dueDate: "2026-12-03",
        stripePaymentLink: null,
      },
    ]);
    mocks.findUnique.mockResolvedValue({
      id: "invoice-needs-update",
      version: 4,
      state: "DRAFT",
      issueDate: "2026-11-10",
      sentDate: null,
      dueDate: "2026-12-17",
      stripePaymentLink: null,
    });
    await expect(recalculateInvoiceDueDates("owner")).resolves.toBe(1);
    expect(mocks.updateMany).toHaveBeenCalledTimes(1);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: {
        id: "invoice-needs-update",
        version: 4,
        state: "DRAFT",
        issueDate: "2026-11-10",
        dueDate: "2026-12-17",
      },
      data: { dueDate: "2026-11-25", version: { increment: 1 } },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.anything(),
      "owner",
      "INVOICE_DUE_DATE_RECALCULATED",
      "invoice-needs-update",
      {
        issueDate: "2026-11-10",
        sentDate: null,
        previousDueDate: "2026-12-17",
        dueDate: "2026-11-25",
        stripeInvoiceRevised: false,
      },
    );
  });

  it("does not mark an invoice sent with a stale Stripe payment page", async () => {
    mocks.findUnique.mockResolvedValue({
      ...draft,
      state: "APPROVED",
      issueDate: "2026-10-01",
      dueDate: "2026-10-31",
      payments: [],
      stripePaymentLink: { state: "OPEN" },
    });
    await expect(
      reviewInvoice("owner", {
        id: draft.id,
        version: 2,
        decision: "SENT",
        date: "2026-10-10",
        reference: "MANUAL:fixture",
        reason: "Manual delivery confirmed",
      }),
    ).rejects.toThrow("Recalculate this invoice's due date and Stripe payment page");
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("revises the linked Stripe invoice and safely reconnects the payment page", async () => {
    const openLink = {
      id: "payment-link",
      state: "OPEN",
      reviewReason: null,
      stripeInvoiceId: "in_old",
      stripeCustomerId: "cus_fixture",
      requestId: "payment-request",
      amountCents: 6000,
    };
    const reviewLink = {
      ...openLink,
      state: "REVIEW",
      reviewReason: "Approved invoice due-date revision in progress.",
    };
    mocks.findMany.mockResolvedValue([
      {
        id: "invoice-needs-update",
        number: "QP-2026-0002",
        version: 4,
        state: "SENT",
        issueDate: "2026-11-10",
        sentDate: "2026-11-17",
        dueDate: "2026-12-17",
        stripePaymentLink: openLink,
      },
    ]);
    mocks.findUnique.mockResolvedValue({
      id: "invoice-needs-update",
      number: "QP-2026-0002",
      version: 4,
      state: "SENT",
      issueDate: "2026-11-10",
      sentDate: "2026-11-17",
      dueDate: "2026-12-17",
      stripePaymentLink: reviewLink,
    });
    mocks.reviseStripeInvoiceDueDate.mockResolvedValue({
      stripeInvoiceId: "in_revised",
      hostedUrl: "https://invoice.stripe.test/revised",
    });

    await expect(recalculateInvoiceDueDates("owner")).resolves.toBe(1);
    expect(mocks.linkUpdateMany).toHaveBeenCalledTimes(2);
    expect(mocks.reviseStripeInvoiceDueDate).toHaveBeenCalledWith({
      invoiceId: "invoice-needs-update",
      invoiceNumber: "QP-2026-0002",
      stripeInvoiceId: "in_old",
      stripeCustomerId: "cus_fixture",
      requestId: "payment-request",
      amountCents: 6000,
      dueDate: "2026-11-25",
    });
    expect(mocks.linkUpdateMany).toHaveBeenLastCalledWith({
      where: {
        id: "payment-link",
        state: "REVIEW",
        reviewReason: "Approved invoice due-date revision in progress.",
        requestId: "payment-request",
        stripeInvoiceId: "in_old",
      },
      data: {
        stripeInvoiceId: "in_revised",
        hostedUrl: "https://invoice.stripe.test/revised",
        state: "OPEN",
        reviewReason: null,
      },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.anything(),
      "owner",
      "INVOICE_DUE_DATE_RECALCULATED",
      "invoice-needs-update",
      expect.objectContaining({ dueDate: "2026-11-25", stripeInvoiceRevised: true }),
    );
  });

  it("keeps the date unchanged and payment page held for retry if Stripe cannot confirm", async () => {
    mocks.findMany.mockResolvedValue([
      {
        id: "invoice-needs-update",
        number: "QP-2026-0002",
        version: 4,
        state: "SENT",
        issueDate: "2026-11-10",
        sentDate: "2026-11-17",
        dueDate: "2026-12-17",
        stripePaymentLink: {
          id: "payment-link",
          state: "OPEN",
          stripeInvoiceId: "in_old",
          stripeCustomerId: "cus_fixture",
          requestId: "payment-request",
          amountCents: 6000,
        },
      },
    ]);
    mocks.reviseStripeInvoiceDueDate.mockRejectedValue(new Error("Provider unavailable"));
    await expect(recalculateInvoiceDueDates("owner")).rejects.toThrow("Provider unavailable");
    expect(mocks.updateMany).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.linkUpdateMany).toHaveBeenCalledTimes(1);
    expect(mocks.linkUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          state: "REVIEW",
          reviewReason: "Approved invoice due-date revision in progress.",
        },
      }),
    );
  });
});
