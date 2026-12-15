-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "MarketingExpense" DROP CONSTRAINT IF EXISTS "MarketingExpense_reference_key";
DROP INDEX IF EXISTS "MarketingExpense_reference_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "MarketingPromo" DROP CONSTRAINT IF EXISTS "MarketingPromo_code_key";
DROP INDEX IF EXISTS "MarketingPromo_code_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "TaskTemplate" DROP CONSTRAINT IF EXISTS "TaskTemplate_workspaceKey_key";
DROP INDEX IF EXISTS "TaskTemplate_workspaceKey_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "SupplyItem" DROP CONSTRAINT IF EXISTS "SupplyItem_name_key";
DROP INDEX IF EXISTS "SupplyItem_name_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "SupplyPurchase" DROP CONSTRAINT IF EXISTS "SupplyPurchase_reference_key";
DROP INDEX IF EXISTS "SupplyPurchase_reference_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "ManagerFinancialEvidence" DROP CONSTRAINT IF EXISTS "ManagerFinancialEvidence_sourceKey_key";
DROP INDEX IF EXISTS "ManagerFinancialEvidence_sourceKey_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "ManagerFinancialEvidence" DROP CONSTRAINT IF EXISTS "ManagerFinancialEvidence_reference_key";
DROP INDEX IF EXISTS "ManagerFinancialEvidence_reference_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "PayrollWeeklyReport" DROP CONSTRAINT IF EXISTS "PayrollWeeklyReport_weekStart_key";
DROP INDEX IF EXISTS "PayrollWeeklyReport_weekStart_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "CertificateMovement" DROP CONSTRAINT IF EXISTS "CertificateMovement_reference_key";
DROP INDEX IF EXISTS "CertificateMovement_reference_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "CarwashBay" DROP CONSTRAINT IF EXISTS "CarwashBay_slot_key";
DROP INDEX IF EXISTS "CarwashBay_slot_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "CarwashBay" DROP CONSTRAINT IF EXISTS "CarwashBay_identifier_key";
DROP INDEX IF EXISTS "CarwashBay_identifier_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "Equipment" DROP CONSTRAINT IF EXISTS "Equipment_code_key";
DROP INDEX IF EXISTS "Equipment_code_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "ChemicalMovement" DROP CONSTRAINT IF EXISTS "ChemicalMovement_reference_key";
DROP INDEX IF EXISTS "ChemicalMovement_reference_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "BayRentalAgreement" DROP CONSTRAINT IF EXISTS "BayRentalAgreement_reference_key";
DROP INDEX IF EXISTS "BayRentalAgreement_reference_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "RentalPayment" DROP CONSTRAINT IF EXISTS "RentalPayment_reference_key";
DROP INDEX IF EXISTS "RentalPayment_reference_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "Dealership" DROP CONSTRAINT IF EXISTS "Dealership_code_key";
DROP INDEX IF EXISTS "Dealership_code_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "DealerService" DROP CONSTRAINT IF EXISTS "DealerService_reference_key";
DROP INDEX IF EXISTS "DealerService_reference_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "DealerInvoice" DROP CONSTRAINT IF EXISTS "DealerInvoice_number_key";
DROP INDEX IF EXISTS "DealerInvoice_number_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "DealerPayment" DROP CONSTRAINT IF EXISTS "DealerPayment_reference_key";
DROP INDEX IF EXISTS "DealerPayment_reference_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "FinanceEntry" DROP CONSTRAINT IF EXISTS "FinanceEntry_reference_key";
DROP INDEX IF EXISTS "FinanceEntry_reference_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "SummarySchedule" DROP CONSTRAINT IF EXISTS "SummarySchedule_key_revision_key";
DROP INDEX IF EXISTS "SummarySchedule_key_revision_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "ReminderPolicy" DROP CONSTRAINT IF EXISTS "ReminderPolicy_kind_revision_key";
DROP INDEX IF EXISTS "ReminderPolicy_kind_revision_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "ForecastPolicy" DROP CONSTRAINT IF EXISTS "ForecastPolicy_key_revision_key";
DROP INDEX IF EXISTS "ForecastPolicy_key_revision_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "AutomationJob" DROP CONSTRAINT IF EXISTS "AutomationJob_key_key";
DROP INDEX IF EXISTS "AutomationJob_key_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "OwnerEmailReport" DROP CONSTRAINT IF EXISTS "OwnerEmailReport_date_key";
DROP INDEX IF EXISTS "OwnerEmailReport_date_key";

-- DropIndex
-- Some databases hold this key as a constraint, others as an index.
ALTER TABLE "MarketingAttribution" DROP CONSTRAINT IF EXISTS "MarketingAttribution_reference_key";
DROP INDEX IF EXISTS "MarketingAttribution_reference_key";

