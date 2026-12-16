ALTER TABLE "DealerCollectionMail"
  ADD COLUMN "approvedByEmail" TEXT,
  ADD COLUMN "approvalFingerprint" TEXT,
  ADD COLUMN "approvalReplyDecision" TEXT,
  ADD COLUMN "approvalReplyMessageId" TEXT,
  ADD COLUMN "approvalReplyAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "DealerCollectionMail_approvalReplyMessageId_key"
  ON "DealerCollectionMail"("approvalReplyMessageId");

ALTER TABLE "DealerCollectionMail"
  ADD CONSTRAINT "DealerCollectionMail_approvalReplyDecision_check"
  CHECK ("approvalReplyDecision" IS NULL OR "approvalReplyDecision" IN ('YES', 'NO'));

-- Quick Pass approval notices now include the customer-email preview and accept
-- an authenticated reply from the designated Gmail mailbox.
UPDATE "DealerCollectionMail"
SET "approvalNoticeAt" = NULL,
    "approvalNoticeAttempts" = 0,
    "approvalNoticeFailure" = NULL
WHERE "businessId" = 'quick-pass'
  AND kind = 'AUTO'
  AND state = 'AWAITING_APPROVAL';

-- Require the new email decision for Quick Pass messages that had not started sending.
UPDATE "DealerCollectionMail"
SET state = 'AWAITING_APPROVAL',
    "approvedById" = NULL,
    "approvedByEmail" = NULL,
    "approvedAt" = NULL,
    payload = NULL,
    "approvalNoticeAt" = NULL,
    "approvalNoticeAttempts" = 0,
    "approvalNoticeFailure" = NULL
WHERE "businessId" = 'quick-pass'
  AND kind = 'AUTO'
  AND state = 'APPROVED'
  AND attempts = 0;

-- Never retry an old approval when the provider may already have accepted the email.
UPDATE "DealerCollectionMail"
SET state = 'REVIEW',
    failure = 'A prior email attempt may have reached the dealership. Verify provider activity before retrying under the new approval process.'
WHERE "businessId" = 'quick-pass'
  AND kind = 'AUTO'
  AND state IN ('SENDING', 'RETRY')
  AND attempts > 0;
