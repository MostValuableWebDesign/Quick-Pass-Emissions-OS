-- Invite-only onboarding (Phase 2). Additive only: existing businesses keep setupRequired =
-- false, so Quick Pass and its members never see the setup wizard.
ALTER TABLE "Business" ADD COLUMN "setupRequired" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Business" ADD COLUMN "setupCompletedAt" TIMESTAMP(3);
ALTER TABLE "Business" ADD COLUMN "phone" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Business" ADD COLUMN "contactEmail" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Business" ADD COLUMN "address" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Business" ADD COLUMN "website" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Business" ADD COLUMN "brandTheme" TEXT;
ALTER TABLE "Business" ADD COLUMN "defaultColorMode" TEXT;
ALTER TABLE "Business" ADD COLUMN "testPriceCents" INTEGER;
ALTER TABLE "Business" ADD COLUMN "dealerRateCents" INTEGER;
ALTER TABLE "Business" ADD COLUMN "dealerTermsDays" INTEGER;
ALTER TABLE "Business" ADD COLUMN "dealerTaxBps" INTEGER;

ALTER TABLE "Station" ADD COLUMN "address" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Station" ADD COLUMN "registeredNumber" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Station" ADD COLUMN "certificatePortal" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "BusinessSetup" (
    "businessId" TEXT,
    "id" TEXT NOT NULL,
    "step" TEXT NOT NULL DEFAULT 'business',
    "completed" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "areas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "answers" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessSetup_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BusinessSetup_businessId_key" ON "BusinessSetup"("businessId");
ALTER TABLE "BusinessSetup" ADD CONSTRAINT "BusinessSetup_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- At most one GCAF-connected station per business.
CREATE UNIQUE INDEX "Station_one_certificate_portal" ON "Station"("businessId") WHERE "certificatePortal";

-- Attach the business guard to the new table (same SQL as GUARD_TRIGGERS_SQL; the workspace
-- backfill reinstalls it after Publish).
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
