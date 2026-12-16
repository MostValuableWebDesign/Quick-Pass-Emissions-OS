-- Returning a confirmed sent invoice to draft keeps the original delivery record.
-- Continue allowing creator-approved invoices when the retained Gmail delivery
-- proves that the approval came from a confirmed send, even after state -> DRAFT.
ALTER TABLE "DealerInvoice" DROP CONSTRAINT "invoice_review_pair";
ALTER TABLE "DealerInvoice" ADD CONSTRAINT "invoice_review_pair" CHECK (
  ("approvedBy" IS NULL) = ("approvedAt" IS NULL)
  AND (
    "approvedBy" IS NULL
    OR "approvedBy" <> "createdBy"
    OR (
      "paymentAuthorizedBeforeSend"
      AND "state" IN ('APPROVED', 'VOIDED')
    )
    OR (
      "state" IN ('SENT', 'DRAFT', 'VOIDED')
      AND "sentDate" IS NOT NULL
      AND "deliveryReference" LIKE 'GMAIL:%'
    )
  )
  AND ("state" NOT IN ('APPROVED', 'SENT') OR "approvedAt" IS NOT NULL)
);
