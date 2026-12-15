/** Pure invoice math shared by the browser review and authoritative server service. */
export const INVOICE_DUE_DAYS_AFTER_ISSUE = 15;
export function calculateInvoiceTotals(
  lines: { quantity: number; unitCents: number }[],
  taxBps: number,
  rule: (ok: unknown, message: string) => void = (ok, message) => {
    if (!ok) throw new Error(message);
  },
  maxServices = 100,
) {
  rule(
    lines.length > 0 && lines.length <= maxServices,
    `Choose between 1 and ${maxServices} completed services.`,
  );
  rule(Number.isInteger(taxBps) && taxBps >= 0 && taxBps <= 10000, "Invalid tax basis points.");
  function bounded(value: bigint) {
    rule(value >= 0n && value <= 2000000000n, "Amount exceeds supported bounds.");
    return Number(value);
  }
  const amounts = lines.map((line) => {
    rule(
      Number.isInteger(line.quantity) &&
        line.quantity > 0 &&
        line.quantity <= 100000 &&
        Number.isInteger(line.unitCents) &&
        line.unitCents > 0,
      "Invalid service quantity or rate.",
    );
    return bounded(BigInt(line.quantity) * BigInt(line.unitCents));
  });
  const subtotalCents = bounded(amounts.reduce((sum, amount) => sum + BigInt(amount), 0n));
  const taxCents = bounded((BigInt(subtotalCents) * BigInt(taxBps) + 5000n) / 10000n);
  return {
    amounts,
    subtotalCents,
    taxCents,
    totalCents: bounded(BigInt(subtotalCents) + BigInt(taxCents)),
  };
}
