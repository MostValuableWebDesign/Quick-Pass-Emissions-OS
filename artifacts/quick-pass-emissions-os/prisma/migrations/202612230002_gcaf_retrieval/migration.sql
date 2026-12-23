BEGIN;
SET LOCAL lock_timeout = '3s';
-- CreateTable
CREATE TABLE "GcafManualApproval" (
    "businessId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "stationHash" TEXT NOT NULL,
    "evidenceRef" TEXT NOT NULL,
    "approvedBy" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "withdrawnAt" TIMESTAMP(3),

    CONSTRAINT "GcafManualApproval_pkey" PRIMARY KEY ("businessId","stationId","id")
);

-- CreateTable
CREATE TABLE "GcafSchedule" (
    "businessId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "permitId" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "status" TEXT NOT NULL,
    "nextAt" TIMESTAMP(3) NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GcafSchedule_pkey" PRIMARY KEY ("businessId","stationId","kind")
);

-- CreateTable
CREATE TABLE "GcafWork" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "permitId" TEXT,
    "generation" INTEGER,
    "manualId" TEXT,
    "start" TEXT NOT NULL,
    "end" TEXT NOT NULL,
    "dedupe" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "scheduled" BOOLEAN NOT NULL DEFAULT false,
    "cursor" INTEGER NOT NULL DEFAULT 0,
    "steps" INTEGER NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "epoch" INTEGER NOT NULL DEFAULT 0,
    "leaseUntil" TIMESTAMP(3),
    "readyAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastTurn" TIMESTAMP(3),
    "cooldown" TIMESTAMP(3),
    "providerWide" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "accepted" INTEGER NOT NULL DEFAULT 0,
    "duplicates" INTEGER NOT NULL DEFAULT 0,
    "held" INTEGER NOT NULL DEFAULT 0,
    "review" JSONB NOT NULL DEFAULT '[]',
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GcafWork_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GcafReport" (
    "businessId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "page" INTEGER NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "envelope" TEXT NOT NULL,
    "total" INTEGER,
    "parsed" INTEGER NOT NULL,
    "summary" JSONB NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GcafReport_pkey" PRIMARY KEY ("businessId","stationId","jobId","page")
);

-- CreateTable
CREATE TABLE "GcafVisit" (
    "businessId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "identity" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "page" INTEGER NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "date" TEXT NOT NULL,
    "minute" INTEGER,
    "vinHash" TEXT NOT NULL,
    "plateHash" TEXT,
    "outcome" TEXT NOT NULL,
    "payment" TEXT NOT NULL,
    "retest" TEXT NOT NULL,
    "completion" TEXT NOT NULL,

    CONSTRAINT "GcafVisit_pkey" PRIMARY KEY ("businessId","stationId","identity")
);

-- CreateTable
CREATE TABLE "GcafWorkEvent" (
    "businessId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "reason" TEXT,
    "cursor" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GcafWorkEvent_pkey" PRIMARY KEY ("businessId","stationId","jobId","id")
);

-- CreateIndex
CREATE INDEX "GcafSchedule_enabled_nextAt_idx" ON "GcafSchedule"("enabled", "nextAt");

-- CreateIndex
CREATE INDEX "GcafWork_state_readyAt_idx" ON "GcafWork"("state", "readyAt");

-- CreateIndex
CREATE INDEX "GcafWork_businessId_lastTurn_idx" ON "GcafWork"("businessId", "lastTurn");

