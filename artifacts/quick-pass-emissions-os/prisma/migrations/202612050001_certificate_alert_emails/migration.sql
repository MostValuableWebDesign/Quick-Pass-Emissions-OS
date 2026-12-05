ALTER TABLE "ReminderPolicy" ADD COLUMN "freshnessMinutes" INTEGER;
ALTER TABLE "ReminderPolicy" ADD CONSTRAINT "ReminderPolicy_certificate_freshness"
  CHECK ("freshnessMinutes" IS NULL OR "freshnessMinutes" BETWEEN 5 AND 1440);

CREATE TABLE "CertificateEmailIncident" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "scope" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('REORDER', 'STALE')),
  "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedAt" TIMESTAMP(3)
);
CREATE INDEX "CertificateEmailIncident_scope_kind_closedAt_idx"
  ON "CertificateEmailIncident"("scope", "kind", "closedAt");
CREATE UNIQUE INDEX "CertificateEmailIncident_one_open"
  ON "CertificateEmailIncident"("scope", "kind") WHERE "closedAt" IS NULL;
CREATE TABLE "CertificateAlertEmail" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "incidentId" TEXT NOT NULL REFERENCES "CertificateEmailIncident"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "userId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL,
  "firstAttemptAt" TIMESTAMP(3),
  "leaseToken" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "toEmail" TEXT NOT NULL,
  "fromEmail" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "html" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "providerId" TEXT,
  "acceptedAt" TIMESTAMP(3),
  "failure" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "CertificateAlertEmail_incidentId_userId_key" ON "CertificateAlertEmail"("incidentId", "userId");
CREATE INDEX "CertificateAlertEmail_status_nextAttemptAt_idx" ON "CertificateAlertEmail"("status", "nextAttemptAt");
