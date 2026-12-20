BEGIN;

-- A workspace's existing enabled state and delivered archive cutoff are retained.
-- Only shared publication is scheduled. The legacy row is now a visibility preference.
SELECT pg_advisory_xact_lock(7183517);
UPDATE "WorkspaceJobSchedule"
SET "nextDueAt" = NULL, "leaseToken" = NULL, "leaseUntil" = NULL, "version" = "version" + 1
WHERE "kind" = 'BRIEF_DELIVERY'
  AND ("nextDueAt" IS NOT NULL OR "leaseToken" IS NOT NULL OR "leaseUntil" IS NOT NULL);

UPDATE "WorkspaceJobRun"
SET "status" = 'SKIPPED', "completedAt" = COALESCE("completedAt", CURRENT_TIMESTAMP),
    "detail" = 'Workspace release retired; shared publication is immediately available to enabled workspaces.'
WHERE "kind" = 'BRIEF_DELIVERY' AND "status" = 'RUNNING';

-- Fence stale workers and configuration requests, without changing archive access.
ALTER TABLE "WorkspaceJobSchedule" DROP CONSTRAINT IF EXISTS "WorkspaceJobSchedule_brief_visibility_only";
ALTER TABLE "WorkspaceJobSchedule" ADD CONSTRAINT "WorkspaceJobSchedule_brief_visibility_only"
  CHECK ("kind" <> 'BRIEF_DELIVERY' OR ("nextDueAt" IS NULL AND "leaseToken" IS NULL AND "leaseUntil" IS NULL));

COMMIT;
