ALTER TABLE "PersonalSummarySchedule" ADD COLUMN "intervalDays" INTEGER NOT NULL DEFAULT 14,
  ADD COLUMN "time" TEXT NOT NULL DEFAULT '00:00', ADD COLUMN "nextDueAt" TIMESTAMP(3);
ALTER TABLE "SummarySchedule" ADD COLUMN "weekdays" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  ADD COLUMN "recipients" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], ADD COLUMN "nextDueAt" TIMESTAMP(3);
ALTER TABLE "OwnerEmailSetting" ADD COLUMN "weekdays" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  ADD COLUMN "nextDueAt" TIMESTAMP(3);
ALTER TABLE "OwnerEmailSetting" DROP CONSTRAINT "owner_email_setting_valid";
ALTER TABLE "OwnerEmailSetting" ADD CONSTRAINT "owner_email_setting_valid" CHECK (
  "time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "revision" > 0
  AND cardinality("recipients") <= 30 AND cardinality("weekdays") <= 7
  AND "weekdays" <@ ARRAY[1,2,3,4,5,6,7]
);
ALTER TABLE "CertificateAlertSchedule" ADD COLUMN "time" TEXT, ADD COLUMN "stationId" TEXT, ADD COLUMN "nextDueAt" TIMESTAMP(3);

CREATE INDEX "PersonalSummarySchedule_enabled_nextDueAt_idx" ON "PersonalSummarySchedule"("enabled", "nextDueAt");
CREATE INDEX "SummarySchedule_active_nextDueAt_idx" ON "SummarySchedule"("active", "nextDueAt");
CREATE INDEX "OwnerEmailSetting_active_nextDueAt_idx" ON "OwnerEmailSetting"("active", "nextDueAt");
CREATE INDEX "CertificateAlertSchedule_enabled_nextDueAt_idx" ON "CertificateAlertSchedule"("enabled", "nextDueAt");

CREATE INDEX "DoorLock_nextCheckAt_idx" ON "DoorLock"("nextCheckAt");
CREATE INDEX "DealerInvoice_state_autoApproveOnIssueDate_issueDate_idx" ON "DealerInvoice"("state", "autoApproveOnIssueDate", "issueDate");

CREATE TABLE "WorkspaceJobSchedule" (
  "businessId" TEXT NOT NULL REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "kind" TEXT NOT NULL, "enabled" BOOLEAN NOT NULL DEFAULT true, "time" TEXT NOT NULL,
  "weekdays" INTEGER[] NOT NULL, "intervalMinutes" INTEGER NOT NULL, "businessDay" INTEGER NOT NULL DEFAULT 1,
  "version" INTEGER NOT NULL DEFAULT 0, "nextDueAt" TIMESTAMP(3), "leaseUntil" TIMESTAMP(3),
  "leaseToken" TEXT, "deliveredWeek" TEXT,
  CONSTRAINT "WorkspaceJobSchedule_pkey" PRIMARY KEY ("businessId", "kind")
);
CREATE INDEX "WorkspaceJobSchedule_enabled_nextDueAt_idx" ON "WorkspaceJobSchedule"("enabled", "nextDueAt");

CREATE TABLE "WorkspaceJobRun" (
  "id" TEXT PRIMARY KEY,
  "businessId" TEXT NOT NULL REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "kind" TEXT NOT NULL, "dueAt" TIMESTAMP(3) NOT NULL, "startedAt" TIMESTAMP(3) NOT NULL,
  "completedAt" TIMESTAMP(3), "status" TEXT NOT NULL, "detail" TEXT
);
CREATE UNIQUE INDEX "WorkspaceJobRun_businessId_kind_dueAt_key" ON "WorkspaceJobRun"("businessId", "kind", "dueAt");
CREATE INDEX "WorkspaceJobRun_businessId_kind_startedAt_idx" ON "WorkspaceJobRun"("businessId", "kind", "startedAt");

-- Existing workspaces retain the prior 15-minute reminder evaluation window.
INSERT INTO "WorkspaceJobSchedule" ("businessId", "kind", "time", "weekdays", "intervalMinutes", "nextDueAt")
SELECT "id", 'REMINDERS', '00:00', ARRAY[1,2,3,4,5,6,7], 15, CURRENT_TIMESTAMP FROM "Business";

CREATE TABLE "GeorgiaBriefCollectionSchedule" (
  "id" TEXT PRIMARY KEY, "enabled" BOOLEAN NOT NULL DEFAULT true,
  "weekday" INTEGER NOT NULL DEFAULT 1, "time" TEXT NOT NULL DEFAULT '08:00',
  "version" INTEGER NOT NULL DEFAULT 0
);

CREATE FUNCTION notify_emissions_schedule() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('emissions_schedule_changed', '');
  RETURN NULL;
END;
$$;

DO $$
DECLARE name TEXT;
BEGIN
  FOREACH name IN ARRAY ARRAY[
    'WorkspaceJobSchedule', 'GeorgiaBriefCollectionSchedule', 'SummarySchedule',
    'PersonalSummarySchedule', 'OwnerEmailSetting', 'CertificateAlertSchedule',
    'AutomationJob', 'OwnerSummaryEmail', 'CertificateAlertEmail', 'PayrollWeeklyReportDelivery',
    'GoogleBusinessSync', 'DoorLock', 'DealerInvoice'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER emissions_schedule_changed AFTER INSERT OR UPDATE OR DELETE ON %I
       FOR EACH STATEMENT EXECUTE FUNCTION notify_emissions_schedule()', name
    );
  END LOOP;
END;
$$;
