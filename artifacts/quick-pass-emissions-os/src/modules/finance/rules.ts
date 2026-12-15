import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { dateString } from "@/lib/validation";
import { requireRule } from "../phase4";
import { calculateInvoiceTotals } from "./invoice-math";
export const cents = z.coerce.number().int().min(0).max(2000000000);
export const positiveCents = cents.refine((v) => v > 0, "Enter a positive amount in cents.");
export { INVOICE_DUE_DAYS_AFTER_ISSUE } from "./invoice-math";
export { requiredInteger } from "@/lib/validation";
export function bounded(n: bigint) {
  requireRule(n >= 0n && n <= 2000000000n, "Amount exceeds supported bounds.");
  return Number(n);
}
export function invoiceTotals(
  lines: { quantity: number; unitCents: number }[],
  taxBps: number,
  maxServices = 100,
) {
  return calculateInvoiceTotals(lines, taxBps, requireRule, maxServices);
}
export function sumCents(values: number[]) {
  const n = values.reduce((s, v) => s + BigInt(v), 0n);
  requireRule(
    n >= BigInt(Number.MIN_SAFE_INTEGER) && n <= BigInt(Number.MAX_SAFE_INTEGER),
    "Report exceeds supported bounds.",
  );
  return Number(n);
}
export function receivable(
  invoice: {
    state: string;
    totalCents: number;
    dueDate: string;
    issueDate: string;
    voidDate: string | null;
  },
  payments: { amountCents: number; date: string }[],
  asOf: string,
) {
  const paidCents = sumCents(payments.filter((p) => p.date <= asOf).map((p) => p.amountCents));
  const recognized =
    invoice.state !== "DRAFT" &&
    invoice.issueDate <= asOf &&
    !(invoice.voidDate && invoice.voidDate <= asOf);
  const remainingCents = recognized ? Math.max(0, invoice.totalCents - paidCents) : 0;
  const days =
    recognized && remainingCents > 0
      ? Math.max(
          0,
          Temporal.PlainDate.from(invoice.dueDate).until(Temporal.PlainDate.from(asOf)).days,
        )
      : 0;
  const bucket =
    days === 0
      ? "Current"
      : days <= 30
        ? "1–30 days"
        : days <= 60
          ? "31–60 days"
          : days <= 90
            ? "61–90 days"
            : "91+ days";
  const status =
    invoice.voidDate && invoice.voidDate <= asOf
      ? "Voided"
      : invoice.state === "DRAFT"
        ? "Draft"
        : !recognized
          ? "Not issued"
          : remainingCents === 0
            ? "Paid"
            : days > 0
              ? paidCents > 0
                ? "Partially paid · Overdue"
                : "Overdue"
              : paidCents > 0
                ? "Partially paid"
                : invoice.state === "SENT"
                  ? "Sent"
                  : "Approved";
  return { recognized, paidCents, remainingCents, days, bucket, status };
}

/** User-facing invoice balance; drafts show their unpaid amount without entering receivables. */
export function invoiceBalanceForDisplay(
  invoice: {
    state: string;
    totalCents: number;
    dueDate: string;
    issueDate: string;
    voidDate: string | null;
  },
  payments: { amountCents: number; date: string }[],
  asOf: string,
) {
  const summary = receivable(invoice, payments, asOf);
  if (invoice.voidDate && invoice.voidDate <= asOf) return 0;
  return invoice.state === "DRAFT"
    ? Math.max(0, invoice.totalCents - summary.paidCents)
    : summary.remainingCents;
}

export const reportRange = z.object({ start: dateString, end: dateString }).refine((v) => {
  try {
    return (
      v.end >= v.start &&
      Temporal.PlainDate.from(v.start).until(Temporal.PlainDate.from(v.end)).days <= 366
    );
  } catch {
    return false;
  }
}, "Choose an ordered range of at most 367 days.");
export function csv(rows: (string | number | null)[][]) {
  return (
    "\uFEFF" +
    rows
      .map((row) =>
        row
          .map((v) => {
            const s = v === null ? "" : String(v);
            // Quoting alone does not prevent spreadsheet formula execution.
            const safe = typeof v === "string" && /^[\s]*[=+\-@]/.test(s) ? "'" + s : s;
            return '"' + safe.replaceAll('"', '""') + '"';
          })
          .join(","),
      )
      .join("\r\n") +
    "\r\n"
  );
}
