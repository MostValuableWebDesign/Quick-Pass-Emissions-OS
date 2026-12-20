BEGIN;

ALTER TABLE "PayrollWeeklyReport"
  ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "correctedFromId" TEXT;

DROP INDEX "PayrollWeeklyReport_businessId_weekStart_key";

CREATE UNIQUE INDEX "PayrollWeeklyReport_businessId_weekStart_revision_key"
  ON "PayrollWeeklyReport" ("businessId", "weekStart", "revision");

CREATE INDEX "PayrollWeeklyReport_correctedFromId_idx"
  ON "PayrollWeeklyReport" ("correctedFromId");

ALTER TABLE "PayrollWeeklyReport"
  ADD CONSTRAINT "PayrollWeeklyReport_correctedFromId_fkey"
  FOREIGN KEY ("correctedFromId") REFERENCES "PayrollWeeklyReport"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
