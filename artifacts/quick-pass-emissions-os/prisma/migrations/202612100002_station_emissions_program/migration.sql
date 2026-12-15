CREATE TYPE "StationEmissionsProgram" AS ENUM ('GEORGIA');

ALTER TABLE "Station"
ADD COLUMN "emissionsProgram" "StationEmissionsProgram";
