BEGIN;
SET LOCAL lock_timeout = '3s';
-- CreateTable
CREATE TABLE "GcafProviderPermit" (
    "businessId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'TEST_PROVIDER',
    "providerScope" JSONB NOT NULL CHECK (jsonb_typeof("providerScope")='array'),
    "evidenceRef" TEXT NOT NULL,
    "approvedBy" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "GcafProviderPermit_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "GcafStationAuthority" (
    "businessId" TEXT NOT NULL,
    "permitId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "stationNumber" TEXT NOT NULL,
    "analyzer" TEXT NOT NULL,
    "evidenceRef" TEXT NOT NULL,
    "approvedBy" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "GcafStationAuthority_pkey" PRIMARY KEY ("businessId","permitId","stationId")
);

-- CreateTable
CREATE TABLE "GcafConnection" (
    "businessId" TEXT NOT NULL,
    "permitId" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GcafConnection_pkey" PRIMARY KEY ("businessId","permitId")
);

-- CreateTable
CREATE TABLE "GcafCredentialVersion" (
    "businessId" TEXT NOT NULL,
    "permitId" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "envelope" TEXT NOT NULL,
    "keyVersion" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "retiredAt" TIMESTAMP(3),

    CONSTRAINT "GcafCredentialVersion_pkey" PRIMARY KEY ("businessId","permitId","generation")
);

-- CreateTable
CREATE TABLE "GcafStationGrant" (
    "businessId" TEXT NOT NULL,
    "permitId" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "stationId" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "GcafStationGrant_pkey" PRIMARY KEY ("businessId","permitId","generation","stationId")
);

-- CreateTable
CREATE TABLE "GcafConnectionEvent" (
    "businessId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "permitId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GcafConnectionEvent_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateIndex
CREATE INDEX "GcafConnectionEvent_businessId_permitId_createdAt_idx" ON "GcafConnectionEvent"("businessId", "permitId", "createdAt");

-- AddForeignKey
ALTER TABLE "GcafProviderPermit" ADD CONSTRAINT "GcafProviderPermit_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GcafStationAuthority" ADD CONSTRAINT "GcafStationAuthority_businessId_permitId_fkey" FOREIGN KEY ("businessId", "permitId") REFERENCES "GcafProviderPermit"("businessId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GcafStationAuthority" ADD CONSTRAINT "GcafStationAuthority_stationId_businessId_fkey" FOREIGN KEY ("stationId", "businessId") REFERENCES "Station"("id", "businessId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GcafConnection" ADD CONSTRAINT "GcafConnection_businessId_permitId_fkey" FOREIGN KEY ("businessId", "permitId") REFERENCES "GcafProviderPermit"("businessId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GcafCredentialVersion" ADD CONSTRAINT "GcafCredentialVersion_businessId_permitId_fkey" FOREIGN KEY ("businessId", "permitId") REFERENCES "GcafConnection"("businessId", "permitId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GcafStationGrant" ADD CONSTRAINT "GcafStationGrant_businessId_permitId_stationId_fkey" FOREIGN KEY ("businessId", "permitId", "stationId") REFERENCES "GcafStationAuthority"("businessId", "permitId", "stationId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GcafStationGrant" ADD CONSTRAINT "GcafStationGrant_businessId_permitId_generation_fkey" FOREIGN KEY ("businessId", "permitId", "generation") REFERENCES "GcafCredentialVersion"("businessId", "permitId", "generation") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "GcafConnectionEvent" ADD CONSTRAINT "GcafConnectionEvent_businessId_permitId_fkey" FOREIGN KEY ("businessId", "permitId") REFERENCES "GcafProviderPermit"("businessId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Synthetic accounts cannot replace or alias the original managed login.
ALTER TABLE "GcafProviderPermit" ADD CHECK ("businessId" <> 'quick-pass' AND provider='TEST_PROVIDER'
    AND "expiresAt" > "approvedAt" AND length("evidenceRef") > 0 AND length("approvedBy") > 0);
ALTER TABLE "GcafStationAuthority" ADD CHECK ("expiresAt" > "approvedAt" AND length("evidenceRef") > 0
    AND length("approvedBy") > 0 AND "stationNumber" ~ '^GA[0-9]{6}$' AND analyzer ~ '^[A-Z0-9-]{1,32}$');
ALTER TABLE "GcafConnection" ADD CHECK (generation > 0 AND status IN ('ACTIVE','EXPIRED','REVOKED','DISCONNECTED'));
ALTER TABLE "GcafCredentialVersion" ADD CHECK (generation > 0 AND "expiresAt" > "issuedAt");
ALTER TABLE "GcafConnectionEvent" ADD CHECK (generation >= 0 AND event IN
    ('APPROVED','ACTIVATED','ROTATED','VERIFIED','FAILED','EXPIRED','REVOKED','DISCONNECTED','RECONNECTED'));
CREATE UNIQUE INDEX gcaf_one_current_version ON "GcafCredentialVersion" ("businessId","permitId") WHERE "retiredAt" IS NULL;
CREATE UNIQUE INDEX gcaf_one_active_assignment ON "GcafStationGrant" ("businessId","stationId") WHERE "endedAt" IS NULL;

-- No tenant role grant at deploy time. Provision broker privileges separately.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['GcafProviderPermit','GcafStationAuthority','GcafConnection',
    'GcafCredentialVersion','GcafStationGrant','GcafConnectionEvent'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE TRIGGER business_scope_guard BEFORE INSERT OR UPDATE ON %I
      FOR EACH ROW EXECUTE FUNCTION enforce_business_scope()',t);
  END LOOP;
END $$;
COMMIT;
