BEGIN;

-- Fence legacy generation, maintenance mutations and Operations Manager approval.
SELECT pg_advisory_xact_lock(7183501);
SELECT pg_advisory_xact_lock(7183502);
SELECT pg_advisory_xact_lock(7183503);
SELECT pg_advisory_xact_lock(7183504);
SELECT pg_advisory_xact_lock(7183505);
SELECT pg_advisory_xact_lock(7183506);
SELECT pg_advisory_xact_lock(7183519);

-- Templates now serve only as historical or one-time task backing records.
UPDATE "TaskTemplate" SET "active" = FALSE, "version" = "version" + 1 WHERE "active";
UPDATE "MaintenancePlan" SET "active" = FALSE, "version" = "version" + 1 WHERE "active";
ALTER TABLE "TaskTemplate" ALTER COLUMN "active" SET DEFAULT FALSE;
ALTER TABLE "MaintenancePlan" ALTER COLUMN "active" SET DEFAULT FALSE;
ALTER TABLE "TaskTemplate" DROP CONSTRAINT IF EXISTS "TaskTemplate_retired";
ALTER TABLE "TaskTemplate" ADD CONSTRAINT "TaskTemplate_retired" CHECK (NOT "active");
ALTER TABLE "MaintenancePlan" DROP CONSTRAINT IF EXISTS "MaintenancePlan_retired";
ALTER TABLE "MaintenancePlan" ADD CONSTRAINT "MaintenancePlan_retired" CHECK (NOT "active");

-- Retire unfinished generation claims; retain the shared OPERATIONS schedule
-- for existing overdue notifications and keep all completed run history.
UPDATE "WorkspaceJobSchedule"
SET "leaseToken" = NULL, "leaseUntil" = NULL, "version" = "version" + 1
WHERE "kind" = 'OPERATIONS' AND ("leaseToken" IS NOT NULL OR "leaseUntil" IS NOT NULL);
UPDATE "WorkspaceJobRun"
SET "status" = 'SKIPPED', "completedAt" = COALESCE("completedAt", CURRENT_TIMESTAMP),
    "detail" = 'Recurring work retired. Existing records preserved.'
WHERE "kind" = 'OPERATIONS' AND "status" = 'RUNNING';
UPDATE "JobRun"
SET "status" = 'SKIPPED', "completedAt" = COALESCE("completedAt", CURRENT_TIMESTAMP),
    "message" = 'Recurring work retired. Existing records preserved.'
WHERE "status" = 'RUNNING';

-- Retire editable recurring weekly proposals while retaining their saved payloads.
UPDATE "ManagerSchedule" SET "status" = 'SUPERSEDED'
WHERE "status" = 'DRAFT' AND "payload"->>'kind' = 'OPERATIONS_MANAGER_WEEK';

COMMIT;
