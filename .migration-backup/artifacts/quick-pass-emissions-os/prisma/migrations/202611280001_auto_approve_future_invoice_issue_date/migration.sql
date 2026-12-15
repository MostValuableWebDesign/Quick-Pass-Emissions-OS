ALTER TABLE "DealerInvoice"
ADD COLUMN "autoApproveOnIssueDate" BOOLEAN NOT NULL DEFAULT false;

UPDATE "DealerInvoice"
SET "autoApproveOnIssueDate" = true
WHERE state = 'DRAFT'
  AND "approvedAt" IS NULL
  AND "archivedAt" IS NULL
  AND "voidDate" IS NULL
  AND "issueDate" > to_char(CURRENT_TIMESTAMP AT TIME ZONE 'America/New_York', 'YYYY-MM-DD');

ALTER TABLE "DealerInvoice" DROP CONSTRAINT "invoice_review_pair";
ALTER TABLE "DealerInvoice" ADD CONSTRAINT "invoice_review_pair" CHECK (
  (
    ("approvedBy" IS NULL) = ("approvedAt" IS NULL)
    OR (
      "approvedBy" IS NULL
      AND "approvedAt" IS NOT NULL
      AND "autoApproveOnIssueDate"
    )
  )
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
