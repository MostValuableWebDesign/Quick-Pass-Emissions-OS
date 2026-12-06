import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { id } from "@/lib/validation";
import { audit, phase4, requireRule } from "../phase4";
import { invoiceTotals } from "./rules";
import { businessInvoicePrefix, formatInvoiceNumber, nextInvoiceSequence } from "./invoice-number";

/** Explicit draft correction only. Never invoked by page reads or the monthly worker. */
export async function splitDraftInvoiceByMonth(actorId: string, input: unknown) {
  const data = z.object({ id, version: z.number().int().min(0) }).parse(input);
  return phase4(actorId, ["OWNER"], async (tx) => {
    const row = await tx.dealerInvoice.findUnique({
      where: { id: data.id },
      include: { lines: true, payments: true, stripePaymentLink: true, emailResends: true },
    });
    requireRule(row?.version === data.version, "Invoice changed. Refresh and review.");
    requireRule(
      row.state === "DRAFT" &&
        !row.sentDate &&
        !row.deliveryReference &&
        !row.approvedAt &&
        !row.archivedAt &&
        !row.stripePaymentToken &&
        !row.stripePaymentLink &&
        !row.payments.length &&
        !row.emailResends.length,
      "Only unsent drafts without payment or delivery history can be separated by month.",
    );
    const sentHistory = await tx.auditLog.count({
      where: {
        entityId: row.id,
        action: { in: ["DEALER_INVOICE_SENT", "DEALER_INVOICE_RETURNED_TO_DRAFT"] },
      },
    });
    requireRule(
      sentHistory === 0,
      "Previously sent invoices are not changed by monthly draft correction.",
    );
    requireRule(row.lines.length > 0, "This draft has no services.");
    const months = [...new Set(row.lines.map((line) => line.date.slice(0, 7)))].sort();
    const lines = row.lines;
    const invoices = [];
    for (const [index, billingMonth] of months.entries()) {
      const group = lines.filter((line) => line.date.startsWith(`${billingMonth}-`));
      const { subtotalCents, taxCents, totalCents } = invoiceTotals(group, row.taxBps, 5000);
      const totals = { subtotalCents, taxCents, totalCents };
      if (index === 0) {
        invoices.push(
          await tx.dealerInvoice.update({
            where: { id: row.id },
            data: { billingMonth, ...totals, version: { increment: 1 } },
          }),
        );
      } else {
        const year = row.issueDate.slice(0, 4);
        const prefix = await businessInvoicePrefix();
        const numbers = (
          await tx.dealerInvoice.findMany({
            where: { number: { startsWith: `${prefix}-${year}-` } },
            select: { number: true },
          })
        ).map((invoice) => invoice.number);
        const deleted = await tx.auditLog.findMany({
          where: { action: "DEALER_INVOICE_DELETED" },
          select: { details: true },
        });
        for (const entry of deleted) {
          const details = entry.details as Record<string, unknown> | null;
          if (details && typeof details.number === "string") numbers.push(details.number);
        }
        const invoice = await tx.dealerInvoice.create({
          data: {
            dealershipId: row.dealershipId,
            issueDate: row.issueDate,
            dueDate: row.dueDate,
            autoApproveOnIssueDate: row.autoApproveOnIssueDate,
            taxBps: row.taxBps,
            notes: row.notes,
            createdBy: row.createdBy,
            snapshot: row.snapshot as Prisma.InputJsonValue,
            number: formatInvoiceNumber(year, nextInvoiceSequence(year, numbers, prefix), prefix),
            billingMonth,
            ...totals,
            version: 0,
            lines: {
              create: group.map((line) => ({
                serviceId: line.serviceId,
                date: line.date,
                description: line.description,
                quantity: line.quantity,
                unitCents: line.unitCents,
                amountCents: line.amountCents,
              })),
            },
          },
        });
        const moved = await tx.dealerService.updateMany({
          where: {
            id: { in: group.map((line) => line.serviceId) },
            invoiceId: row.id,
            voidDate: null,
          },
          data: { invoiceId: invoice.id },
        });
        requireRule(
          moved.count === group.length,
          "Service allocation changed. No draft changes were saved.",
        );
        await tx.dealerInvoiceLine.deleteMany({
          where: { id: { in: group.map((line) => line.id) }, invoiceId: row.id },
        });
        invoices.push(invoice);
      }
    }
    await audit(tx, actorId, "DEALER_DRAFT_SEPARATED_BY_MONTH", row.id, {
      previousTotalCents: row.totalCents,
      previousBillingMonth: row.billingMonth,
      invoices: invoices.map(({ id, number, billingMonth, totalCents }) => ({
        id,
        number,
        billingMonth,
        totalCents,
      })),
      sentInvoicesUnchanged: true,
    });
    return invoices;
  });
}
