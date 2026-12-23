-- Expand before contracting. All original IDs and reference values remain unchanged.
-- Require the ownership review first. No inference of legacy owners.
BEGIN;
SET LOCAL lock_timeout = '3s';
DO $$ BEGIN
  IF EXISTS (SELECT FROM "DailyEmission" WHERE "businessId" IS NULL) THEN
    RAISE EXCEPTION 'Unresolved ownership in DailyEmission';
  END IF;
END $$;
CREATE UNIQUE INDEX "DailyEmission_businessId_sourceRef_key" ON "DailyEmission" ("businessId", "sourceRef");
DO $$ BEGIN
  IF EXISTS (SELECT FROM "DealerVirRecord" WHERE "businessId" IS NULL) THEN
    RAISE EXCEPTION 'Unresolved ownership in DealerVirRecord';
  END IF;
END $$;
CREATE UNIQUE INDEX "DealerVirRecord_businessId_sourceKey_key" ON "DealerVirRecord" ("businessId", "sourceKey");
CREATE UNIQUE INDEX "DealerVirRecord_businessId_reportKey_key" ON "DealerVirRecord" ("businessId", "reportKey");
CREATE UNIQUE INDEX "DealerVirRecord_businessId_testKey_key" ON "DealerVirRecord" ("businessId", "testKey");
DO $$ BEGIN
  IF EXISTS (SELECT FROM "ActionReminder" WHERE "businessId" IS NULL) THEN
    RAISE EXCEPTION 'Unresolved ownership in ActionReminder';
  END IF;
END $$;
CREATE UNIQUE INDEX "ActionReminder_businessId_key_key" ON "ActionReminder" ("businessId", "key");
DO $$ BEGIN
  IF EXISTS (SELECT FROM "Notification" WHERE "businessId" IS NULL) THEN
    RAISE EXCEPTION 'Unresolved ownership in Notification';
  END IF;
END $$;
CREATE UNIQUE INDEX "Notification_businessId_key_key" ON "Notification" ("businessId", "key");
DO $$ BEGIN
  IF EXISTS (SELECT FROM "AutomationDelivery" WHERE "businessId" IS NULL) THEN
    RAISE EXCEPTION 'Unresolved ownership in AutomationDelivery';
  END IF;
END $$;
CREATE UNIQUE INDEX "AutomationDelivery_businessId_key_key" ON "AutomationDelivery" ("businessId", "key");
DO $$ BEGIN
  IF EXISTS (SELECT FROM "GmailInboxAnnotation" WHERE "businessId" IS NULL) THEN
    RAISE EXCEPTION 'Unresolved ownership in GmailInboxAnnotation';
  END IF;
END $$;
CREATE UNIQUE INDEX "GmailInboxAnnotation_businessId_accountEmail_messageId_key" ON "GmailInboxAnnotation" ("businessId", "accountEmail", "messageId");
DROP INDEX "DailyEmission_sourceRef_key";
DROP INDEX "DealerVirRecord_sourceKey_key";
DROP INDEX "DealerVirRecord_reportKey_key";
DROP INDEX "DealerVirRecord_testKey_key";
ALTER TABLE "ActionReminder" DROP CONSTRAINT "ActionReminder_key_key";
DROP INDEX "Notification_key_key";
ALTER TABLE "AutomationDelivery" DROP CONSTRAINT "AutomationDelivery_key_key";
DROP INDEX "GmailInboxAnnotation_accountEmail_messageId_key";
COMMIT;
