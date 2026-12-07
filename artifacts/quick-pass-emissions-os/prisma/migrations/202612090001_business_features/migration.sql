ALTER TABLE "BusinessSetting"
  ADD COLUMN "features" JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN "featureRevision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "paydayWeekday" INTEGER;

-- Keep the existing Quick Pass Monday reminder as an explicit saved schedule.
UPDATE "BusinessSetting"
SET "paydayWeekday" = 1
WHERE "businessId" = 'quick-pass'
  AND "paydayWeekday" IS NULL;
