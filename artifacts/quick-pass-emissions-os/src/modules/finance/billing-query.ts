import { currentBusinessId } from "@/lib/tenancy/scope";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { businessDate } from "@/lib/time";
import { dateString } from "@/lib/validation";
import type { Tx } from "../phase4";
import { collectionPolicy } from "../collections/ledger";

export const BILLING_PAGE_SIZE = 25;
export const billingFilters = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).catch(1).default(1),
  dealershipId: z.string().trim().max(64).optional(),
  status: z
    .enum(["DRAFT", "APPROVED", "SENT", "PAID", "PARTIAL", "OVERDUE", "VOIDED"])
    .optional()
    .catch(undefined),
  start: dateString.optional().catch(undefined),
  end: dateString.optional().catch(undefined),
});
export type BillingFilters = {
  page?: number;
  dealershipId?: string;
  status?: string;
  start?: string;
  end?: string;
};
export function billingPagination(total: number, requestedPage: number) {
  const totalPages = Math.max(1, Math.ceil(total / BILLING_PAGE_SIZE));
  return {
    total,
    page: Math.min(totalPages, requestedPage),
    totalPages,
    pageSize: BILLING_PAGE_SIZE,
  };
}

/** Apply dated, derived statuses BEFORE database pagination, including receipts/reversals. */
export async function invoiceStatusIds(tx: Tx, status: string) {
  const { policy } = await collectionPolicy(tx);
  const today = businessDate(new Date(), policy.timeZone);
  const statuses: Record<string, string> = {
    DRAFT: "Draft",
    APPROVED: "Approved",
    SENT: "Sent",
    PAID: "Paid",
    PARTIAL: "Partially paid",
    OVERDUE: "Overdue",
    VOIDED: "Voided",
  };
  // Raw SQL bypasses the workspace filter, so the business is applied explicitly.
  const businessId = await currentBusinessId();
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT q.id FROM (
      SELECT i.id, COALESCE(p.paid, 0) AS paid, i."totalCents", CASE
        WHEN i."voidDate" IS NOT NULL AND i."voidDate" <= ${today} THEN 'Voided'
        WHEN i.state = 'DRAFT' OR i."approvedAt" IS NULL THEN 'Draft'
        WHEN i."issueDate" > ${today} THEN 'Not issued'
        WHEN i."totalCents" - COALESCE(p.paid, 0) <= 0 THEN 'Paid'
        WHEN i."totalCents" - COALESCE(p.paid, 0) > 0 AND i."dueDate" < ${today} THEN 'Overdue'
        WHEN COALESCE(p.paid, 0) > 0 THEN 'Partially paid'
        WHEN i.state = 'SENT' THEN 'Sent'
        ELSE 'Approved' END AS status
      FROM "DealerInvoice" i
      LEFT JOIN (
        SELECT "invoiceId", SUM("amountCents") AS paid FROM "DealerPayment"
        WHERE date <= ${today} AND "businessId" = ${businessId} GROUP BY "invoiceId"
      ) p ON p."invoiceId" = i.id
      WHERE i."businessId" = ${businessId}
    ) q WHERE q.status = ${statuses[status] ?? ""}
      OR (${status} = 'PARTIAL' AND q.status = 'Overdue' AND q.paid > 0 AND q.paid < q."totalCents")
  `);
  return rows.map((row) => row.id);
}
