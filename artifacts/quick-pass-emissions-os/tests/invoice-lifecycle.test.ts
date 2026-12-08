import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
    lineFindMany: vi.fn(),
    resendFindFirst: vi.fn(),
    resendFindUnique: vi.fn(),
    resendUpdate: vi.fn(),
    closeLink: vi.fn(),
  };
  return {
    ...calls,
    tx: {
      auditLog: { findFirst: vi.fn().mockResolvedValue(null) },
      dealerInvoice: {
        findUnique: calls.findUnique,
        findMany: calls.findMany,
        update: calls.update,
        updateMany: calls.updateMany,
        delete: calls.remove,
      },
      dealerService: { updateMany: calls.release },
      dealerInvoiceLine: { deleteMany: calls.removeLines, findMany: calls.lineFindMany },
      dealerInvoiceEmailResend: {
        findFirst: calls.resendFindFirst,
        findUnique: calls.resendFindUnique,
        update: calls.resendUpdate,
      },
    },
  };
});

vi.mock("@/modules/finance/stripe-payments", () => ({
  closeInvoicePaymentLink: mocks.closeLink,
}));
vi.mock("@/modules/business-features/policy", () => ({
  requireEnabledBusinessFeature: async () => {},
}));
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
  readAsActor: async (_actor: string, _roles: string[], work: (tx: unknown) => Promise<unknown>) =>
    work(mocks.tx),
}));
import {
  deleteDraftInvoice,
  finishInvoiceResend,
  reviewInvoice,
  returnSentInvoiceToDraft,
  setInvoiceArchived,
  updateDraftInvoiceIssueDate,
} from "@/modules/finance/service";
import { businessDate } from "@/lib/time";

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
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-26T17:00:00Z"));
    vi.clearAllMocks();
    mocks.findUnique.mockResolvedValue(draft);
    mocks.update.mockResolvedValue({ ...draft, version: 3 });
    mocks.findMany.mockResolvedValue([]);
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.lineFindMany.mockResolvedValue([]);
    mocks.resendFindFirst.mockResolvedValue(null);
  });
  afterEach(() => vi.useRealTimers());

  it("archives without changing balances, payments or service allocations", async () => {
    await setInvoiceArchived("owner", { id: draft.id, version: 2, archived: true });
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: draft.id },
      data: { archivedAt: expect.any(Date), version: { increment: 1 } },
    });
    expect(mocks.release).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("voids an unpaid invoice, closes collection and releases saved services without deleting history", async () => {
    mocks.findUnique.mockResolvedValue({
      ...draft,
      state: "SENT",
      issueDate: businessDate(),
      stripePaymentLink: { state: "OPEN" },
    });
    await reviewInvoice("owner", {
      id: draft.id,
      version: 2,
      decision: "VOID",
      date: businessDate(),
      reference: "",
      reason: "Replace with combined invoice",
    });
    expect(mocks.closeLink).toHaveBeenCalledWith(mocks.tx, draft.id);
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: draft.id },
      data: {
        state: "VOIDED",
        stripePaymentToken: null,
        voidDate: businessDate(),
        voidReason: "Replace with combined invoice",
        version: { increment: 1 },
      },
    });
    expect(mocks.release).toHaveBeenCalledWith({
      where: { invoiceId: draft.id },
      data: { invoiceId: null },
    });
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.removeLines).not.toHaveBeenCalled();
    expect(mocks.audit).toHaveBeenCalledWith(
      mocks.tx,
      "owner",
      "DEALER_INVOICE_VOID",
      draft.id,
      expect.anything(),
    );
  });

  it.each([
    { payments: [{ amountCents: 1000 }] },
    { stripePaymentLink: { state: "PAID" } },
    { version: 3 },
    { archivedAt: new Date() },
    { state: "VOIDED" },
  ])("does not void or release services for unsafe invoice %j", async (changes) => {
    mocks.findUnique.mockResolvedValue({ ...draft, issueDate: businessDate(), ...changes });
    await expect(
      reviewInvoice("owner", {
        id: draft.id,
        version: 2,
        decision: "VOID",
        date: businessDate(),
        reference: "",
        reason: "Replace invoice",
      }),
    ).rejects.toThrow();
    expect(mocks.release).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("leaves services attached when Stripe cannot confirm cancellation", async () => {
    mocks.findUnique.mockResolvedValue({
      ...draft,
      issueDate: businessDate(),
      stripePaymentLink: { state: "OPEN" },
    });
    mocks.closeLink.mockRejectedValueOnce(new Error("Stripe could not confirm cancellation"));
    await expect(
      reviewInvoice("owner", {
        id: draft.id,
        version: 2,
        decision: "VOID",
        date: businessDate(),
        reference: "",
        reason: "Replace invoice",
      }),
    ).rejects.toThrow("Stripe could not confirm");
    expect(mocks.release).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("blocks voiding while an email attempt is unresolved", async () => {
    mocks.findUnique.mockResolvedValue({ ...draft, issueDate: businessDate() });
    mocks.resendFindFirst.mockResolvedValueOnce({ state: "UNCERTAIN" });
    await expect(
      reviewInvoice("owner", {
        id: draft.id,
        version: 2,
        decision: "VOID",
        date: businessDate(),
        reference: "",
        reason: "Replace invoice",
      }),
    ).rejects.toThrow("pending invoice email");
    expect(mocks.release).not.toHaveBeenCalled();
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
    await expect(deleteDraftInvoice("owner", { id: draft.id, version: 2 })).rejects.toThrow(
      "Only an unsent draft",
    );
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it("preserves a saved due date when recording invoice delivery", async () => {
    mocks.findUnique.mockResolvedValue({
      ...draft,
      state: "APPROVED",
      issueDate: "2026-11-10",
      dueDate: "2026-12-17",
      payments: [],
    });
    await reviewInvoice("owner", {
      id: draft.id,
      version: 2,
      decision: "SENT",
      date: "2026-11-17",
      reference: "MANUAL:fixture",
      reason: "Manual delivery confirmed",
    });
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: draft.id },
      data: {
        state: "SENT",
        sentDate: "2026-11-17",
        deliveryReference: "MANUAL:fixture",
        version: { increment: 1 },
      },
    });
  });

  it("updates an active draft issue date and its due date together", async () => {
    const editableDraft = {
      ...draft,
      number: "QP-2026-0099",
      issueDate: "2026-11-10",
      dueDate: "2026-11-25",
      payments: [],
      lines: [{ serviceId: "fixture-service", date: "2026-11-12" }],
      stripePaymentLink: { state: "VOID" },
    };
    mocks.findUnique.mockResolvedValue(editableDraft);
    mocks.update.mockResolvedValue({
      ...editableDraft,
      issueDate: "2026-12-01",
      dueDate: "2026-12-16",
      version: 3,
    });

    await updateDraftInvoiceIssueDate("owner", {
      id: draft.id,
      version: 2,
      issueDate: "2026-12-01",
    });

    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: draft.id },
      data: {
        issueDate: "2026-12-01",
        dueDate: "2026-12-16",
        autoApproveOnIssueDate: true,
        stripePaymentToken: null,
        version: { increment: 1 },
      },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.anything(),
      "owner",
      "DEALER_INVOICE_ISSUE_DATE_UPDATED",
      draft.id,
      expect.objectContaining({ previousIssueDate: "2026-11-10", issueDate: "2026-12-01" }),
    );
  });

  it("requires a draft's Stripe payment link to be canceled before changing its date", async () => {
    mocks.findUnique.mockResolvedValue({
      ...draft,
      issueDate: "2026-11-10",
      number: "QP-2026-0099",
      payments: [],
      lines: [{ serviceId: "fixture-service", date: "2026-11-10" }],
      stripePaymentLink: { state: "OPEN" },
    });
    await expect(
      updateDraftInvoiceIssueDate("owner", {
        id: draft.id,
        version: 2,
        issueDate: "2026-11-20",
      }),
    ).rejects.toThrow("Cancel the online payment link");
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("returns an unpaid sent invoice to draft while retaining its delivery record", async () => {
    mocks.findUnique.mockResolvedValue({
      ...draft,
      state: "SENT",
      version: 5,
      sentDate: "2026-11-17",
      deliveryReference: "GMAIL:original-message",
      payments: [],
      stripePaymentLink: { state: "VOID" },
    });
    mocks.update.mockResolvedValue({ ...draft, state: "DRAFT", version: 6 });

    await returnSentInvoiceToDraft("owner", { id: draft.id, version: 5 });

    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: draft.id },
      data: {
        state: "DRAFT",
        stripePaymentToken: null,
        version: { increment: 1 },
      },
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.anything(),
      "owner",
      "DEALER_INVOICE_RETURNED_TO_DRAFT",
      draft.id,
      expect.objectContaining({
        previousSentDate: "2026-11-17",
        previousDeliveryReference: "GMAIL:original-message",
      }),
    );
  });

  it.each([
    { payments: [{ amountCents: 1000 }] },
    { stripePaymentLink: { state: "OPEN" } },
    { stripePaymentLink: { state: "REVIEW" } },
  ])("blocks returning an invoice to draft with unresolved collection %j", async (changes) => {
    mocks.findUnique.mockResolvedValue({
      ...draft,
      state: "SENT",
      version: 5,
      payments: [],
      stripePaymentLink: { state: "VOID" },
      ...changes,
    });
    await expect(returnSentInvoiceToDraft("owner", { id: draft.id, version: 5 })).rejects.toThrow();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("records a reissued draft as sent after its new email is confirmed", async () => {
    mocks.resendFindUnique.mockResolvedValue({
      id: "attempt",
      invoiceId: draft.id,
      requestId: "6ee9130f-05e8-4fe0-89dc-b675990ac918",
      state: "PREPARING",
      recipient: "billing@example.com",
      invoice: {
        ...draft,
        state: "DRAFT",
        version: 6,
        approvedAt: new Date("2026-11-17T00:00:00Z"),
        approvedBy: "owner",
        sentDate: "2026-11-17",
        deliveryReference: "GMAIL:original-message",
        payments: [],
      },
    });
    mocks.resendUpdate.mockResolvedValue({ state: "SENT" });

    await finishInvoiceResend("owner", {
      requestId: "6ee9130f-05e8-4fe0-89dc-b675990ac918",
      gmailMessageId: "replacement-message",
    });

    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: draft.id, version: 6, state: "DRAFT" },
      data: {
        state: "SENT",
        approvedBy: "owner",
        approvedAt: expect.any(Date),
        sentDate: expect.any(String),
        deliveryReference: "GMAIL:replacement-message",
        version: { increment: 1 },
      },
    });
  });
});
