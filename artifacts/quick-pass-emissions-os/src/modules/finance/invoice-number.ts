/** Invoice numbers use the business's own prefix (Quick Pass: "QP"). */
export function formatInvoiceNumber(year: string, sequence: number, prefix = "QP") {
  if (!/^\d{4}$/.test(year) || !Number.isSafeInteger(sequence) || sequence < 1) {
    throw new Error("Invoice year and sequence must be valid.");
  }
  return `${prefix}-${year}-${String(sequence).padStart(4, "0")}`;
}

export function isInvoiceNumberForYear(value: string, year: string, prefix = "QP") {
  return new RegExp(`^${prefix}-${year}-\\d{4,}$`).test(value);
}

export function nextInvoiceSequence(year: string, numbers: string[], invoicePrefix = "QP") {
  const prefix = `${invoicePrefix}-${year}-`;
  const max = numbers.reduce((highest, number) => {
    if (!number.startsWith(prefix)) return highest;
    const suffix = number.slice(prefix.length);
    if (!/^\d{4,}$/.test(suffix)) return highest;
    const sequence = Number(suffix);
    return Number.isSafeInteger(sequence) ? Math.max(highest, sequence) : highest;
  }, 0);
  return max + 1;
}

/** Current business's invoice prefix (letters/digits only, validated at creation). */
export async function businessInvoicePrefix() {
  const { db } = await import("@/lib/db");
  const business = await db.business.findFirst({ select: { invoicePrefix: true } });
  if (!business || !/^[A-Z0-9]{1,8}$/.test(business.invoicePrefix))
    throw new Error("This business has no valid invoice prefix.");
  return business.invoicePrefix;
}
