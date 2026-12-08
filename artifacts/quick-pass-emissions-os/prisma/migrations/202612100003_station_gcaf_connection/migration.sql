-- Per-station verified GCAF connection and initial read-only import tracking.
CREATE TYPE "GcafConnectionStatus" AS ENUM (
    'NOT_CONNECTED',
    'VERIFYING',
    'IMPORTING',
    'READY',
    'NEEDS_ATTENTION'
);

CREATE TYPE "GcafImportCheckStatus" AS ENUM (
    'PENDING',
    'IMPORTING',
    'SUCCEEDED',
    'FAILED'
);

CREATE TABLE "StationGcafConnection" (
    "id" TEXT NOT NULL,
    "businessId" TEXT,
    "stationId" TEXT NOT NULL,
    "stationHash" TEXT NOT NULL,
    "status" "GcafConnectionStatus" NOT NULL DEFAULT 'NOT_CONNECTED',
    "providerKind" TEXT NOT NULL DEFAULT 'LIVE',
    "sealedCredentials" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "verifiedStationNumber" TEXT,
    "verifiedStationLabel" TEXT,
    "verifiedAnalyzer" TEXT,
    "certificateStatus" "GcafImportCheckStatus" NOT NULL DEFAULT 'PENDING',
    "certificateBalance" INTEGER,
    "certificateCheckedAt" TIMESTAMP(3),
    "certificateError" TEXT,
    "certificateNextAction" TEXT,
    "inspectionStatus" "GcafImportCheckStatus" NOT NULL DEFAULT 'PENDING',
    "inspectionPeriodStart" TEXT,
    "inspectionPeriodEnd" TEXT,
    "inspectionTotalCount" INTEGER,
    "inspectionVerifiedEmpty" BOOLEAN NOT NULL DEFAULT false,
    "inspectionCheckedAt" TIMESTAMP(3),
    "inspectionError" TEXT,
    "inspectionNextAction" TEXT,
    "lastError" TEXT,
    "nextAction" TEXT,
    "setupRequestedAt" TIMESTAMP(3),
    "setupRequestNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StationGcafConnection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StationGcafConnection_stationId_key" ON "StationGcafConnection"("stationId");
CREATE UNIQUE INDEX "StationGcafConnection_stationHash_key" ON "StationGcafConnection"("stationHash");
CREATE INDEX "StationGcafConnection_businessId_idx" ON "StationGcafConnection"("businessId");

ALTER TABLE "StationGcafConnection"
ADD CONSTRAINT "StationGcafConnection_businessId_fkey"
FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StationGcafConnection"
ADD CONSTRAINT "StationGcafConnection_stationId_fkey"
FOREIGN KEY ("stationId") REFERENCES "Station"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Attach the business guard trigger to the new tenant-scoped table.
DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT c.table_name FROM information_schema.columns c
    WHERE c.table_schema = current_schema() AND c.column_name = 'businessId' AND c.table_name <> 'Business'
      AND NOT EXISTS (
        SELECT 1 FROM pg_trigger g
        WHERE g.tgname = 'business_scope_guard' AND g.tgrelid = format('%I', c.table_name)::regclass
      )
  LOOP
    EXECUTE format(
      'CREATE TRIGGER business_scope_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION enforce_business_scope()',
      t.table_name
    );
  END LOOP;
END
$$;
