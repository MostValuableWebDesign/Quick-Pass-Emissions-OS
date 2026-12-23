-- Operator-managed roles are deliberately separate from the schema migration.
BEGIN;
CREATE TABLE "EnrollmentPermit" (
 digest text PRIMARY KEY, email text NOT NULL CHECK(email ~ '^[^@[:space:]]+@example[.]test$' AND email=lower(trim(email))),
 issuer text NOT NULL REFERENCES public."AccessIdentity"("userId"),
 purpose text NOT NULL CHECK(purpose IN ('REGISTER','INVITE')),
 mode text NOT NULL CHECK(mode IN ('TRIAL','DEMO')),
 expires timestamptz NOT NULL, used timestamptz
);
CREATE TABLE "EnrollmentDraft" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subject text NOT NULL REFERENCES public."AccessIdentity"("userId"),
 business text UNIQUE NOT NULL REFERENCES public."Business"(id) CHECK(business ~ '^trial-[a-f0-9-]{36}$'),
 request uuid NOT NULL,
 source text REFERENCES public."AccessMember"(id), source_revision integer,
 permit text UNIQUE REFERENCES "EnrollmentPermit"(digest),
 mode text NOT NULL CHECK(mode IN ('TRIAL','DEMO')),
 state text NOT NULL DEFAULT 'SETUP' CHECK(state IN ('SETUP','ACTIVE','EXPIRED')),
 version integer NOT NULL DEFAULT 0 CHECK(version>=0),
 scratch jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(scratch)='object'),
 staff text UNIQUE REFERENCES "Employee"(id), invite_hash text UNIQUE, invite_until timestamptz, confirmed timestamptz,
 CHECK ((invite_hash IS NULL)=(invite_until IS NULL) AND (invite_hash IS NULL OR (confirmed IS NULL AND staff IS NOT NULL))),
 plan text NOT NULL DEFAULT 'isolated-v1', activated timestamptz,
 answers jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(answers)='object'),
 created timestamptz NOT NULL DEFAULT clock_timestamp(), expires timestamptz,
 UNIQUE(subject,request),
 CHECK ((permit IS NULL)=(source IS NOT NULL) AND (source IS NULL)=(source_revision IS NULL)),
 CHECK ((state='SETUP')=(expires IS NULL))
);
CREATE TABLE "EnrollmentProof" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), claim uuid NOT NULL,
 witness text NOT NULL REFERENCES "AccessIdentity"("userId"),
 fingerprint text NOT NULL, document text UNIQUE NOT NULL CHECK(document ~ '^[a-f0-9]{64}$'),
 valid_until timestamptz NOT NULL, created timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE "EnrollmentProof" ENABLE ROW LEVEL SECURITY;
CREATE INDEX "claim_evidence" ON "EnrollmentProof"(claim);
CREATE TABLE "EnrollmentClaim" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 draft uuid NOT NULL REFERENCES "EnrollmentDraft",
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 slot integer NOT NULL DEFAULT 0 CHECK(slot BETWEEN 0 AND 99), label text NOT NULL, state text NOT NULL DEFAULT 'PENDING'
   CHECK(state IN ('PENDING','VERIFIED','REJECTED','SUPERSEDED','BOUND')),
 reviewer text REFERENCES public."AccessIdentity"("userId"), evidence uuid UNIQUE REFERENCES "EnrollmentProof"(id) DEFERRABLE INITIALLY DEFERRED,
 expires timestamptz NOT NULL,
 CHECK (state NOT IN ('VERIFIED','BOUND') OR (reviewer IS NOT NULL AND evidence IS NOT NULL))
);
CREATE UNIQUE INDEX one_claim ON "EnrollmentClaim"(draft,slot) WHERE state IN ('PENDING','VERIFIED','BOUND');
CREATE UNIQUE INDEX one_binding ON "EnrollmentClaim"(fingerprint) WHERE state IN ('VERIFIED','BOUND');
ALTER TABLE "EnrollmentProof" ADD FOREIGN KEY (claim) REFERENCES "EnrollmentClaim"(id);
CREATE TABLE "EnrollmentEvent" (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 draft uuid REFERENCES "EnrollmentDraft", actor text REFERENCES public."AccessIdentity"("userId"),
 action text NOT NULL, recorded timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE "EnrollmentDraft" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EnrollmentPermit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EnrollmentClaim" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EnrollmentEvent" ENABLE ROW LEVEL SECURITY;

CREATE INDEX pending_review ON "EnrollmentClaim"(expires,id) WHERE state='PENDING';
CREATE INDEX trial_expiration ON "EnrollmentDraft"(expires) WHERE state='ACTIVE';
CREATE INDEX open_permits ON "EnrollmentPermit"(email) WHERE used IS NULL;

-- No ownership inference. Index the legacy identifiers in place, including
-- inactive stations, unresolved source records and provider-only aliases.
DO $$
DECLARE t record;
BEGIN
 FOR t IN SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
   WHERE c.relnamespace='public'::regnamespace AND c.relkind='r'
     AND a.attname='stationHash' AND NOT a.attisdropped AND NOT EXISTS(
       SELECT FROM pg_index i WHERE i.indrelid=c.oid AND i.indkey[0]=a.attnum
        AND i.indisvalid AND i.indpred IS NULL)
 LOOP
   EXECUTE format('CREATE INDEX %I ON public.%I ("stationHash")','setup_hash_'||t.relname,t.relname);
 END LOOP;
END $$;
CREATE INDEX setup_jobs ON "InspectionHistoryJob" USING gin ("stationHashes");
CREATE INDEX setup_promos ON "MarketingPromo" USING gin ("stationHashes");
CREATE INDEX setup_campaigns ON "MarketingCampaign" USING gin ("stationHashes");
CREATE FUNCTION public.qp_station_key(text) RETURNS text
 LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to(upper(trim($1)), 'UTF8')), 'hex')
