-- Publish applies schema changes, but it does not run this app's data migrations
-- against production. Preserve legacy schedule rows there and retire them through
-- the automation code instead of requiring every existing row to be inactive.
ALTER TABLE "SummarySchedule"
DROP CONSTRAINT IF EXISTS "SummarySchedule_retired";