-- AlterTable
ALTER TABLE "MarketingCampaign" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "MarketingExpense" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "MarketingPromo" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "MarketingObservation" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "MarketingRedemption" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "MarketingAction" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "MarketingMaterial" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "allStations" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PersonalFolder" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PersonalNote" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PersonalTask" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PersonalTaskEvent" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PersonalSummary" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PersonalSummarySchedule" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PersonalSummaryRunner" ADD COLUMN     "businessId" TEXT,
ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "PersonalExpense" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PersonalExpenseEntry" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PersonalExpenseLink" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PersonalExpenseAttachment" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PersonalNoteImage" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PersonalTaskImage" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PersonalExpenseHistory" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PerformancePanelLayout" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "Invite" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "EmployeeSchedule" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "StationAuthorization" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "CertificationRenewalHistory" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "BusinessSetting" ADD COLUMN     "businessId" TEXT,
ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "Closure" DROP CONSTRAINT "Closure_pkey",
ADD COLUMN     "businessId" TEXT,
ADD COLUMN     "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
ADD CONSTRAINT "Closure_pkey" PRIMARY KEY ("id");

-- AlterTable
ALTER TABLE "TaskTemplate" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "TaskInstance" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "TaskDependency" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "ManagerAvailability" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "ManagerCommitment" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "ManagerSchedule" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "SupplyItem" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "SupplyPurchase" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "ManagerFinancialEvidence" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "ManagerBankPolicy" ADD COLUMN     "businessId" TEXT,
ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "TaskEvent" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "ReminderEvent" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "GmailInboxAnnotation" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "JobRun" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "BusinessImport" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PayArrangement" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "CommissionPolicy" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "DailyEmission" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PayrollPeriod" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PayrollInput" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PayrollDraft" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PayrollLine" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PayrollWeeklyReport" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "PayrollWeeklyReportDelivery" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "CertificateSetting" ADD COLUMN     "businessId" TEXT,
ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "CertificateStock" ADD COLUMN     "businessId" TEXT,
ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "CertificateMovement" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "CertificatePurchase" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "CarwashBay" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "Vendor" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "SupportPreference" DROP CONSTRAINT "SupportPreference_pkey",
ADD COLUMN     "businessId" TEXT,
ADD COLUMN     "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
ADD CONSTRAINT "SupportPreference_pkey" PRIMARY KEY ("id");

-- AlterTable
ALTER TABLE "SupportAssociation" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "SupportContactHistory" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "Equipment" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "DowntimeEvent" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "MaintenancePlan" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "MaintenanceTicket" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "MaintenanceEvent" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "ChemicalItem" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "ChemicalMovement" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "BayRentalAgreement" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "RentalCharge" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "RentalPayment" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "Dealership" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "DealerVirUpload" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "DealerVirChunk" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "DealerVirRecord" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "DealerContact" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "DealerService" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "DealerInvoice" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "MonthlyInvoiceSchedule" ADD COLUMN     "businessId" TEXT,
ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "MonthlyInvoicePreparation" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "DealerInvoiceLine" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "DealerPayment" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "DealerInvoicePaymentLink" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "DealerInvoiceEmailResend" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "FinanceEntry" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "StationImport" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "StationRecord" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "StationRevision" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "StationInspectionEvidence" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "StationVehiclePlate" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "InspectionHistoryJob" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "InspectionHistoryWindow" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "InspectionHistoryRow" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "InspectionHistoryDecision" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "StationMapping" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "StationRule" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "StationSetting" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "StationReconciliation" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "SummarySchedule" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "ReminderPolicy" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "CertificateEmailIncident" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "CertificateAlertSchedule" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "CertificateAlertEmail" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "ForecastPolicy" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "AutomationJob" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "SavedSummary" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "ActionReminder" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "AutomationDelivery" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "StationTestExportState" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "OwnerEmailSetting" ADD COLUMN     "businessId" TEXT,
ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "OwnerEmailReport" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "OwnerSummaryEmail" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "DoorLock" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "DoorAccessCode" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "GoogleBusinessConnection" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "GoogleBusinessOAuth" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "AnalyticsStation" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "AnalyticsStationGrant" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "GoogleBusinessLocation" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "GoogleBusinessRequest" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "GoogleBusinessSync" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "GoogleBusinessCache" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "AnalyticsAction" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "MarketingAttribution" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "ChemicalSensor" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "ChemicalSensorCredential" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "ChemicalSensorEvent" ADD COLUMN     "businessId" TEXT;

-- AlterTable
ALTER TABLE "ChemicalSensorIncident" ADD COLUMN     "businessId" TEXT;

