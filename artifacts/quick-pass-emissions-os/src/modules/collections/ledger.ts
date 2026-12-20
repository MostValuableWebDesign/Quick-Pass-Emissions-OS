import { Prisma } from "@prisma/client";
import { businessDate } from "@/lib/time";
import { currentBusinessId } from "@/lib/tenancy/scope";
import { audit, BusinessError, type Tx } from "../phase4";
import { sumCents } from "../finance/rules";
import { accountStanding, defaultPolicy, policySchema, signedDays } from "./rules";

export async function collectionPolicy(tx: Tx) {
  const businessId = await currentBusinessId();
  const row = await tx.dealerCollectionPolicy.findUnique({ where: { businessId } });
  // Keep the previously saved reporting time zone as the legacy collection
  // default, even though operations reports have been retired.
  const timing = row
    ? null
    : await tx.summarySchedule.findFirst({
        where: { key: "daily" },
        orderBy: { revision: "desc" },
        select: { timeZone: true },
      });
  return {
    row,
    policy: row
      ? policySchema.parse(row.settings)
      : { ...defaultPolicy, ...(timing ? { timeZone: timing.timeZone } : {}) },
    businessId,
  };
}

type BalanceRow = {
  id: string;
  dealershipId: string;
  number: string;
  issueDate: string;
  dueDate: string;
  state: "APPROVED" | "SENT";
  totalCents: number;
  paid: bigint;
  paused: boolean;
};

export async function collectionBalances(
  tx: Tx,
  today: string,
  dealershipId?: string,
  receiptCutoff: string | null = today,
) {
  const businessId = await currentBusinessId();
  // Aggregate signed payments with the same recognition and date rules as receivable().
  // Raw SQL always carries the verified business on every relation.
  const rows = await tx.$queryRaw<BalanceRow[]>(Prisma.sql`
    SELECT i.id, i."dealershipId", i.number, i."issueDate", i."dueDate", i.state,
           i."totalCents", COALESCE(p.paid, 0) AS paid, pause."invoiceId" IS NOT NULL AS paused
    FROM "DealerInvoice" i
    LEFT JOIN LATERAL (
      SELECT SUM(p."amountCents") AS paid FROM "DealerPayment" p
      WHERE p."invoiceId" = i.id AND p."businessId" = ${businessId} ${receiptCutoff ? Prisma.sql`AND p.date <= ${receiptCutoff}` : Prisma.empty}
    ) p ON TRUE
    LEFT JOIN "DealerCollectionInvoicePause" pause ON pause."invoiceId" = i.id AND pause."businessId" = ${businessId}
    WHERE i."businessId" = ${businessId}
      ${dealershipId ? Prisma.sql`AND i."dealershipId" = ${dealershipId}` : Prisma.empty}
      AND i.state IN ('APPROVED', 'SENT') AND i."approvedAt" IS NOT NULL
      AND i."issueDate" <= ${today} AND (i."voidDate" IS NULL OR i."voidDate" > ${today})
      AND i."totalCents" > COALESCE(p.paid, 0)
    ORDER BY i."dueDate", i.id`);
  return rows.map(({ paid, ...row }) => ({
    ...row,
    paidCents: Number(paid),
    remainingCents: row.totalCents - Number(paid),
    days: Math.max(0, signedDays(row.dueDate, today)),
  }));
}

export type CollectionInvoice = Awaited<ReturnType<typeof collectionBalances>>[number];

export function ledgerTotals(invoices: CollectionInvoice[]) {
  const overdue = invoices.filter((invoice) => invoice.days > 0);
  return {
    outstanding: sumCents(invoices.map((invoice) => invoice.remainingCents)),
    overdue: sumCents(overdue.map((invoice) => invoice.remainingCents)),
    oldestDays: overdue.reduce((max, invoice) => Math.max(max, invoice.days), 0),
    overdueCount: overdue.length,
  };
}

/** Caller holds the existing Phase 4 finance locks. Reserve other drafts as committed credit. */
export class DealerCreditRejected extends BusinessError {}

export async function checkDealerCredit(
  tx: Tx,
  input: {
    dealershipId: string;
    totalCents: number;
    excludeInvoiceId?: string;
    actorId?: string;
    overrideReason?: string;
  },
) {
  const account = await tx.dealerCollectionAccount.findUnique({
    where: { dealershipId: input.dealershipId },
  });
  const { policy, row } = await collectionPolicy(tx);
  if (
    !account?.manualHold &&
    !policy.automaticHold &&
    !policy.requireApproval &&
    !(policy.enforceLimit && account?.creditLimitCents != null)
  )
    return;
  const today = businessDate(new Date(), policy.timeZone);
  const invoices = (await collectionBalances(tx, today, input.dealershipId)).filter(
    (item) => item.id !== input.excludeInvoiceId,
  );
  const totals = ledgerTotals(invoices);
  const standing = accountStanding(policy, account, totals.oldestDays, totals.outstanding);
  let restriction =
    standing === "HOLD"
      ? "This dealership is on credit hold."
      : standing === "DELINQUENT" && policy.requireApproval
        ? "Additional credit requires manager approval."
        : "";
  const limit = account?.creditLimitCents;
  if (policy.enforceLimit && limit != null && !restriction) {
    // Future-dated approvals do not qualify as receivables yet, but consume credit.
    const reserved = await tx.dealerInvoice.aggregate({
      where: {
        dealershipId: input.dealershipId,
        id: { not: input.excludeInvoiceId ?? "" },
        voidDate: null,
        OR: [{ state: "DRAFT" }, { state: { in: ["APPROVED", "SENT"] }, issueDate: { gt: today } }],
      },
      _sum: { totalCents: true },
    });
    const projected = sumCents([
      totals.outstanding,
      reserved._sum.totalCents ?? 0,
      input.totalCents,
    ]);
    if (projected > limit)
      restriction = "The projected balance exceeds this dealership’s credit limit.";
  }
  if (!restriction) return;
  const terms = {
    policyVersion: row?.version ?? 0,
    accountVersion: account?.version ?? 0,
    invoiceId: input.excludeInvoiceId ?? null,
    cents: input.totalCents,
  };
  if (!input.overrideReason?.trim() && input.excludeInvoiceId) {
    const prior = await tx.auditLog.findFirst({
      where: {
        entityId: input.dealershipId,
        action: "DEALER_COLLECTION_CREDIT_OVERRIDE",
        AND: Object.entries(terms).map(([key, value]) => ({
          details: { path: [key], equals: value! },
        })),
      },
      select: { id: true },
    });
    if (prior) return;
  }
  if (!input.actorId || !input.overrideReason?.trim())
    throw new DealerCreditRejected(
      `${restriction} Use upfront payment for new services or record an authorized credit override with a reason.`,
    );
  await audit(tx, input.actorId, "DEALER_COLLECTION_CREDIT_OVERRIDE", input.dealershipId, {
    ...terms,
    reason: input.overrideReason,
    restriction,
  });
}
