ALTER TABLE "DealerInvoice" ADD COLUMN "billingMonth" TEXT;
ALTER TABLE "DealerInvoice" ADD CONSTRAINT "DealerInvoice_billingMonth_format"
  CHECK ("billingMonth" IS NULL OR "billingMonth" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

CREATE TABLE "MonthlyInvoiceSchedule" (
  "id" TEXT NOT NULL DEFAULT 'monthly',
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "nextMonth" TEXT NOT NULL,
  "authorizedBy" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 0,
  "lastCheckedAt" TIMESTAMP(3),
  "lastError" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MonthlyInvoiceSchedule_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MonthlyInvoiceSchedule_singleton" CHECK ("id" = 'monthly'),
  CONSTRAINT "MonthlyInvoiceSchedule_month" CHECK ("nextMonth" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);

CREATE TABLE "MonthlyInvoicePreparation" (
  "id" TEXT NOT NULL,
  "dealershipId" TEXT NOT NULL,
  "billingMonth" TEXT NOT NULL,
  "invoiceId" TEXT,
  "outcome" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MonthlyInvoicePreparation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MonthlyInvoicePreparation_month" CHECK ("billingMonth" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT "MonthlyInvoicePreparation_outcome" CHECK (
    ("outcome" = 'PREPARED' AND "invoiceId" IS NOT NULL)
    OR ("outcome" IN ('EMPTY', 'INACTIVE') AND "invoiceId" IS NULL)
  )
);
CREATE UNIQUE INDEX "MonthlyInvoicePreparation_dealershipId_billingMonth_key"
  ON "MonthlyInvoicePreparation"("dealershipId", "billingMonth");
