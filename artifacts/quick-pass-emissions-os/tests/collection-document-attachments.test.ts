import { describe, expect, it } from "vitest";
import {
  collectionInvoicePdfAttachmentNames,
  shouldAttachCollectionInvoicePdf,
} from "@/modules/collections/documents";

describe("collection invoice PDF attachments", () => {
  it("includes VIN-review invoice PDFs for Quick Pass invoices with payment links", () => {
    const invoice = {
      number: "QP-2026/0007",
      paymentUrl: "https://payments.example.test/pay",
    };

    expect(shouldAttachCollectionInvoicePdf(invoice, true)).toBe(true);
    expect(collectionInvoicePdfAttachmentNames([invoice], true)).toEqual([
      "Invoice-QP-2026_0007.pdf",
    ]);
  });

  it("keeps linked invoice PDFs optional for other workspaces", () => {
    const linkedInvoice = {
      number: "INV-1",
      paymentUrl: "https://payments.example.test/pay",
    };
    const unlinkedInvoice = { number: "INV-2" };

    expect(shouldAttachCollectionInvoicePdf(linkedInvoice, false)).toBe(false);
    expect(collectionInvoicePdfAttachmentNames([linkedInvoice], false)).toEqual(
      [],
    );
    expect(
      collectionInvoicePdfAttachmentNames([unlinkedInvoice], false),
    ).toEqual(["Invoice-INV-2.pdf"]);
  });
});
