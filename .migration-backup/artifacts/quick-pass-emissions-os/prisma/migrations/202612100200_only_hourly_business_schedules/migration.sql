-- Existing reminder controls use a single hourly cadence, even when paused.
UPDATE "WorkspaceJobSchedule"
SET "time" = '00:00', "intervalMinutes" = 60
WHERE "kind" = 'REMINDERS' AND ("time" <> '00:00' OR "intervalMinutes" <> 60);

ALTER TABLE "WorkspaceJobSchedule" ADD CONSTRAINT "WorkspaceJobSchedule_reminders_hourly"
  CHECK ("kind" <> 'REMINDERS' OR ("time" = '00:00' AND "intervalMinutes" = 60));

-- Round saved times up within the selected day so weekday, closure and report dates stay intact.
-- Only current revisions change. Prior snapshots and delivered or queued jobs keep their history.
WITH current_schedules AS (
  SELECT DISTINCT ON ("businessId", "key") "id"
  FROM "SummarySchedule"
  ORDER BY "businessId", "key", "revision" DESC
)
UPDATE "SummarySchedule" AS schedule
SET "time" = LPAD(LEAST(23, LEFT(schedule."time", 2)::int + 1)::text, 2, '0') || ':00',
    "nextDueAt" = NULL
FROM current_schedules
WHERE schedule."id" = current_schedules."id" AND RIGHT(schedule."time", 3) <> ':00';

ALTER TABLE "SummarySchedule" ADD CONSTRAINT "SummarySchedule_active_whole_hour"
  CHECK (NOT "active" OR "time" ~ '^([01][0-9]|2[0-3]):00$');
