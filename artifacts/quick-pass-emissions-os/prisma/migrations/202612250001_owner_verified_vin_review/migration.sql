ALTER TABLE "InspectionHistoryRow"
  ADD COLUMN "verifiedVinHash" TEXT,
  ADD COLUMN "verifiedVinSuffix" TEXT,
  ADD COLUMN "verifiedVinAt" TIMESTAMP(3),
  ADD COLUMN "verifiedVinBy" TEXT;

CREATE INDEX "InspectionHistoryRow_businessId_verifiedVinHash_idx"
  ON "InspectionHistoryRow"("businessId", "verifiedVinHash");