$$;
CREATE INDEX setup_authority ON "GcafStationAuthority"(public.qp_station_key("stationNumber"));
CREATE INDEX setup_provider ON "StationGcafConnection"(public.qp_station_key("verifiedStationNumber"));

-- Legacy businesses have no draft. A new one must have an unexpired,
-- committed receipt. Never depend on the asynchronous retirement sweep.
CREATE FUNCTION public.qp_workspace_open(b text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT NOT EXISTS(SELECT FROM public."EnrollmentDraft" d WHERE d.business=b
   AND (state<>'ACTIVE' OR expires<=clock_timestamp()))
$$;
CREATE FUNCTION public.qp_setup_ready(b text, area text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT public.qp_workspace_open(b) AND NOT EXISTS(
  SELECT FROM public."EnrollmentDraft" d WHERE d.business=b AND CASE area
    WHEN 'staff' THEN d.answers->>'team' IS NULL
    WHEN 'payroll' THEN d.answers->>'team' IS NULL OR d.answers->>'pay' IS NULL
    WHEN 'billing' THEN d.answers->>'billing' IS NULL
    WHEN 'certificates' THEN d.answers->>'stock' IS NULL
    ELSE false END)
$$;
REVOKE ALL ON FUNCTION qp_workspace_open(text),qp_setup_ready(text,text) FROM PUBLIC;

-- A legacy membership projection or another writer must not activate an
-- applicant, attach a different owner or transfer a verified station.
CREATE FUNCTION qp_setup_binding() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE d public."EnrollmentDraft"%ROWTYPE;
BEGIN
 SELECT * INTO d FROM public."EnrollmentDraft" WHERE business=NEW."businessId";
 IF TG_TABLE_NAME='AccessMember' THEN
   IF d.id IS NOT NULL AND NOT public.qp_workspace_open(d.business) THEN
     RAISE EXCEPTION 'Workspace unavailable';
   END IF;
 ELSE
   IF TG_OP='UPDATE' AND (OLD."businessId" IS DISTINCT FROM NEW."businessId" OR OLD."stationHash" IS DISTINCT FROM NEW."stationHash")
      AND EXISTS(SELECT FROM public."EnrollmentClaim" WHERE fingerprint=OLD."stationHash" AND state='BOUND') THEN
     RAISE EXCEPTION 'Bound station is immutable';
   END IF;
   IF TG_OP='INSERT' OR NEW."stationHash" IS DISTINCT FROM OLD."stationHash" THEN
     PERFORM pg_advisory_xact_lock(hashtext(NEW."stationHash"));
     IF (d.id IS NOT NULL AND (NOT public.qp_workspace_open(d.business) OR NOT EXISTS(
       SELECT FROM public."EnrollmentClaim" WHERE draft=d.id AND fingerprint=NEW."stationHash" AND state='BOUND')))
       OR EXISTS(SELECT FROM public."EnrollmentClaim" WHERE fingerprint=NEW."stationHash"
        AND state IN ('VERIFIED','BOUND') AND draft IS DISTINCT FROM d.id AND (state='BOUND' OR expires>clock_timestamp()))
     THEN RAISE EXCEPTION 'Station unavailable'; END IF;
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER qp_member_activation BEFORE INSERT ON "AccessMember" FOR EACH ROW EXECUTE FUNCTION qp_setup_binding();
CREATE TRIGGER qp_station_activation BEFORE INSERT OR UPDATE OF "businessId","stationHash" ON "Station" FOR EACH ROW EXECUTE FUNCTION qp_setup_binding();
COMMIT;
