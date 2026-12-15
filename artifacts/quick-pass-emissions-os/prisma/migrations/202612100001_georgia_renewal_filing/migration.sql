-- Record a complete renewal application's submission date without replacing its
-- currently valid expiration date. Renewal history retains both cycle snapshots.
ALTER TABLE "Employee"
ADD COLUMN "renewalApplicationSubmittedOn" TEXT;

ALTER TABLE "StationAuthorization"
ADD COLUMN "renewalApplicationSubmittedOn" TEXT;

ALTER TABLE "CertificationRenewalHistory"
ADD COLUMN "previousApplicationSubmittedOn" TEXT,
ADD COLUMN "newApplicationSubmittedOn" TEXT;
