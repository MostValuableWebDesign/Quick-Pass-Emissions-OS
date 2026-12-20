BEGIN;

-- Serialize retirement with both legacy summary claims and report generation.
-- A worker holding this lock finishes before retirement commits; any worker
-- waiting to process a claim sees its superseded status and cleared lease.
SELECT pg_advisory_xact_lock(7183506);

UPDATE "SummarySchedule"
SET "active" = FALSE, "nextDueAt" = NULL
WHERE "active" OR "nextDueAt" IS NOT NULL;

UPDATE "AutomationJob"
SET "status" = 'SUPERSEDED',
    "leaseToken" = NULL,
    "leaseUntil" = NULL,
    "failure" = 'Scheduled operations reports have been retired.'
WHERE "kind" = 'SUMMARY' AND "status" IN ('PENDING', 'RUNNING', 'FAILED');

-- Keep historical rows addressable and prevent even older application code
-- from reactivating a schedule or reopening an executable report job.
ALTER TABLE "SummarySchedule" ALTER COLUMN "active" SET DEFAULT FALSE;
ALTER TABLE "SummarySchedule" DROP CONSTRAINT IF EXISTS "SummarySchedule_retired";
ALTER TABLE "SummarySchedule" ADD CONSTRAINT "SummarySchedule_retired"
  CHECK (NOT "active" AND "nextDueAt" IS NULL);
ALTER TABLE "AutomationJob" DROP CONSTRAINT IF EXISTS "AutomationJob_summary_retired";
ALTER TABLE "AutomationJob" ADD CONSTRAINT "AutomationJob_summary_retired"
  CHECK ("kind" <> 'SUMMARY' OR "status" NOT IN ('PENDING', 'RUNNING', 'FAILED'));

COMMIT;
