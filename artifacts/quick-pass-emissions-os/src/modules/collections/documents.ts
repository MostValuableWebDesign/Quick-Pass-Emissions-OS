import { PDFDocument, StandardFonts } from "pdf-lib";
import { invoiceDate, invoiceMoney } from "../finance/invoice-email";
import { type InvoiceIssuerProfile } from "../finance/invoice-document";
import { pdfColor, fit, wrap } from "../finance/invoice-pdf";
import { ledgerTotals, type CollectionInvoice } from "./ledger";
import { stageLabels, type CollectionPolicy, type StageName } from "./rules";

export const statementLabel = "Dealership account statement";

export function collectionInvoicePdfAttachmentName(number: string) {
  return `Invoice-${number.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`;
}

export function shouldAttachCollectionInvoicePdf(
  invoice: { paymentUrl?: string },
  includeLinkedInvoices = false,
) {
  return includeLinkedInvoices || !invoice.paymentUrl;
}

export function collectionInvoicePdfAttachmentNames(
  invoices: { number: string; paymentUrl?: string }[],
  includeLinkedInvoices = false,
) {
  return invoices
    .filter((invoice) =>
      shouldAttachCollectionInvoicePdf(invoice, includeLinkedInvoices),
    )
    .map((invoice) => collectionInvoicePdfAttachmentName(invoice.number));
}

export function collectionMessage(input: {
  issuer: InvoiceIssuerProfile;
  dealership: string;
  policy: CollectionPolicy;
  invoices: (CollectionInvoice & { paymentUrl?: string })[];
  stage?: StageName;
}) {
  const { issuer, dealership, policy, invoices, stage } = input;
  const totals = ledgerTotals(invoices);
  const template = policy.stages.find((entry) => entry.name === stage);
  const subject = [
    stage ? stageLabels[stage] : statementLabel,
    invoices.length === 1 ? `Invoice ${invoices[0].number}` : dealership,
  ].join(" — ");
  const lines = invoices.map(
    (invoice) =>
      `Invoice ${invoice.number} · Issued ${invoiceDate(invoice.issueDate)} · Due ${invoiceDate(invoice.dueDate)}\n` +
      `Original ${invoiceMoney(invoice.totalCents)} · Payments received ${invoiceMoney(invoice.paidCents)} · Remaining ${invoiceMoney(invoice.remainingCents)}` +
      (invoice.days ? ` · ${invoice.days} days overdue` : "") +
      (invoice.paymentUrl ? `\nPay securely: ${invoice.paymentUrl}` : ""),
  );
  const text = [
    `Hello ${dealership},`,
    template?.wording ?? "Here is your current account statement.",
    ...lines,
    `Total outstanding: ${invoiceMoney(totals.outstanding)}\nTotal overdue: ${invoiceMoney(totals.overdue)}`,
    policy.paymentInstructions ||
      "Use the secure payment link where shown, or contact us for payment instructions.",
    ...(stage === "FINAL" && (policy.automaticHold || policy.requireApproval || policy.enforceLimit)
      ? [
          "Continued nonpayment may affect future invoice billing privileges under your agreed billing terms. Please contact us to discuss payment options.",
        ]
      : []),
    [issuer.name, issuer.address, issuer.contactLine].filter(Boolean).join("\n"),
  ].join("\n\n");
  return { subject, text };
}

export async function createCollectionStatementPdf(input: {
  issuer: InvoiceIssuerProfile;
  dealership: string;
  today: string;
  invoices: CollectionInvoice[];
}) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  // The existing invoice fonts use WinAnsi. Normalize unsupported glyphs before drawing.
  const safe = (value: string) =>
    [...value]
      .map((character) => {
        try {
          font.encodeText(character);
          return character;
        } catch {
          return "?";
        }
      })
      .join("");
  const totals = ledgerTotals(input.invoices);
  const pages = Math.max(1, Math.ceil(input.invoices.length / 27));
  for (let index = 0; index < pages; index++) {
    const page = pdf.addPage([612, 792]);
    const row = (
      value: string,
      x: number,
      y: number,
      width: number,
      size = 10,
      heading = false,
    ) => {
      const face = heading ? bold : font;
      page.drawText(fit(safe(value), face, size, width), {
        x,
        y,
        font: face,
        size,
        color: pdfColor(heading ? input.issuer.navy : "#343b3f"),
      });
    };
    row(input.issuer.name, 36, 748, 540, 21, true);
    const contact = [input.issuer.address, input.issuer.contactLine].filter(Boolean).join(" · ");
    wrap(safe(contact), font, 9, 540)
      .slice(0, 2)
      .forEach((line, i) => row(line, 36, 725 - i * 12, 540, 9));
    row(statementLabel, 36, 681, 540, 17, true);
    row(`${input.dealership} · ${invoiceDate(input.today)}`, 36, 660, 540);
    row(
      `Outstanding ${invoiceMoney(totals.outstanding)}     Overdue ${invoiceMoney(totals.overdue)}`,
      36,
      633,
      540,
      11,
      true,
    );
    const columns = [
      [36, 97],
      [137, 78],
      [215, 78],
      [294, 72],
      [369, 68],
      [441, 73],
      [519, 57],
    ];
    const values = ["Invoice", "Issued", "Due", "Original", "Paid", "Remaining", "Days late"];
    values.forEach((value, i) => row(value, columns[i][0], 602, columns[i][1], 9, true));
    input.invoices.slice(index * 27, (index + 1) * 27).forEach((invoice, i) => {
      const values = [
        invoice.number,
        invoiceDate(invoice.issueDate),
        invoiceDate(invoice.dueDate),
        invoiceMoney(invoice.totalCents),
        invoiceMoney(invoice.paidCents),
        invoiceMoney(invoice.remainingCents),
        String(invoice.days),
      ];
      values.forEach((value, column) =>
        row(value, columns[column][0], 580 - i * 19, columns[column][1], 9),
      );
    });
    if (!input.invoices.length) row("No outstanding invoices.", 36, 580, 540);
    row(`Page ${index + 1} of ${pages}`, 36, 38, 540, 9);
  }
  return pdf.save();
}
