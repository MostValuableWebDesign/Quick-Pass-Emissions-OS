CREATE TABLE "CertificateAlertSchedule" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "intervalHours" INTEGER NOT NULL DEFAULT 1
    CHECK ("intervalHours" IN (1, 4, 24)),
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" > 0),
  "lastAttemptAt" TIMESTAMP(3),
  "lastSuccessAt" TIMESTAMP(3),
  "lastError" TEXT,
  "leaseToken" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "updatedBy" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
