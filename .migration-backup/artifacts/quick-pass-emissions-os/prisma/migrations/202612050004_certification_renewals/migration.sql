CREATE TYPE "CertificationRenewalProgress" AS ENUM ('NOT_STARTED', 'IN_PROGRESS');

ALTER TABLE "Employee"
ADD COLUMN "certificationRenewalProgress" "CertificationRenewalProgress" NOT NULL DEFAULT 'NOT_STARTED',
ADD COLUMN "certificationRenewalOwnerId" TEXT;

ALTER TABLE "Employee"
ADD CONSTRAINT "Employee_certificationRenewalOwnerId_fkey"
FOREIGN KEY ("certificationRenewalOwnerId") REFERENCES "User"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Employee_certificationRenewalOwnerId_idx"
ON "Employee"("certificationRenewalOwnerId");

CREATE TABLE "StationAuthorization" (
  "id" TEXT NOT NULL,
  "stationHash" TEXT NOT NULL,
  "expiresOn" TEXT,
  "renewalProgress" "CertificationRenewalProgress" NOT NULL DEFAULT 'NOT_STARTED',
  "renewalOwnerId" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StationAuthorization_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "StationAuthorization_stationHash_check" CHECK ("stationHash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "StationAuthorization_expiresOn_check" CHECK (
    "expiresOn" IS NULL OR "expiresOn" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  ),
  CONSTRAINT "StationAuthorization_renewalOwnerId_fkey"
    FOREIGN KEY ("renewalOwnerId") REFERENCES "User"("id")
    ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "StationAuthorization_stationHash_key"
ON "StationAuthorization"("stationHash");
CREATE INDEX "StationAuthorization_expiresOn_idx"
ON "StationAuthorization"("expiresOn");
CREATE INDEX "StationAuthorization_renewalOwnerId_idx"
ON "StationAuthorization"("renewalOwnerId");

CREATE TABLE "CertificationRenewalHistory" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT,
  "stationAuthorizationId" TEXT,
  "previousExpiration" TEXT,
  "newExpiration" TEXT,
  "previousProgress" "CertificationRenewalProgress",
  "newProgress" "CertificationRenewalProgress",
  "previousOwnerId" TEXT,
  "previousOwnerName" TEXT,
  "newOwnerId" TEXT,
  "newOwnerName" TEXT,
  "actorId" TEXT NOT NULL,
  "actorName" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CertificationRenewalHistory_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CertificationRenewalHistory_exactly_one_source_check"
    CHECK (("employeeId" IS NULL) <> ("stationAuthorizationId" IS NULL)),
  CONSTRAINT "CertificationRenewalHistory_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CertificationRenewalHistory_stationAuthorizationId_fkey"
    FOREIGN KEY ("stationAuthorizationId") REFERENCES "StationAuthorization"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CertificationRenewalHistory_actorId_fkey"
    FOREIGN KEY ("actorId") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "CertificationRenewalHistory_employeeId_createdAt_idx"
ON "CertificationRenewalHistory"("employeeId", "createdAt");
CREATE INDEX "CertificationRenewalHistory_stationAuthorizationId_createdAt_idx"
ON "CertificationRenewalHistory"("stationAuthorizationId", "createdAt");
