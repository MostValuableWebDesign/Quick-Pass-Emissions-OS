CREATE TABLE "PayrollWeeklyReport" (
    "id" TEXT NOT NULL,
    "weekStart" TEXT NOT NULL,
    "weekEnd" TEXT NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "generatedBy" TEXT,
    "payload" JSONB NOT NULL,
    CONSTRAINT "PayrollWeeklyReport_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PayrollWeeklyReportDelivery" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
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
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollWeeklyReportDelivery_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PayrollWeeklyReport_weekStart_key" ON "PayrollWeeklyReport"("weekStart");
CREATE INDEX "PayrollWeeklyReport_weekEnd_idx" ON "PayrollWeeklyReport"("weekEnd");
CREATE UNIQUE INDEX "PayrollWeeklyReportDelivery_reportId_userId_key"
    ON "PayrollWeeklyReportDelivery"("reportId", "userId");
CREATE INDEX "PayrollWeeklyReportDelivery_status_nextAttemptAt_idx"
    ON "PayrollWeeklyReportDelivery"("status", "nextAttemptAt");

ALTER TABLE "PayrollWeeklyReport"
    ADD CONSTRAINT "PayrollWeeklyReport_generatedBy_fkey"
    FOREIGN KEY ("generatedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PayrollWeeklyReportDelivery"
    ADD CONSTRAINT "PayrollWeeklyReportDelivery_reportId_fkey"
    FOREIGN KEY ("reportId") REFERENCES "PayrollWeeklyReport"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayrollWeeklyReportDelivery"
    ADD CONSTRAINT "PayrollWeeklyReportDelivery_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