-- CreateTable
CREATE TABLE "Business" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "invoicePrefix" TEXT NOT NULL DEFAULT 'INV',
    "environmentIntegrations" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Business_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Station" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "stationHash" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Station_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserStationAccess" (
    "userId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserStationAccess_pkey" PRIMARY KEY ("userId","stationId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Business_slug_key" ON "Business"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Station_stationHash_key" ON "Station"("stationHash");

-- CreateIndex
CREATE INDEX "Station_businessId_idx" ON "Station"("businessId");

-- CreateIndex
CREATE INDEX "UserStationAccess_stationId_idx" ON "UserStationAccess"("stationId");

-- CreateIndex
CREATE INDEX "MarketingCampaign_businessId_idx" ON "MarketingCampaign"("businessId");

-- CreateIndex
CREATE INDEX "MarketingExpense_businessId_idx" ON "MarketingExpense"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingExpense_businessId_reference_key" ON "MarketingExpense"("businessId", "reference");

-- CreateIndex
CREATE INDEX "MarketingPromo_businessId_idx" ON "MarketingPromo"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingPromo_businessId_code_key" ON "MarketingPromo"("businessId", "code");

-- CreateIndex
CREATE INDEX "MarketingObservation_businessId_idx" ON "MarketingObservation"("businessId");

-- CreateIndex
CREATE INDEX "MarketingRedemption_businessId_idx" ON "MarketingRedemption"("businessId");

-- CreateIndex
CREATE INDEX "MarketingAction_businessId_idx" ON "MarketingAction"("businessId");

-- CreateIndex
CREATE INDEX "MarketingMaterial_businessId_idx" ON "MarketingMaterial"("businessId");

-- CreateIndex
CREATE INDEX "User_businessId_idx" ON "User"("businessId");

-- CreateIndex
CREATE INDEX "PersonalFolder_businessId_idx" ON "PersonalFolder"("businessId");

-- CreateIndex
CREATE INDEX "PersonalNote_businessId_idx" ON "PersonalNote"("businessId");

-- CreateIndex
CREATE INDEX "PersonalTask_businessId_idx" ON "PersonalTask"("businessId");

-- CreateIndex
CREATE INDEX "PersonalTaskEvent_businessId_idx" ON "PersonalTaskEvent"("businessId");

-- CreateIndex
CREATE INDEX "PersonalSummary_businessId_idx" ON "PersonalSummary"("businessId");

-- CreateIndex
CREATE INDEX "PersonalSummarySchedule_businessId_idx" ON "PersonalSummarySchedule"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "PersonalSummaryRunner_businessId_key" ON "PersonalSummaryRunner"("businessId");

-- CreateIndex
CREATE INDEX "PersonalExpense_businessId_idx" ON "PersonalExpense"("businessId");

-- CreateIndex
CREATE INDEX "PersonalExpenseEntry_businessId_idx" ON "PersonalExpenseEntry"("businessId");

-- CreateIndex
CREATE INDEX "PersonalExpenseLink_businessId_idx" ON "PersonalExpenseLink"("businessId");

-- CreateIndex
CREATE INDEX "PersonalExpenseAttachment_businessId_idx" ON "PersonalExpenseAttachment"("businessId");

-- CreateIndex
CREATE INDEX "PersonalNoteImage_businessId_idx" ON "PersonalNoteImage"("businessId");

-- CreateIndex
CREATE INDEX "PersonalTaskImage_businessId_idx" ON "PersonalTaskImage"("businessId");

-- CreateIndex
CREATE INDEX "PersonalExpenseHistory_businessId_idx" ON "PersonalExpenseHistory"("businessId");

-- CreateIndex
CREATE INDEX "PerformancePanelLayout_businessId_idx" ON "PerformancePanelLayout"("businessId");

-- CreateIndex
CREATE INDEX "Employee_businessId_idx" ON "Employee"("businessId");

-- CreateIndex
CREATE INDEX "Invite_businessId_idx" ON "Invite"("businessId");

-- CreateIndex
CREATE INDEX "EmployeeSchedule_businessId_idx" ON "EmployeeSchedule"("businessId");

-- CreateIndex
CREATE INDEX "StationAuthorization_businessId_idx" ON "StationAuthorization"("businessId");

-- CreateIndex
CREATE INDEX "CertificationRenewalHistory_businessId_idx" ON "CertificationRenewalHistory"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessSetting_businessId_key" ON "BusinessSetting"("businessId");

-- CreateIndex
CREATE INDEX "Closure_businessId_idx" ON "Closure"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "Closure_businessId_date_key" ON "Closure"("businessId", "date");

-- CreateIndex
CREATE INDEX "TaskTemplate_businessId_idx" ON "TaskTemplate"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "TaskTemplate_businessId_workspaceKey_key" ON "TaskTemplate"("businessId", "workspaceKey");

-- CreateIndex
CREATE INDEX "TaskInstance_businessId_idx" ON "TaskInstance"("businessId");

-- CreateIndex
CREATE INDEX "TaskDependency_businessId_idx" ON "TaskDependency"("businessId");

-- CreateIndex
CREATE INDEX "ManagerAvailability_businessId_idx" ON "ManagerAvailability"("businessId");

-- CreateIndex
CREATE INDEX "ManagerCommitment_businessId_idx" ON "ManagerCommitment"("businessId");

-- CreateIndex
CREATE INDEX "ManagerSchedule_businessId_idx" ON "ManagerSchedule"("businessId");

-- CreateIndex
CREATE INDEX "SupplyItem_businessId_idx" ON "SupplyItem"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplyItem_businessId_name_key" ON "SupplyItem"("businessId", "name");

-- CreateIndex
CREATE INDEX "SupplyPurchase_businessId_idx" ON "SupplyPurchase"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplyPurchase_businessId_reference_key" ON "SupplyPurchase"("businessId", "reference");

-- CreateIndex
CREATE INDEX "ManagerFinancialEvidence_businessId_idx" ON "ManagerFinancialEvidence"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "ManagerFinancialEvidence_businessId_sourceKey_key" ON "ManagerFinancialEvidence"("businessId", "sourceKey");

-- CreateIndex
CREATE UNIQUE INDEX "ManagerFinancialEvidence_businessId_reference_key" ON "ManagerFinancialEvidence"("businessId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "ManagerBankPolicy_businessId_key" ON "ManagerBankPolicy"("businessId");

-- CreateIndex
CREATE INDEX "TaskEvent_businessId_idx" ON "TaskEvent"("businessId");

-- CreateIndex
CREATE INDEX "Notification_businessId_idx" ON "Notification"("businessId");

-- CreateIndex
CREATE INDEX "ReminderEvent_businessId_idx" ON "ReminderEvent"("businessId");

-- CreateIndex
CREATE INDEX "GmailInboxAnnotation_businessId_idx" ON "GmailInboxAnnotation"("businessId");

-- CreateIndex
CREATE INDEX "AuditLog_businessId_idx" ON "AuditLog"("businessId");

-- CreateIndex
CREATE INDEX "JobRun_businessId_idx" ON "JobRun"("businessId");

-- CreateIndex
CREATE INDEX "BusinessImport_businessId_idx" ON "BusinessImport"("businessId");

-- CreateIndex
CREATE INDEX "PayArrangement_businessId_idx" ON "PayArrangement"("businessId");

-- CreateIndex
CREATE INDEX "CommissionPolicy_businessId_idx" ON "CommissionPolicy"("businessId");

-- CreateIndex
CREATE INDEX "DailyEmission_businessId_idx" ON "DailyEmission"("businessId");

-- CreateIndex
CREATE INDEX "PayrollPeriod_businessId_idx" ON "PayrollPeriod"("businessId");

-- CreateIndex
CREATE INDEX "PayrollInput_businessId_idx" ON "PayrollInput"("businessId");

-- CreateIndex
CREATE INDEX "PayrollDraft_businessId_idx" ON "PayrollDraft"("businessId");

-- CreateIndex
CREATE INDEX "PayrollLine_businessId_idx" ON "PayrollLine"("businessId");

-- CreateIndex
CREATE INDEX "PayrollWeeklyReport_businessId_idx" ON "PayrollWeeklyReport"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollWeeklyReport_businessId_weekStart_key" ON "PayrollWeeklyReport"("businessId", "weekStart");

-- CreateIndex
CREATE INDEX "PayrollWeeklyReportDelivery_businessId_idx" ON "PayrollWeeklyReportDelivery"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "CertificateSetting_businessId_key" ON "CertificateSetting"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "CertificateStock_businessId_key" ON "CertificateStock"("businessId");

-- CreateIndex
CREATE INDEX "CertificateMovement_businessId_idx" ON "CertificateMovement"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "CertificateMovement_businessId_reference_key" ON "CertificateMovement"("businessId", "reference");

-- CreateIndex
CREATE INDEX "CertificatePurchase_businessId_idx" ON "CertificatePurchase"("businessId");

-- CreateIndex
CREATE INDEX "CarwashBay_businessId_idx" ON "CarwashBay"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "CarwashBay_businessId_slot_key" ON "CarwashBay"("businessId", "slot");

-- CreateIndex
CREATE UNIQUE INDEX "CarwashBay_businessId_identifier_key" ON "CarwashBay"("businessId", "identifier");

-- CreateIndex
CREATE INDEX "Vendor_businessId_idx" ON "Vendor"("businessId");

-- CreateIndex
CREATE INDEX "SupportPreference_businessId_idx" ON "SupportPreference"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "SupportPreference_businessId_category_key" ON "SupportPreference"("businessId", "category");

-- CreateIndex
CREATE INDEX "SupportAssociation_businessId_idx" ON "SupportAssociation"("businessId");

-- CreateIndex
CREATE INDEX "SupportContactHistory_businessId_idx" ON "SupportContactHistory"("businessId");

-- CreateIndex
CREATE INDEX "Equipment_businessId_idx" ON "Equipment"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "Equipment_businessId_code_key" ON "Equipment"("businessId", "code");

-- CreateIndex
CREATE INDEX "DowntimeEvent_businessId_idx" ON "DowntimeEvent"("businessId");

-- CreateIndex
CREATE INDEX "MaintenancePlan_businessId_idx" ON "MaintenancePlan"("businessId");

-- CreateIndex
CREATE INDEX "MaintenanceTicket_businessId_idx" ON "MaintenanceTicket"("businessId");

-- CreateIndex
CREATE INDEX "MaintenanceEvent_businessId_idx" ON "MaintenanceEvent"("businessId");

-- CreateIndex
CREATE INDEX "ChemicalItem_businessId_idx" ON "ChemicalItem"("businessId");

-- CreateIndex
CREATE INDEX "ChemicalMovement_businessId_idx" ON "ChemicalMovement"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "ChemicalMovement_businessId_reference_key" ON "ChemicalMovement"("businessId", "reference");

-- CreateIndex
CREATE INDEX "BayRentalAgreement_businessId_idx" ON "BayRentalAgreement"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "BayRentalAgreement_businessId_reference_key" ON "BayRentalAgreement"("businessId", "reference");

-- CreateIndex
CREATE INDEX "RentalCharge_businessId_idx" ON "RentalCharge"("businessId");

-- CreateIndex
CREATE INDEX "RentalPayment_businessId_idx" ON "RentalPayment"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "RentalPayment_businessId_reference_key" ON "RentalPayment"("businessId", "reference");

-- CreateIndex
CREATE INDEX "Dealership_businessId_idx" ON "Dealership"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "Dealership_businessId_code_key" ON "Dealership"("businessId", "code");

-- CreateIndex
CREATE INDEX "DealerVirUpload_businessId_idx" ON "DealerVirUpload"("businessId");

-- CreateIndex
CREATE INDEX "DealerVirChunk_businessId_idx" ON "DealerVirChunk"("businessId");

-- CreateIndex
CREATE INDEX "DealerVirRecord_businessId_idx" ON "DealerVirRecord"("businessId");

-- CreateIndex
CREATE INDEX "DealerContact_businessId_idx" ON "DealerContact"("businessId");

-- CreateIndex
CREATE INDEX "DealerService_businessId_idx" ON "DealerService"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "DealerService_businessId_reference_key" ON "DealerService"("businessId", "reference");

-- CreateIndex
CREATE INDEX "DealerInvoice_businessId_idx" ON "DealerInvoice"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "DealerInvoice_businessId_number_key" ON "DealerInvoice"("businessId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "MonthlyInvoiceSchedule_businessId_key" ON "MonthlyInvoiceSchedule"("businessId");

-- CreateIndex
CREATE INDEX "MonthlyInvoicePreparation_businessId_idx" ON "MonthlyInvoicePreparation"("businessId");

-- CreateIndex
CREATE INDEX "DealerInvoiceLine_businessId_idx" ON "DealerInvoiceLine"("businessId");

-- CreateIndex
CREATE INDEX "DealerPayment_businessId_idx" ON "DealerPayment"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "DealerPayment_businessId_reference_key" ON "DealerPayment"("businessId", "reference");

-- CreateIndex
CREATE INDEX "DealerInvoicePaymentLink_businessId_idx" ON "DealerInvoicePaymentLink"("businessId");

-- CreateIndex
CREATE INDEX "DealerInvoiceEmailResend_businessId_idx" ON "DealerInvoiceEmailResend"("businessId");

-- CreateIndex
CREATE INDEX "FinanceEntry_businessId_idx" ON "FinanceEntry"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceEntry_businessId_reference_key" ON "FinanceEntry"("businessId", "reference");

-- CreateIndex
CREATE INDEX "StationImport_businessId_idx" ON "StationImport"("businessId");

-- CreateIndex
CREATE INDEX "StationRecord_businessId_idx" ON "StationRecord"("businessId");

-- CreateIndex
CREATE INDEX "StationRevision_businessId_idx" ON "StationRevision"("businessId");

-- CreateIndex
CREATE INDEX "StationInspectionEvidence_businessId_idx" ON "StationInspectionEvidence"("businessId");

-- CreateIndex
CREATE INDEX "StationVehiclePlate_businessId_idx" ON "StationVehiclePlate"("businessId");

-- CreateIndex
CREATE INDEX "InspectionHistoryJob_businessId_idx" ON "InspectionHistoryJob"("businessId");

-- CreateIndex
CREATE INDEX "InspectionHistoryWindow_businessId_idx" ON "InspectionHistoryWindow"("businessId");

-- CreateIndex
CREATE INDEX "InspectionHistoryRow_businessId_idx" ON "InspectionHistoryRow"("businessId");

-- CreateIndex
CREATE INDEX "InspectionHistoryDecision_businessId_idx" ON "InspectionHistoryDecision"("businessId");

-- CreateIndex
CREATE INDEX "StationMapping_businessId_idx" ON "StationMapping"("businessId");

-- CreateIndex
CREATE INDEX "StationRule_businessId_idx" ON "StationRule"("businessId");

-- CreateIndex
CREATE INDEX "StationSetting_businessId_idx" ON "StationSetting"("businessId");

-- CreateIndex
CREATE INDEX "StationReconciliation_businessId_idx" ON "StationReconciliation"("businessId");

-- CreateIndex
CREATE INDEX "SummarySchedule_businessId_idx" ON "SummarySchedule"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "SummarySchedule_businessId_key_revision_key" ON "SummarySchedule"("businessId", "key", "revision");

-- CreateIndex
CREATE INDEX "ReminderPolicy_businessId_idx" ON "ReminderPolicy"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "ReminderPolicy_businessId_kind_revision_key" ON "ReminderPolicy"("businessId", "kind", "revision");

-- CreateIndex
CREATE INDEX "CertificateEmailIncident_businessId_idx" ON "CertificateEmailIncident"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "CertificateAlertSchedule_businessId_key" ON "CertificateAlertSchedule"("businessId");

-- CreateIndex
CREATE INDEX "CertificateAlertEmail_businessId_idx" ON "CertificateAlertEmail"("businessId");

-- CreateIndex
CREATE INDEX "ForecastPolicy_businessId_idx" ON "ForecastPolicy"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "ForecastPolicy_businessId_key_revision_key" ON "ForecastPolicy"("businessId", "key", "revision");

-- CreateIndex
CREATE INDEX "AutomationJob_businessId_idx" ON "AutomationJob"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationJob_businessId_key_key" ON "AutomationJob"("businessId", "key");

-- CreateIndex
CREATE INDEX "SavedSummary_businessId_idx" ON "SavedSummary"("businessId");

-- CreateIndex
CREATE INDEX "ActionReminder_businessId_idx" ON "ActionReminder"("businessId");

-- CreateIndex
CREATE INDEX "AutomationDelivery_businessId_idx" ON "AutomationDelivery"("businessId");

-- CreateIndex
CREATE INDEX "StationTestExportState_businessId_idx" ON "StationTestExportState"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "OwnerEmailSetting_businessId_key" ON "OwnerEmailSetting"("businessId");

-- CreateIndex
CREATE INDEX "OwnerEmailReport_businessId_idx" ON "OwnerEmailReport"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "OwnerEmailReport_businessId_date_key" ON "OwnerEmailReport"("businessId", "date");

-- CreateIndex
CREATE INDEX "OwnerSummaryEmail_businessId_idx" ON "OwnerSummaryEmail"("businessId");

-- CreateIndex
CREATE INDEX "DoorLock_businessId_idx" ON "DoorLock"("businessId");

-- CreateIndex
CREATE INDEX "DoorAccessCode_businessId_idx" ON "DoorAccessCode"("businessId");

-- CreateIndex
CREATE INDEX "GoogleBusinessConnection_businessId_idx" ON "GoogleBusinessConnection"("businessId");

-- CreateIndex
CREATE INDEX "GoogleBusinessOAuth_businessId_idx" ON "GoogleBusinessOAuth"("businessId");

-- CreateIndex
CREATE INDEX "AnalyticsStation_businessId_idx" ON "AnalyticsStation"("businessId");

-- CreateIndex
CREATE INDEX "AnalyticsStationGrant_businessId_idx" ON "AnalyticsStationGrant"("businessId");

-- CreateIndex
CREATE INDEX "GoogleBusinessLocation_businessId_idx" ON "GoogleBusinessLocation"("businessId");

-- CreateIndex
CREATE INDEX "GoogleBusinessRequest_businessId_idx" ON "GoogleBusinessRequest"("businessId");

-- CreateIndex
CREATE INDEX "GoogleBusinessSync_businessId_idx" ON "GoogleBusinessSync"("businessId");

-- CreateIndex
CREATE INDEX "GoogleBusinessCache_businessId_idx" ON "GoogleBusinessCache"("businessId");

-- CreateIndex
CREATE INDEX "AnalyticsAction_businessId_idx" ON "AnalyticsAction"("businessId");

-- CreateIndex
CREATE INDEX "MarketingAttribution_businessId_idx" ON "MarketingAttribution"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingAttribution_businessId_reference_key" ON "MarketingAttribution"("businessId", "reference");

-- CreateIndex
CREATE INDEX "ChemicalSensor_businessId_idx" ON "ChemicalSensor"("businessId");

-- CreateIndex
CREATE INDEX "ChemicalSensorCredential_businessId_idx" ON "ChemicalSensorCredential"("businessId");

-- CreateIndex
CREATE INDEX "ChemicalSensorEvent_businessId_idx" ON "ChemicalSensorEvent"("businessId");

-- CreateIndex
CREATE INDEX "ChemicalSensorIncident_businessId_idx" ON "ChemicalSensorIncident"("businessId");

-- AddForeignKey
ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingExpense" ADD CONSTRAINT "MarketingExpense_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingPromo" ADD CONSTRAINT "MarketingPromo_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingObservation" ADD CONSTRAINT "MarketingObservation_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingRedemption" ADD CONSTRAINT "MarketingRedemption_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingAction" ADD CONSTRAINT "MarketingAction_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingMaterial" ADD CONSTRAINT "MarketingMaterial_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalFolder" ADD CONSTRAINT "PersonalFolder_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalNote" ADD CONSTRAINT "PersonalNote_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalTask" ADD CONSTRAINT "PersonalTask_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalTaskEvent" ADD CONSTRAINT "PersonalTaskEvent_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalSummary" ADD CONSTRAINT "PersonalSummary_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalSummarySchedule" ADD CONSTRAINT "PersonalSummarySchedule_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalSummaryRunner" ADD CONSTRAINT "PersonalSummaryRunner_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalExpense" ADD CONSTRAINT "PersonalExpense_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalExpenseEntry" ADD CONSTRAINT "PersonalExpenseEntry_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalExpenseLink" ADD CONSTRAINT "PersonalExpenseLink_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalExpenseAttachment" ADD CONSTRAINT "PersonalExpenseAttachment_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalNoteImage" ADD CONSTRAINT "PersonalNoteImage_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalTaskImage" ADD CONSTRAINT "PersonalTaskImage_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalExpenseHistory" ADD CONSTRAINT "PersonalExpenseHistory_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PerformancePanelLayout" ADD CONSTRAINT "PerformancePanelLayout_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invite" ADD CONSTRAINT "Invite_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeSchedule" ADD CONSTRAINT "EmployeeSchedule_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StationAuthorization" ADD CONSTRAINT "StationAuthorization_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificationRenewalHistory" ADD CONSTRAINT "CertificationRenewalHistory_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessSetting" ADD CONSTRAINT "BusinessSetting_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Closure" ADD CONSTRAINT "Closure_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskTemplate" ADD CONSTRAINT "TaskTemplate_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskInstance" ADD CONSTRAINT "TaskInstance_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskDependency" ADD CONSTRAINT "TaskDependency_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManagerAvailability" ADD CONSTRAINT "ManagerAvailability_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManagerCommitment" ADD CONSTRAINT "ManagerCommitment_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManagerSchedule" ADD CONSTRAINT "ManagerSchedule_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplyItem" ADD CONSTRAINT "SupplyItem_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplyPurchase" ADD CONSTRAINT "SupplyPurchase_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManagerFinancialEvidence" ADD CONSTRAINT "ManagerFinancialEvidence_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManagerBankPolicy" ADD CONSTRAINT "ManagerBankPolicy_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskEvent" ADD CONSTRAINT "TaskEvent_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReminderEvent" ADD CONSTRAINT "ReminderEvent_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GmailInboxAnnotation" ADD CONSTRAINT "GmailInboxAnnotation_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobRun" ADD CONSTRAINT "JobRun_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessImport" ADD CONSTRAINT "BusinessImport_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayArrangement" ADD CONSTRAINT "PayArrangement_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionPolicy" ADD CONSTRAINT "CommissionPolicy_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyEmission" ADD CONSTRAINT "DailyEmission_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollPeriod" ADD CONSTRAINT "PayrollPeriod_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollInput" ADD CONSTRAINT "PayrollInput_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollDraft" ADD CONSTRAINT "PayrollDraft_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollLine" ADD CONSTRAINT "PayrollLine_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollWeeklyReport" ADD CONSTRAINT "PayrollWeeklyReport_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollWeeklyReportDelivery" ADD CONSTRAINT "PayrollWeeklyReportDelivery_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificateSetting" ADD CONSTRAINT "CertificateSetting_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificateStock" ADD CONSTRAINT "CertificateStock_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificateMovement" ADD CONSTRAINT "CertificateMovement_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificatePurchase" ADD CONSTRAINT "CertificatePurchase_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CarwashBay" ADD CONSTRAINT "CarwashBay_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vendor" ADD CONSTRAINT "Vendor_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportPreference" ADD CONSTRAINT "SupportPreference_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportAssociation" ADD CONSTRAINT "SupportAssociation_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportContactHistory" ADD CONSTRAINT "SupportContactHistory_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DowntimeEvent" ADD CONSTRAINT "DowntimeEvent_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaintenancePlan" ADD CONSTRAINT "MaintenancePlan_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaintenanceTicket" ADD CONSTRAINT "MaintenanceTicket_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaintenanceEvent" ADD CONSTRAINT "MaintenanceEvent_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChemicalItem" ADD CONSTRAINT "ChemicalItem_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChemicalMovement" ADD CONSTRAINT "ChemicalMovement_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BayRentalAgreement" ADD CONSTRAINT "BayRentalAgreement_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RentalCharge" ADD CONSTRAINT "RentalCharge_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RentalPayment" ADD CONSTRAINT "RentalPayment_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dealership" ADD CONSTRAINT "Dealership_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerVirUpload" ADD CONSTRAINT "DealerVirUpload_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerVirChunk" ADD CONSTRAINT "DealerVirChunk_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerVirRecord" ADD CONSTRAINT "DealerVirRecord_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerContact" ADD CONSTRAINT "DealerContact_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerService" ADD CONSTRAINT "DealerService_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerInvoice" ADD CONSTRAINT "DealerInvoice_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonthlyInvoiceSchedule" ADD CONSTRAINT "MonthlyInvoiceSchedule_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonthlyInvoicePreparation" ADD CONSTRAINT "MonthlyInvoicePreparation_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerInvoiceLine" ADD CONSTRAINT "DealerInvoiceLine_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerPayment" ADD CONSTRAINT "DealerPayment_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerInvoicePaymentLink" ADD CONSTRAINT "DealerInvoicePaymentLink_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealerInvoiceEmailResend" ADD CONSTRAINT "DealerInvoiceEmailResend_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StationImport" ADD CONSTRAINT "StationImport_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StationRecord" ADD CONSTRAINT "StationRecord_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StationRevision" ADD CONSTRAINT "StationRevision_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StationInspectionEvidence" ADD CONSTRAINT "StationInspectionEvidence_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StationVehiclePlate" ADD CONSTRAINT "StationVehiclePlate_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InspectionHistoryJob" ADD CONSTRAINT "InspectionHistoryJob_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InspectionHistoryWindow" ADD CONSTRAINT "InspectionHistoryWindow_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InspectionHistoryRow" ADD CONSTRAINT "InspectionHistoryRow_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InspectionHistoryDecision" ADD CONSTRAINT "InspectionHistoryDecision_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StationMapping" ADD CONSTRAINT "StationMapping_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StationRule" ADD CONSTRAINT "StationRule_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StationSetting" ADD CONSTRAINT "StationSetting_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StationReconciliation" ADD CONSTRAINT "StationReconciliation_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SummarySchedule" ADD CONSTRAINT "SummarySchedule_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReminderPolicy" ADD CONSTRAINT "ReminderPolicy_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificateEmailIncident" ADD CONSTRAINT "CertificateEmailIncident_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificateAlertSchedule" ADD CONSTRAINT "CertificateAlertSchedule_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificateAlertEmail" ADD CONSTRAINT "CertificateAlertEmail_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ForecastPolicy" ADD CONSTRAINT "ForecastPolicy_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationJob" ADD CONSTRAINT "AutomationJob_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedSummary" ADD CONSTRAINT "SavedSummary_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionReminder" ADD CONSTRAINT "ActionReminder_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationDelivery" ADD CONSTRAINT "AutomationDelivery_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StationTestExportState" ADD CONSTRAINT "StationTestExportState_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OwnerEmailSetting" ADD CONSTRAINT "OwnerEmailSetting_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OwnerEmailReport" ADD CONSTRAINT "OwnerEmailReport_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OwnerSummaryEmail" ADD CONSTRAINT "OwnerSummaryEmail_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoorLock" ADD CONSTRAINT "DoorLock_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoorAccessCode" ADD CONSTRAINT "DoorAccessCode_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleBusinessConnection" ADD CONSTRAINT "GoogleBusinessConnection_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleBusinessOAuth" ADD CONSTRAINT "GoogleBusinessOAuth_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalyticsStation" ADD CONSTRAINT "AnalyticsStation_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalyticsStationGrant" ADD CONSTRAINT "AnalyticsStationGrant_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleBusinessLocation" ADD CONSTRAINT "GoogleBusinessLocation_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleBusinessRequest" ADD CONSTRAINT "GoogleBusinessRequest_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleBusinessSync" ADD CONSTRAINT "GoogleBusinessSync_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoogleBusinessCache" ADD CONSTRAINT "GoogleBusinessCache_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalyticsAction" ADD CONSTRAINT "AnalyticsAction_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingAttribution" ADD CONSTRAINT "MarketingAttribution_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChemicalSensor" ADD CONSTRAINT "ChemicalSensor_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChemicalSensorCredential" ADD CONSTRAINT "ChemicalSensorCredential_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChemicalSensorEvent" ADD CONSTRAINT "ChemicalSensorEvent_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChemicalSensorIncident" ADD CONSTRAINT "ChemicalSensorIncident_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Station" ADD CONSTRAINT "Station_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserStationAccess" ADD CONSTRAINT "UserStationAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserStationAccess" ADD CONSTRAINT "UserStationAccess_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "Station"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Database guard for business isolation (defense in depth behind the application scope).
-- New or updated rows must name a business, cannot move between businesses, and every
-- single-column foreign key into another business-owned table must stay in the same business.
-- The tenancy backfill sets app.tenancy_backfill=on locally while assigning legacy rows.
CREATE OR REPLACE FUNCTION enforce_business_scope() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  fk record;
  new_row jsonb := to_jsonb(NEW);
  old_row jsonb;
  child_business text := new_row->>'businessId';
  ref_value text;
  ref_business text;
BEGIN
  IF current_setting('app.tenancy_backfill', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF child_business IS NULL THEN
    RAISE EXCEPTION 'Business ownership is required for %', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    old_row := to_jsonb(OLD);
    IF old_row->>'businessId' IS DISTINCT FROM child_business THEN
      RAISE EXCEPTION 'Records cannot move between businesses (%)', TG_TABLE_NAME USING ERRCODE = '23514';
    END IF;
  END IF;
  FOR fk IN
    SELECT a.attname AS col, c.confrelid::regclass::text AS ref_table, fa.attname AS ref_col
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    JOIN pg_attribute fa ON fa.attrelid = c.confrelid AND fa.attnum = c.confkey[1]
    WHERE c.conrelid = TG_RELID AND c.contype = 'f' AND cardinality(c.conkey) = 1
      AND a.attname <> 'businessId'
      AND EXISTS (
        SELECT 1 FROM pg_attribute b
        WHERE b.attrelid = c.confrelid AND b.attname = 'businessId' AND NOT b.attisdropped
      )
  LOOP
    ref_value := new_row->>fk.col;
    CONTINUE WHEN ref_value IS NULL;
    CONTINUE WHEN TG_OP = 'UPDATE' AND ref_value IS NOT DISTINCT FROM old_row->>fk.col;
    EXECUTE format('SELECT "businessId" FROM %s WHERE %I = $1', fk.ref_table, fk.ref_col)
      INTO ref_business USING ref_value;
    IF ref_business IS DISTINCT FROM child_business THEN
      RAISE EXCEPTION 'Cross-business reference refused on %.%', TG_TABLE_NAME, fk.col
        USING ERRCODE = '23503';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;

DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT table_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND column_name = 'businessId' AND table_name <> 'Business'
  LOOP
    EXECUTE format(
      'CREATE TRIGGER business_scope_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION enforce_business_scope()',
      t.table_name
    );
  END LOOP;
END
$$;

-- One settings row per business: keep the original value checks, drop the single-ID checks.
ALTER TABLE "MonthlyInvoiceSchedule" DROP CONSTRAINT IF EXISTS "MonthlyInvoiceSchedule_singleton";
ALTER TABLE "OwnerEmailSetting" DROP CONSTRAINT IF EXISTS "owner_email_setting_valid";
ALTER TABLE "OwnerEmailSetting" ADD CONSTRAINT "owner_email_setting_valid"
  CHECK ("time" = '18:30' AND "revision" > 0 AND cardinality("recipients") <= 30);
