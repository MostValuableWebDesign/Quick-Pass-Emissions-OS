CREATE INDEX "DealerInvoice_businessId_state_dueDate_idx" ON "DealerInvoice"("businessId", "state", "dueDate");
CREATE INDEX "DealerPayment_businessId_invoiceId_date_idx" ON "DealerPayment"("businessId", "invoiceId", "date");

-- CreateTable
CREATE TABLE "DealerCollectionPolicy" (
    "businessId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "enabledAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DealerCollectionPolicy_pkey" PRIMARY KEY ("businessId")
);

-- CreateTable
CREATE TABLE "DealerCollectionAccount" (
    "businessId" TEXT NOT NULL,
    "dealershipId" TEXT NOT NULL,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "manualHold" BOOLEAN NOT NULL DEFAULT false,
    "creditLimitCents" INTEGER,
    "promisedDate" TEXT,
    "pauseUntilPromise" BOOLEAN NOT NULL DEFAULT false,
    "standing" TEXT NOT NULL DEFAULT 'GOOD',
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DealerCollectionAccount_pkey" PRIMARY KEY ("dealershipId")
);

-- CreateTable
CREATE TABLE "DealerCollectionInvoicePause" (
    "businessId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DealerCollectionInvoicePause_pkey" PRIMARY KEY ("invoiceId")
);

-- CreateTable
CREATE TABLE "DealerCollectionEvent" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "dealershipId" TEXT NOT NULL,
    "actorId" TEXT,
    "actorName" TEXT,
    "kind" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DealerCollectionEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DealerCollectionMail" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "dealershipId" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "actorId" TEXT,
    "actorName" TEXT,
    "invoiceIds" TEXT[],
    "invoiceSummary" JSONB NOT NULL DEFAULT '[]',
    "stages" JSONB NOT NULL DEFAULT '[]',
    "payload" JSONB,
    "providerId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "firstAttemptAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "failure" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DealerCollectionMail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DealerCollectionAccount_businessId_idx" ON "DealerCollectionAccount"("businessId");

-- CreateIndex
CREATE INDEX "DealerCollectionInvoicePause_businessId_idx" ON "DealerCollectionInvoicePause"("businessId");

-- CreateIndex
CREATE INDEX "DealerCollectionEvent_businessId_dealershipId_createdAt_idx" ON "DealerCollectionEvent"("businessId", "dealershipId", "createdAt");

-- CreateIndex
CREATE INDEX "DealerCollectionMail_businessId_state_createdAt_idx" ON "DealerCollectionMail"("businessId", "state", "createdAt");

-- CreateIndex
CREATE INDEX "DealerCollectionMail_businessId_dealershipId_createdAt_idx" ON "DealerCollectionMail"("businessId", "dealershipId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DealerCollectionMail_businessId_requestKey_key" ON "DealerCollectionMail"("businessId", "requestKey");

-- AddForeignKey
ALTER TABLE "DealerCollectionPolicy" ADD CONSTRAINT "DealerCollectionPolicy_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerCollectionAccount" ADD CONSTRAINT "DealerCollectionAccount_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerCollectionAccount" ADD CONSTRAINT "DealerCollectionAccount_dealershipId_fkey" FOREIGN KEY ("dealershipId") REFERENCES "Dealership"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerCollectionInvoicePause" ADD CONSTRAINT "DealerCollectionInvoicePause_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerCollectionInvoicePause" ADD CONSTRAINT "DealerCollectionInvoicePause_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "DealerInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerCollectionEvent" ADD CONSTRAINT "DealerCollectionEvent_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerCollectionEvent" ADD CONSTRAINT "DealerCollectionEvent_dealershipId_fkey" FOREIGN KEY ("dealershipId") REFERENCES "Dealership"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerCollectionMail" ADD CONSTRAINT "DealerCollectionMail_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerCollectionMail" ADD CONSTRAINT "DealerCollectionMail_dealershipId_fkey" FOREIGN KEY ("dealershipId") REFERENCES "Dealership"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "DealerCollectionAccount" ADD CONSTRAINT "DealerCollectionAccount_credit_bound"
  CHECK ("creditLimitCents" IS NULL OR "creditLimitCents" BETWEEN 1 AND 2000000000);
ALTER TABLE "DealerCollectionMail" ADD CONSTRAINT "DealerCollectionMail_state_check"
  CHECK ("state" IN ('PENDING', 'SENDING', 'RETRY', 'ACCEPTED', 'FAILED', 'CANCELED', 'REVIEW'));

-- Workspace provisioning installs the same guard across every tenant table.
DO $$
DECLARE name text;
BEGIN
  IF to_regprocedure('enforce_business_scope()') IS NULL THEN RETURN; END IF;
  FOREACH name IN ARRAY ARRAY['DealerCollectionPolicy','DealerCollectionAccount',
    'DealerCollectionInvoicePause','DealerCollectionEvent','DealerCollectionMail']
  LOOP
    EXECUTE format('CREATE TRIGGER business_scope_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION enforce_business_scope()', name);
  END LOOP;
END $$;
