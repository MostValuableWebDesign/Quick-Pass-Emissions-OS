ALTER TABLE "DealerCollectionMail"
  ADD COLUMN "approvedById" TEXT,
  ADD COLUMN "approvedAt" TIMESTAMP(3),
  ADD COLUMN "approvalNoticeAt" TIMESTAMP(3),
  ADD COLUMN "approvalNoticeAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "approvalNoticeFailure" TEXT;

-- Unattempted automatic emails must wait for a person to review them.
UPDATE "DealerCollectionMail"
SET state = 'AWAITING_APPROVAL'
WHERE kind = 'AUTO' AND state = 'PENDING' AND "firstAttemptAt" IS NULL;

-- An earlier retry may have reached the provider. Require a human review instead
-- of allowing the new scheduler to send it again without approval.
UPDATE "DealerCollectionMail"
SET state = 'REVIEW',
    failure = 'Review provider activity before authorizing another send.'
WHERE kind = 'AUTO'
  AND (
    state IN ('RETRY', 'SENDING')
    OR (state = 'PENDING' AND "firstAttemptAt" IS NOT NULL)
  );

ALTER TABLE "DealerCollectionMail"
  DROP CONSTRAINT "DealerCollectionMail_state_check";

ALTER TABLE "DealerCollectionMail"
  ADD CONSTRAINT "DealerCollectionMail_state_check"
  CHECK ("state" IN (
    'PENDING',
    'AWAITING_APPROVAL',
    'APPROVED',
    'SENDING',
    'RETRY',
    'ACCEPTED',
    'FAILED',
    'CANCELED',
    'REVIEW'
  ));

ALTER TABLE "DealerCollectionMail"
  ADD CONSTRAINT "DealerCollectionMail_approval_attempts_check"
  CHECK ("approvalNoticeAttempts" >= 0);
