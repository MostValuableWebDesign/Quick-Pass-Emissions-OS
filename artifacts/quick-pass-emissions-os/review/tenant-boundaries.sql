-- Reviewed together with tenant-boundaries.ts. Run only inside its pinned transaction.
-- No row changes. Use the same station key as the original source system.
CREATE FUNCTION public.qp_station_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  incoming jsonb := to_jsonb(NEW);
  station text;
BEGIN
  IF TG_TABLE_NAME = 'Station' THEN
    IF TG_OP = 'UPDATE' AND (OLD.id, OLD."stationHash", OLD."businessId", OLD."registeredNumber")
      IS DISTINCT FROM (NEW.id, NEW."stationHash", NEW."businessId", NEW."registeredNumber") THEN
      RAISE EXCEPTION 'Station identity change requires separate review';
    END IF;
    IF TG_OP = 'INSERT' AND current_user = 'qp_tenant' AND
      (NEW."registeredNumber" OR NEW."stationHash" !~ '^provisional:[a-f0-9]{64}$') THEN
      RAISE EXCEPTION 'Registration requires verification';
    END IF;
  ELSIF TG_TABLE_NAME = 'UserStationAccess' THEN
    IF NOT EXISTS (SELECT FROM "User" u JOIN "Station" s ON s."businessId"=u."businessId"
        WHERE u.id=NEW."userId" AND s.id=NEW."stationId") THEN
      RAISE EXCEPTION 'Invalid station grant';
    END IF;
  ELSIF TG_TABLE_NAME = 'CertificateAlertSchedule' THEN
    IF NEW."stationId" IS NOT NULL AND NOT EXISTS (SELECT FROM "Station"
       WHERE id=NEW."stationId" AND "businessId"=NEW."businessId" AND "certificatePortal") THEN
      RAISE EXCEPTION 'Invalid certificate station';
    END IF;
  ELSIF incoming ? 'stationHashes' THEN
    IF jsonb_typeof(incoming->'stationHashes') IS DISTINCT FROM 'array'
      OR jsonb_array_length(incoming->'stationHashes')=0 THEN
      RAISE EXCEPTION 'Station list required';
    END IF;
    FOR station IN SELECT jsonb_array_elements_text(incoming->'stationHashes') LOOP
      IF NOT EXISTS (SELECT FROM "Station" s WHERE s."stationHash"=station AND s."businessId"=NEW."businessId") THEN
        RAISE EXCEPTION 'Unverified station in list';
      END IF;
    END LOOP;
  ELSIF incoming ? 'stationHash' THEN
    IF NOT EXISTS (SELECT FROM "Station" s WHERE s."businessId"=NEW."businessId" AND s."stationHash"=NEW."stationHash"
        AND (TG_TABLE_NAME <> 'StationGcafConnection' OR s.id=incoming->>'stationId')) THEN
      RAISE EXCEPTION 'Invalid station ownership';
    END IF;
    IF TG_OP='UPDATE' AND OLD."stationHash" IS DISTINCT FROM NEW."stationHash" THEN
      RAISE EXCEPTION 'Station history cannot be moved';
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'StationRevision' THEN
    IF NOT EXISTS (SELECT FROM "StationRecord" WHERE id=NEW."recordId" AND "stationHash"=NEW."stationHash" AND "businessId"=NEW."businessId")
        OR NOT EXISTS (SELECT FROM "StationImport" WHERE id=NEW."importId" AND "stationHash"=NEW."stationHash" AND "businessId"=NEW."businessId") THEN
      RAISE EXCEPTION 'Revision must belong to the same station as its record and import';
    END IF;
  ELSIF TG_TABLE_NAME = 'StationInspectionEvidence' THEN
    IF NOT EXISTS (SELECT FROM "StationRevision" WHERE id=NEW."revisionId" AND "recordId"=NEW."recordId"
        AND "stationHash"=NEW."stationHash" AND "businessId"=NEW."businessId") THEN
      RAISE EXCEPTION 'Evidence does not match the station revision';
    END IF;
  ELSIF TG_TABLE_NAME = 'StationRecord' THEN
    IF NEW."currentRevisionId" IS NOT NULL AND NOT EXISTS (SELECT FROM "StationRevision" WHERE id=NEW."currentRevisionId"
        AND "recordId"=NEW.id AND "stationHash"=NEW."stationHash" AND "businessId"=NEW."businessId") THEN
      RAISE EXCEPTION 'Invalid current station revision';
    END IF;
  ELSIF TG_TABLE_NAME = 'InspectionHistoryWindow' THEN
    IF NOT EXISTS (SELECT FROM "InspectionHistoryJob" WHERE id=NEW."jobId" AND "businessId"=NEW."businessId"
        AND NEW."stationHash"=ANY("stationHashes")) THEN
      RAISE EXCEPTION 'Window is outside the authorized import';
    END IF;
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE public."Business" ADD CONSTRAINT qp_managed_connections
  CHECK (NOT "environmentIntegrations" OR id='quick-pass');

-- The application role cannot disable the original ownership trigger with its legacy backfill flag.
CREATE FUNCTION public.qp_no_bypass() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_setting('app.tenancy_backfill',true)='on' OR NEW."businessId" IS NULL THEN
    RAISE EXCEPTION 'Explicit owner required';
  END IF;
  IF TG_OP='UPDATE' AND OLD."businessId" IS DISTINCT FROM NEW."businessId" THEN
    RAISE EXCEPTION 'Business ownership is immutable';
  END IF;
  IF TG_TABLE_NAME='User' AND current_user='qp_tenant' AND decode(current_setting('qp.owner',true),'hex') IS DISTINCT FROM convert_to('1','UTF8') THEN
    IF TG_OP='INSERT' THEN
      IF NEW.role IN ('OWNER','ADMIN') THEN RAISE EXCEPTION 'Only owners grant management access'; END IF;
    ELSIF (OLD.id,OLD.role,OLD."allStations",OLD."businessWideAccess")
       IS DISTINCT FROM (NEW.id,NEW.role,NEW."allStations",NEW."businessWideAccess") THEN
      RAISE EXCEPTION 'Only owners change management access';
    END IF;
  END IF;
  RETURN NEW;
END $$;
