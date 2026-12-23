-- Read-only diagnosis. Keep aggregate results private. Never return migration logs.
SELECT
  count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL) AS unfinished,
  count(*) FILTER (WHERE migration_name = '202611250001_presend_payment_authorization'
    AND finished_at IS NULL AND rolled_back_at IS NULL
    AND position('42701' IN logs) > 0
    AND position('paymentAuthorizedBeforeSend' IN logs) > 0) AS duplicate_column_failures,
  EXISTS (SELECT FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'DealerInvoice'
      AND column_name = 'paymentAuthorizedBeforeSend' AND data_type = 'boolean'
      AND is_nullable = 'NO' AND column_default = 'false') AS expected_column,
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint
    WHERE conrelid = 'public."DealerInvoice"'::regclass AND conname = 'invoice_review_pair'
      AND contype = 'c' AND convalidated) AS validated_review_rule
FROM public."_prisma_migrations";

-- Evaluate the current 202611280001 rule, including scheduled system approval.
-- Keep the explicit parentheses around the actor/time pair.

SELECT
  count(*) FILTER (WHERE "paymentAuthorizedBeforeSend" IS NULL) AS missing_flag,
  count(*) FILTER (WHERE (
    (("approvedBy" IS NULL) = ("approvedAt" IS NULL)
      OR ("approvedBy" IS NULL AND "approvedAt" IS NOT NULL AND "autoApproveOnIssueDate"))
    AND ("approvedBy" IS NULL OR "approvedBy" <> "createdBy"
      OR ("paymentAuthorizedBeforeSend" AND state IN ('APPROVED', 'VOIDED'))
      OR (state IN ('SENT', 'DRAFT', 'VOIDED') AND "sentDate" IS NOT NULL
          AND "deliveryReference" LIKE 'GMAIL:%'))
    AND (state NOT IN ('APPROVED', 'SENT') OR "approvedAt" IS NOT NULL)
  ) IS FALSE) AS review_violations
FROM public."DealerInvoice";