-- CreateIndex
CREATE UNIQUE INDEX "GcafWork_businessId_stationId_id_key" ON "GcafWork"("businessId", "stationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "GcafWork_businessId_stationId_dedupe_key" ON "GcafWork"("businessId", "stationId", "dedupe");

-- CreateIndex
CREATE INDEX "GcafVisit_businessId_stationId_date_idx" ON "GcafVisit"("businessId", "stationId", "date");

-- CreateIndex
CREATE INDEX "GcafWorkEvent_businessId_createdAt_idx" ON "GcafWorkEvent"("businessId", "createdAt");

-- AddForeignKey
ALTER TABLE "GcafManualApproval" ADD CONSTRAINT "GcafManualApproval_stationId_businessId_fkey" FOREIGN KEY ("stationId", "businessId") REFERENCES "Station"("id", "businessId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GcafSchedule" ADD CONSTRAINT "GcafSchedule_businessId_permitId_generation_stationId_fkey" FOREIGN KEY ("businessId", "permitId", "generation", "stationId") REFERENCES "GcafStationGrant"("businessId", "permitId", "generation", "stationId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GcafWork" ADD CONSTRAINT "GcafWork_stationId_businessId_fkey" FOREIGN KEY ("stationId", "businessId") REFERENCES "Station"("id", "businessId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GcafWork" ADD CONSTRAINT "GcafWork_businessId_permitId_generation_stationId_fkey" FOREIGN KEY ("businessId", "permitId", "generation", "stationId") REFERENCES "GcafStationGrant"("businessId", "permitId", "generation", "stationId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GcafWork" ADD CONSTRAINT "GcafWork_businessId_stationId_manualId_fkey" FOREIGN KEY ("businessId", "stationId", "manualId") REFERENCES "GcafManualApproval"("businessId", "stationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GcafReport" ADD CONSTRAINT "GcafReport_businessId_stationId_jobId_fkey" FOREIGN KEY ("businessId", "stationId", "jobId") REFERENCES "GcafWork"("businessId", "stationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GcafVisit" ADD CONSTRAINT "GcafVisit_businessId_stationId_jobId_page_fkey" FOREIGN KEY ("businessId", "stationId", "jobId", "page") REFERENCES "GcafReport"("businessId", "stationId", "jobId", "page") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GcafWorkEvent" ADD CONSTRAINT "GcafWorkEvent_businessId_stationId_jobId_fkey" FOREIGN KEY ("businessId", "stationId", "jobId") REFERENCES "GcafWork"("businessId", "stationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


ALTER TABLE "GcafWork" ADD CHECK (
  kind IN ('HISTORY','PERFORMANCE','CERTIFICATES','MANUAL') AND
  state IN ('PREVIEW','READY','RUNNING','RETRY','REVIEW','DONE','PARTIAL','STOPPED','DECLINED') AND
  steps BETWEEN 1 AND 120 AND cursor BETWEEN 0 AND steps AND attempt >= 0 AND
  ((kind='MANUAL' AND "manualId" IS NOT NULL AND "permitId" IS NULL AND generation IS NULL
    AND (state IN ('PREVIEW','DECLINED') OR ("approvedAt" IS NOT NULL AND "approvedBy" IS NOT NULL)))
    OR (kind<>'MANUAL' AND "manualId" IS NULL AND "permitId" IS NOT NULL AND generation IS NOT NULL))
);
ALTER TABLE "GcafSchedule" ADD CHECK (status IN ('SUSPENDED','ENABLED','DISABLED','QUEUED','DEFERRED'));
ALTER TABLE "GcafSchedule" ADD CHECK (kind IN ('PERFORMANCE','CERTIFICATES'));
ALTER TABLE "GcafReport" ADD CHECK (page>=0 AND parsed>=0 AND (total IS NULL OR total>=0));
CREATE UNIQUE INDEX gcaf_pending_window ON "GcafWork" ("businessId","stationId","permitId",kind,"start","end",generation)
 WHERE state IN ('READY','RUNNING','RETRY') AND kind <> 'MANUAL';
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['GcafManualApproval','GcafSchedule','GcafWork','GcafReport','GcafVisit','GcafWorkEvent'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CHECK ("businessId" <> ''quick-pass'')',t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE TRIGGER business_scope_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION enforce_business_scope()',t);
  END LOOP;
END $$;
COMMIT;
