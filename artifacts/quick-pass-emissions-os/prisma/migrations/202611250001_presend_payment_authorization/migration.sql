-- Explicit test-send authorization may approve an invoice without claiming delivery.
-- Existing invoices remain unchanged and unauthorized by default.
ALTER TABLE "DealerInvoice"
ADD COLUMN "paymentAuthorizedBeforeSend" BOOLEAN NOT NULL DEFAULT false;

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
      "state" IN ('SENT', 'VOIDED')
      AND "sentDate" IS NOT NULL
      AND "deliveryReference" LIKE 'GMAIL:%'
    )
  )
  AND ("state" NOT IN ('APPROVED', 'SENT') OR "approvedAt" IS NOT NULL)
);
