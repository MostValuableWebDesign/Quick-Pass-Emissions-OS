import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    $executeRaw: vi.fn(),
    dealerInvoice: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    auditLog: { create: vi.fn() },
  };
  return { tx, transaction: vi.fn(), credit: vi.fn() };
});

vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));
vi.mock("@/lib/time", () => ({
  businessDate: (date: Date) => date.toISOString().slice(0, 10),
}));

vi.mock("@/modules/collections/ledger", () => ({
  checkDealerCredit: mocks.credit,
  DealerCreditRejected: class extends Error {},
}));

import { DealerCreditRejected } from "@/modules/collections/ledger";
import { approveDueDraftInvoices } from "@/modules/finance/jobs";

describe("future invoice auto-approval job", () => {
  const now = new Date("2026-12-15T17:00:00.000Z");
  const draft = {
    id: "future-draft",
    number: "QP-2026-0042",
    issueDate: "2026-12-15",
    version: 4,
    dealershipId: "dealer",
    totalCents: 1200,
  };

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.transaction.mockImplementation(async (work: (tx: typeof mocks.tx) => Promise<unknown>) =>
      work(mocks.tx),
    );
    mocks.tx.dealerInvoice.findMany.mockResolvedValue([draft]);
    mocks.tx.dealerInvoice.updateMany.mockResolvedValue({ count: 1 });
  });

  it("approves only flagged drafts on or after their issue date and records an audit event", async () => {
    await expect(approveDueDraftInvoices(now)).resolves.toEqual({
      approved: 1,
      date: "2026-12-15",
    });

    expect(mocks.tx.$executeRaw).toHaveBeenCalledTimes(2);
    expect(mocks.tx.dealerInvoice.findMany).toHaveBeenCalledWith({
      where: {
        state: "DRAFT",
        autoApproveOnIssueDate: true,
        approvedAt: null,
        archivedAt: null,
        voidDate: null,
        issueDate: { lte: "2026-12-15" },
      },
      orderBy: [{ issueDate: "asc" }, { id: "asc" }],
      select: {
        id: true,
        number: true,
        issueDate: true,
        version: true,
        dealershipId: true,
        totalCents: true,
      },
    });
    expect(mocks.tx.dealerInvoice.updateMany).toHaveBeenCalledWith({
      where: {
        id: draft.id,
        version: draft.version,
        state: "DRAFT",
        autoApproveOnIssueDate: true,
        approvedAt: null,
        archivedAt: null,
        voidDate: null,
        issueDate: { lte: "2026-12-15" },
      },
      data: {
        state: "APPROVED",
        approvedAt: now,
        version: { increment: 1 },
      },
    });
    expect(mocks.tx.auditLog.create).toHaveBeenCalledWith({
      data: {
        actorId: null,
        action: "DEALER_INVOICE_AUTO_APPROVED_ON_ISSUE_DATE",
        entityId: draft.id,
        details: {
          number: draft.number,
          issueDate: draft.issueDate,
          approvalDate: "2026-12-15",
        },
      },
    });
  });

  it("leaves a draft pending when credit requires an authorized override", async () => {
    mocks.credit.mockRejectedValue(new DealerCreditRejected("Credit hold"));
    await expect(approveDueDraftInvoices(now)).resolves.toEqual({
      approved: 0,
      date: "2026-12-15",
    });
    expect(mocks.tx.dealerInvoice.updateMany).not.toHaveBeenCalled();
    expect(mocks.tx.auditLog.create).not.toHaveBeenCalled();
  });

  it("does not audit or count an invoice changed by another operation", async () => {
    mocks.tx.dealerInvoice.updateMany.mockResolvedValue({ count: 0 });

    await expect(approveDueDraftInvoices(now)).resolves.toEqual({
      approved: 0,
      date: "2026-12-15",
    });
    expect(mocks.tx.auditLog.create).not.toHaveBeenCalled();
  });
});
