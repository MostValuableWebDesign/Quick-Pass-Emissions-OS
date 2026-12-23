BEGIN;
-- Empty, additive registers. Existing settings and financial rows stay authoritative
-- until a separately authorized revision takes effect in the isolated workspace.
CREATE TABLE "ConfigurationRevision" (
 id text PRIMARY KEY, "businessId" text NOT NULL REFERENCES "Business"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "stationId" text, "memberId" text NOT NULL, "memberRevision" int NOT NULL, "requestId" text NOT NULL,
 section text NOT NULL CHECK (section IN ('profile','pricing','hours','billing','dealer','pay','assignment','stock','digest','features')),
 target text NOT NULL DEFAULT '', revision int NOT NULL CHECK(revision>0),
 "effectiveDate" text NOT NULL CHECK ("effectiveDate" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND "effectiveDate"::date IS NOT NULL),
 "priorId" text, reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 settings jsonb NOT NULL CHECK(jsonb_typeof(settings)='object'),
 "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(id,"businessId"), UNIQUE("businessId","requestId"),
 UNIQUE NULLS NOT DISTINCT ("businessId","stationId",section,target,revision),
 FOREIGN KEY ("stationId","businessId") REFERENCES "Station"(id,"businessId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 FOREIGN KEY ("memberId","businessId") REFERENCES "AccessMember"(id,"businessId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 FOREIGN KEY ("priorId","businessId") REFERENCES "ConfigurationRevision"(id,"businessId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 CHECK ("stationId" IS NULL OR section IN ('pricing','hours','stock','assignment','digest')),
 CHECK ((section='assignment' AND "stationId" IS NOT NULL) OR section<>'assignment'),
 CHECK (section='pay' OR (section IN ('dealer','assignment')) = (target<>'')),
 CHECK ((revision=1)=("priorId" IS NULL))
);
CREATE INDEX "ConfigurationRevision_businessId_effectiveDate_idx" ON "ConfigurationRevision"("businessId","effectiveDate");

-- Operator evidence is append-only. Only the most recent decision for a binding counts.
CREATE TABLE "ConfigurationGrant" (
 id text PRIMARY KEY, "businessId" text NOT NULL REFERENCES "Business"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 kind text NOT NULL CHECK (kind IN ('feature','sender','recipient')), binding text NOT NULL,
 enabled boolean NOT NULL, evidence text NOT NULL CHECK(length(trim(evidence))>0),
 revision int NOT NULL CHECK(revision>0), "expiresAt" timestamp(3),
 "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("businessId",kind,binding,revision)
);

-- One simulated digest per business, location and Eastern business date, across schedule edits.
CREATE TABLE "ConfigurationRun" (
 id text PRIMARY KEY, "businessId" text NOT NULL REFERENCES "Business"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 "stationId" text NOT NULL, "revisionId" text NOT NULL, day text NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('BLOCKED','SIMULATED')),
 "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("businessId","stationId",day),
 FOREIGN KEY ("stationId","businessId") REFERENCES "Station"(id,"businessId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 FOREIGN KEY ("revisionId","businessId") REFERENCES "ConfigurationRevision"(id,"businessId") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE FUNCTION qp_configuration_history() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP <> 'INSERT' OR NEW."businessId" IS NULL THEN RAISE EXCEPTION 'Explicit, append-only business history required'; END IF;
 IF TG_TABLE_NAME='ConfigurationRevision' THEN
   IF NEW.revision>1 AND NOT EXISTS(SELECT FROM public."ConfigurationRevision" r
     WHERE r.id=NEW."priorId" AND r."businessId"=NEW."businessId" AND r."stationId" IS NOT DISTINCT FROM NEW."stationId"
     AND r.section=NEW.section AND r.target=NEW.target AND r.revision=NEW.revision-1
     AND (r."effectiveDate"<NEW."effectiveDate" OR (r."effectiveDate"=NEW."effectiveDate"
          AND NEW."effectiveDate"::date>(clock_timestamp() AT TIME ZONE 'America/New_York')::date AND NEW.section<>'pay')))
   THEN RAISE EXCEPTION 'Revision conflict'; END IF;
   IF NEW.section IN ('assignment','pay') AND NEW.target<>'' AND NOT EXISTS(SELECT FROM public."Employee" e WHERE e.id=NEW.target AND e."businessId"=NEW."businessId")
     OR NEW.section='dealer' AND NOT EXISTS(SELECT FROM public."Dealership" d WHERE d.id=NEW.target AND d."businessId"=NEW."businessId")
   THEN RAISE EXCEPTION 'Invalid setting target'; END IF;
 END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['ConfigurationRevision','ConfigurationGrant','ConfigurationRun'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON %I FROM PUBLIC',t);
 EXECUTE format('CREATE TRIGGER a_config_history BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION qp_configuration_history()',t);
 EXECUTE format('CREATE TRIGGER business_scope_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION enforce_business_scope()',t);
 END LOOP;
END $$;
COMMIT;
