export const invoiceBccEmail = "askforjay@bellsouth.net";

export type InvoiceEmailDetails = {
  number: string;
  dealershipName: string;
  dueDate: string;
  serviceDates: string[];
  totalCents?: number;
  paidCents?: number;
  remainingCents: number;
};

export type InvoiceEmailSignature = {
  subject?: string;
  paymentInstructions: string;
  senderName: string;
  senderPhone: string;
  senderEmail: string;
};

export function invoiceDate(date: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(`${date}T12:00:00.000Z`));
}

export function invoiceMoney(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export function invoiceServicePeriod(dates: string[]) {
  const sorted = [...new Set(dates)].sort();
  if (!sorted.length) return "the invoiced service period";
  const first = sorted[0];
  const last = sorted.at(-1)!;
  return first === last ? invoiceDate(first) : `${invoiceDate(first)} to ${invoiceDate(last)}`;
}

export function buildInvoiceEmail(
  invoice: InvoiceEmailDetails,
  signature: InvoiceEmailSignature,
  paymentUrl?: string,
) {
  return {
    subject:
      signature.subject?.trim() ||
      `Quick Pass Emissions — ${invoice.remainingCents > 0 ? "Payment Due" : "Invoice Copy"} for ${invoice.dealershipName}`,
    body: [
      invoice.dealershipName.trim() ? `Hi ${invoice.dealershipName.trim()},` : "Hello,",
      "",
      `Attached is your invoice for emissions testing services provided to ${invoice.dealershipName} during ${invoiceServicePeriod(invoice.serviceDates)}.`,
      "",
      `- Invoice number: ${invoice.number}`,
      `- Original total: ${invoiceMoney(invoice.totalCents ?? invoice.remainingCents + (invoice.paidCents ?? 0))}`,
      `- Payments received: ${invoiceMoney(invoice.paidCents ?? 0)}`,
      `- Outstanding balance: ${invoiceMoney(invoice.remainingCents)}`,
      "",
      ...(paymentUrl
        ? [
            `Pay by card using the secure Stripe link: ${paymentUrl}`,
            ...(signature.paymentInstructions.trim() ? [signature.paymentInstructions.trim()] : []),
          ]
        : invoice.remainingCents > 0
          ? signature.paymentInstructions.trim()
            ? [signature.paymentInstructions.trim()]
            : []
          : [
              signature.paymentInstructions.trim() ||
                "No balance remains due on this invoice as of the date of this email.",
            ]),
      "If payment has already been sent, please reply with the payment date and reference number so we can update your account.",
      "",
      "If you have any questions or need a breakdown of the vehicles tested, please let us know.",
      "",
      "Thank you for your business. We appreciate the opportunity to serve your dealership.",
      "",
      "Best,",
      ...(signature.senderName.trim() ? [signature.senderName.trim()] : []),
      "Quick Pass Emissions",
      ...(signature.senderPhone.trim() ? [signature.senderPhone.trim()] : []),
    ].join("\n"),
  };
}
