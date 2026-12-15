CREATE TYPE "DealerPaymentMethod" AS ENUM ('CHECK', 'CASH');

ALTER TABLE "DealerPayment"
ADD COLUMN "method" "DealerPaymentMethod",
ADD COLUMN "payerReference" TEXT;

ALTER TABLE "DealerInvoicePaymentLink"
ADD COLUMN "retireRequested" BOOLEAN NOT NULL DEFAULT false;
