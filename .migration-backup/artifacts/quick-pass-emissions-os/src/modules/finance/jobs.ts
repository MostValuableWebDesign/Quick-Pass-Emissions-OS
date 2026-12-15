import { checkDealerCredit, DealerCreditRejected } from "../collections/ledger";
import { db } from "@/lib/db";
import { businessDate } from "@/lib/time";

/** Approves only drafts explicitly flagged when their issue date was future-dated. */
export async function approveDueDraftInvoices(now = new Date()) {
  const today = businessDate(now);
  return db.$transaction(
    async (tx) => {
      // Match Phase 4's lock order so approval cannot race invoice edits or billing.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183504)`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183505)`;

      const dueDrafts = await tx.dealerInvoice.findMany({
        where: {
          state: "DRAFT",
          autoApproveOnIssueDate: true,
          approvedAt: null,
          archivedAt: null,
          voidDate: null,
          issueDate: { lte: today },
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

      let approved = 0;
      for (const invoice of dueDrafts) {
        try {
          await checkDealerCredit(tx, {
            dealershipId: invoice.dealershipId,
            totalCents: invoice.totalCents,
            excludeInvoiceId: invoice.id,
          });
        } catch (error) {
          if (error instanceof DealerCreditRejected) continue;
          throw error;
        }
        const result = await tx.dealerInvoice.updateMany({
          where: {
            id: invoice.id,
            version: invoice.version,
            state: "DRAFT",
            autoApproveOnIssueDate: true,
            approvedAt: null,
            archivedAt: null,
            voidDate: null,
            issueDate: { lte: today },
          },
          data: { state: "APPROVED", approvedAt: now, version: { increment: 1 } },
        });
        if (!result.count) continue;

        await tx.auditLog.create({
          data: {
            actorId: null,
            action: "DEALER_INVOICE_AUTO_APPROVED_ON_ISSUE_DATE",
            entityId: invoice.id,
            details: {
              number: invoice.number,
              issueDate: invoice.issueDate,
              approvalDate: today,
            },
          },
        });
        approved += 1;
      }

      return { approved, date: today };
    },
    { timeout: 30000 },
  );
}
