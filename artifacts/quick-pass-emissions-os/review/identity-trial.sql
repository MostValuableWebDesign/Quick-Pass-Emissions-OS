-- DESIGN DRILL ONLY. No startup path or Prisma migration.
-- The harness owns a fresh database, pins storage and installs #20 and #22 first.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL search_path = pg_catalog, pg_temp;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM public."DataStore" d WHERE d.id='business'
    AND d."instanceId"::text=current_setting('qp.trial_pin',true)
    AND inet_server_addr()='127.0.0.1'::inet
    AND current_database() ~ '^drill_[a-f0-9]{32}_test$'
    AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='StationRecord' AND policyname='qp_scope')
    AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='GcafWork' AND policyname='gcaf_owner')
  ) THEN RAISE EXCEPTION 'Pinned rehearsal required'; END IF;
END $$;

CREATE SCHEMA identity_trial;
REVOKE ALL ON SCHEMA identity_trial FROM PUBLIC, qp_app, qp_gcaf, qp_tenant;

-- User remains a login subject with its legacy home and employee untouched.
CREATE TABLE identity_trial.member (
  business text REFERENCES public."Business"(id),
  subject text REFERENCES public."User"(id),
  kind text NOT NULL CHECK (kind IN ('OWNER','MANAGER','STATION')),
  state text NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE','SUSPENDED','REMOVED')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  rights text[] NOT NULL DEFAULT '{}' CHECK (rights <@ ARRAY['payroll','finance','billing']),
  legacy_wide boolean,
  legacy_all boolean,
  PRIMARY KEY (business,subject),
  CHECK (kind='MANAGER' OR cardinality(rights)=0),
  CHECK ((legacy_all IS NULL)=(legacy_wide IS NULL))
);
CREATE INDEX member_subject ON identity_trial.member(subject,business);
CREATE TABLE identity_trial.assignment (
  business text, subject text, station text,
  PRIMARY KEY (business,subject,station),
  FOREIGN KEY (business,subject) REFERENCES identity_trial.member,
  FOREIGN KEY (station,business) REFERENCES public."Station"(id,"businessId")
);
CREATE FUNCTION identity_trial.revise() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.subject,NEW.business) IS DISTINCT FROM (OLD.subject,OLD.business)
    OR OLD.state='REMOVED' THEN RAISE EXCEPTION 'Immutable identity or terminal membership'; END IF;
  NEW.version := OLD.version + 1;
  RETURN NEW;
END $$;
CREATE TRIGGER revise BEFORE UPDATE ON identity_trial.member
  FOR EACH ROW EXECUTE FUNCTION identity_trial.revise();
CREATE FUNCTION identity_trial.assignment_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Replace assignments explicitly'; END IF;
  UPDATE identity_trial.member SET version=version+1
    WHERE business=coalesce(NEW.business,OLD.business) AND subject=coalesce(NEW.subject,OLD.subject);
  RETURN NULL;
END $$;
CREATE TRIGGER assignment_change AFTER INSERT OR UPDATE OR DELETE ON identity_trial.assignment
  FOR EACH ROW EXECUTE FUNCTION identity_trial.assignment_change();

