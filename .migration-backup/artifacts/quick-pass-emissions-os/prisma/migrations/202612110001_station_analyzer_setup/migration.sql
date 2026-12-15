ALTER TABLE "Equipment"
ADD COLUMN "manufacturer" TEXT NOT NULL DEFAULT '',
ADD COLUMN "stationId" TEXT;

CREATE INDEX "Equipment_stationId_idx" ON "Equipment"("stationId");
CREATE UNIQUE INDEX "Station_id_businessId_key" ON "Station"("id", "businessId");

ALTER TABLE "Equipment"
ADD CONSTRAINT "Equipment_stationId_businessId_check"
CHECK ("stationId" IS NULL OR "businessId" IS NOT NULL);

ALTER TABLE "Equipment"
ADD CONSTRAINT "Equipment_stationId_businessId_fkey"
FOREIGN KEY ("stationId", "businessId") REFERENCES "Station"("id", "businessId")
ON DELETE RESTRICT ON UPDATE CASCADE;
