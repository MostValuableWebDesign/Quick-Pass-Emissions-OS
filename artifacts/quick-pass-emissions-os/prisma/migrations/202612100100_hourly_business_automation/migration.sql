ALTER TABLE "SummarySchedule" ADD COLUMN "timeZone" TEXT NOT NULL DEFAULT 'America/New_York';

-- Keep the saved wall time and cursor. Only the dispatcher pickup moves to an hourly tick.
UPDATE "SummarySchedule"
SET "nextDueAt" = date_trunc('hour', "nextDueAt") + interval '1 hour'
WHERE "active" AND "nextDueAt" <> date_trunc('hour', "nextDueAt");

-- The previous interval remains visible until an owner saves the hourly schedule.
UPDATE "WorkspaceJobSchedule"
SET "nextDueAt" = LEAST(
  CASE WHEN "nextDueAt" = date_trunc('hour', "nextDueAt") THEN "nextDueAt"
       ELSE date_trunc('hour', "nextDueAt") + interval '1 hour' END,
  date_trunc('hour', now() AT TIME ZONE 'UTC') + interval '1 hour'
)
WHERE "kind" = 'REMINDERS' AND "enabled";

-- Fixed workspace schedules now own scheduled reminder reconciliation.
-- Leave completed and failed runs available in history.
UPDATE "AutomationJob"
SET "status" = 'SUPERSEDED', "leaseUntil" = NULL, "leaseToken" = NULL,
  "failure" = 'Replaced by hourly reminder reconciliation.'
WHERE "kind" = 'REMINDERS' AND "status" IN ('PENDING', 'RUNNING');

-- Prior weekly dispatch used the single weekday field. Preserve it until the next edit.
UPDATE "SummarySchedule"
SET "weekdays" = ARRAY[COALESCE("weekday", 1)]
WHERE "active" AND "frequency" = 'WEEKLY';

-- Keep the single-active-revision guard within each workspace.
CREATE UNIQUE INDEX "SummarySchedule_one_active_per_business"
  ON "SummarySchedule" ("businessId", "key") WHERE "active";
DROP INDEX IF EXISTS "SummarySchedule_one_active";