-- Only provider-confirmed emails enter this register. No historical flag backfill.
CREATE TABLE identity_trial.verified (
  subject text PRIMARY KEY REFERENCES public."User"(id),
  email text NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE identity_trial.choice (
  login text PRIMARY KEY REFERENCES public."Session"(id) ON DELETE CASCADE,
  subject text NOT NULL, business text NOT NULL, station text NOT NULL,
  version integer NOT NULL, nonce uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
  FOREIGN KEY (business,subject) REFERENCES identity_trial.member,
  FOREIGN KEY (station,business) REFERENCES public."Station"(id,"businessId")
);
-- Test verifier writes successful assertions. Never accept an assurance flag from a browser.
CREATE TABLE identity_trial.assurance (
  nonce uuid PRIMARY KEY REFERENCES identity_trial.choice(nonce) ON UPDATE RESTRICT ON DELETE CASCADE,
  purpose text NOT NULL, expires timestamptz NOT NULL
);
CREATE TABLE identity_trial.invitation (
  digest text PRIMARY KEY CHECK (length(digest)=64),
  business text NOT NULL, issuer text NOT NULL, version integer NOT NULL,
  recipient text NOT NULL REFERENCES public."User"(id), email text NOT NULL,
  station text NOT NULL, expires timestamptz NOT NULL, used timestamptz,
  FOREIGN KEY (business,issuer) REFERENCES identity_trial.member,
  FOREIGN KEY (station,business) REFERENCES public."Station"(id,"businessId"),
  CHECK (recipient<>issuer)
);
CREATE TABLE identity_trial.delegation (
  business text NOT NULL, subject text NOT NULL, station text NOT NULL,
  version integer NOT NULL, job text PRIMARY KEY,
  FOREIGN KEY (business,subject) REFERENCES identity_trial.member,
  FOREIGN KEY (business,station,job) REFERENCES public."GcafWork"("businessId","stationId",id)
);
-- Separate attribution avoids reparenting User or bypassing the legacy same-business audit FK guard.
CREATE TABLE identity_trial.event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  business text NOT NULL, subject text NOT NULL, station text NOT NULL, version integer NOT NULL,
  action text NOT NULL, resource text, occurred timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (business,subject) REFERENCES identity_trial.member,
  FOREIGN KEY (station,business) REFERENCES public."Station"(id,"businessId")
);
-- Additional proof for the two read projections. A custom SET alone cannot create a receipt.
CREATE TABLE identity_trial.receipt (
  xid xid8 PRIMARY KEY DEFAULT pg_current_xact_id(),
  business text NOT NULL, station text NOT NULL, subject text NOT NULL,
  version integer NOT NULL, purpose text NOT NULL CHECK (purpose IN ('emissions','integrations')),
  FOREIGN KEY (business,subject) REFERENCES identity_trial.member,
  FOREIGN KEY (station,business) REFERENCES public."Station"(id,"businessId")
);
DO $$
DECLARE r regclass;
BEGIN
  FOR r IN SELECT oid::regclass FROM pg_class WHERE relnamespace='identity_trial'::regnamespace AND relkind='r' LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',r);
    EXECUTE format('REVOKE ALL ON %s FROM PUBLIC, qp_app, qp_gcaf, qp_tenant',r);
  END LOOP;
END $$;
CREATE FUNCTION identity_trial.permitted(b text, h text, op text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM identity_trial.receipt r
    JOIN identity_trial.member m USING(business,subject,version)
    JOIN public."Station" s ON s.id=r.station AND s."businessId"=b AND s.active
    WHERE r.xid=pg_current_xact_id_if_assigned() AND r.business=b
      AND s."stationHash"=h AND r.purpose=op AND m.state='ACTIVE'
      AND (op='emissions' OR m.kind='OWNER')
      AND encode(convert_to(r.subject,'UTF8'),'hex')=current_setting('qp.actor',true)
  )
$$;
REVOKE ALL ON FUNCTION identity_trial.permitted(text,text,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA identity_trial TO qp_tenant;
GRANT EXECUTE ON FUNCTION identity_trial.permitted(text,text,text) TO qp_tenant;

-- Trial-only restrictive overlays. Never activate before every caller carries a receipt.
CREATE POLICY identity_read ON public."StationRecord" AS RESTRICTIVE FOR SELECT TO qp_tenant
  USING (identity_trial.permitted("businessId","stationHash",'emissions'));
CREATE POLICY identity_grant ON public."GcafStationGrant" AS RESTRICTIVE FOR SELECT TO qp_tenant
  USING (identity_trial.permitted("businessId",
    (SELECT s."stationHash" FROM public."Station" s WHERE s.id="stationId" AND s."businessId"="GcafStationGrant"."businessId"),
    'integrations'));
COMMIT;
