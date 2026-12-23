-- Phase 7A synthetic operator fixture only. Never part of db:migrate.
BEGIN;
DO $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM public."DataStore" d, pg_roles r
  WHERE d.id='business' AND d."instanceId"::text=current_setting('qp.trial_pin',true)
    AND current_database() ~ '^drill_[0-9a-f]{32}_test$'
    AND inet_server_addr()='127.0.0.1'::inet AND inet_client_addr()='127.0.0.1'::inet
    AND to_regprocedure('public.qp_approved_claim(uuid,uuid)') IS NOT NULL
    AND r.rolname='qp_subscription' AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolinherit
      OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid)
    AND NOT EXISTS (SELECT FROM pg_database WHERE datdba=r.oid)
    AND NOT EXISTS (SELECT FROM pg_class WHERE relowner=r.oid OR
      (relnamespace='public'::regnamespace AND relkind='r' AND
       has_table_privilege(r.oid,oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')))
 ) THEN RAISE EXCEPTION 'Isolated subscription fixture required'; END IF;
END $$;
CREATE SCHEMA billing_trial;
REVOKE ALL ON SCHEMA billing_trial FROM PUBLIC;
SET LOCAL search_path=billing_trial,public;

-- Positive authorization for the existing synthetic operator only. No payer.
CREATE TABLE legacy (
 business text PRIMARY KEY REFERENCES public."Business"(id) CHECK(business='quick-pass'),
 entitlement text NOT NULL CHECK(entitlement='INTERNAL')
);
INSERT INTO legacy VALUES ('quick-pass','INTERNAL');

-- Dates fast-forward per customer. No changes to system time or inspection dates.
CREATE TABLE account (
 business text PRIMARY KEY REFERENCES public."Business"(id) CHECK(business LIKE 'trial-%'),
 draft uuid UNIQUE NOT NULL REFERENCES public."EnrollmentDraft"(id),
 customer text UNIQUE NOT NULL CHECK(customer LIKE 'cus_fixture_%'),
 original_trial bigint NOT NULL, stamp bigint NOT NULL, deadline bigint NOT NULL,
 promo int NOT NULL CHECK(promo BETWEEN 0 AND 90), catalog jsonb NOT NULL,
 projection jsonb NOT NULL, sub text UNIQUE, UNIQUE(business,customer)
);
CREATE TABLE intent (
 id uuid PRIMARY KEY, business text NOT NULL REFERENCES account,
 actor text NOT NULL, revision integer NOT NULL,
 FOREIGN KEY(actor,business) REFERENCES public."AccessMember"(id,"businessId"),
 session_hash text NOT NULL, nonce text NOT NULL, request uuid NOT NULL, base int NOT NULL,
 action jsonb NOT NULL, quote jsonb NOT NULL, expires bigint NOT NULL,
 status text NOT NULL CHECK(status IN ('OPEN','COMPLETE','EXPIRED','DECLINED')),
 UNIQUE(business,request), UNIQUE(business,id)
);
CREATE UNIQUE INDEX one_open ON intent(business) WHERE status='OPEN';
CREATE TABLE portal (
 digest text PRIMARY KEY, business text NOT NULL REFERENCES account,
 actor text NOT NULL, revision int NOT NULL, session_hash text NOT NULL,
 FOREIGN KEY(actor,business) REFERENCES public."AccessMember"(id,"businessId"),
 valid_until timestamptz NOT NULL, used timestamptz
);

-- Fake processor. Only provider fixtures write these tables. One current
-- subscription and one settlement per invoice, independently of event IDs.
CREATE TABLE remote (
 customer text PRIMARY KEY REFERENCES account(customer),
 sub text UNIQUE, snapshot jsonb NOT NULL
);
CREATE TABLE result (
 customer text REFERENCES remote, operation text NOT NULL,
 amount int NOT NULL CHECK(amount>=0), snapshot jsonb NOT NULL, PRIMARY KEY(customer,operation)
);
CREATE UNIQUE INDEX one_provider_revision ON result(customer,((snapshot->>'revision')::int));
CREATE TABLE charge (
 invoice text PRIMARY KEY, customer text NOT NULL, operation text NOT NULL,
 amount int NOT NULL CHECK(amount>0), currency text NOT NULL CHECK(currency='usd'),
 UNIQUE(customer,operation), FOREIGN KEY(customer,operation) REFERENCES result
);

CREATE TABLE inbox (
 event text PRIMARY KEY, digest text NOT NULL, customer text NOT NULL,
 received timestamptz NOT NULL DEFAULT clock_timestamp(), handled timestamptz
);
CREATE TABLE history (
 business text REFERENCES account, revision integer NOT NULL,
 recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
 state jsonb NOT NULL, PRIMARY KEY(business,revision)
);
-- This fixture records precisely which stations the real Phase 6 expiry
-- sweep pauses. Never revive a manually disabled station from quantity alone.
CREATE TABLE pause (
 business text REFERENCES account, site text NOT NULL, PRIMARY KEY (business,site),
 FOREIGN KEY(site,business) REFERENCES public."Station"(id,"businessId")
);
-- Record actual transitions at commit only when the Phase 6 service also
-- wrote its EXPIRED audit event in the same transaction. A clock advance
-- alone must never mark a station as safe to reactivate.
CREATE FUNCTION capture_sweep() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO billing_trial.pause(business,site)
 SELECT a.business,NEW.id FROM billing_trial.account a
 WHERE a.business=NEW."businessId" AND EXISTS (
    SELECT FROM public."EnrollmentEvent" e WHERE e.draft=a.draft
      AND e.action='EXPIRED' AND e.xmin=pg_current_xact_id()::xid
 ) ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER billing_capture_sweep AFTER UPDATE ON public."Station"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.active AND NOT NEW.active)
 EXECUTE FUNCTION billing_trial.capture_sweep();
CREATE FUNCTION immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Append only'; END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['legacy','account','intent','remote','charge','result','inbox','portal','history','pause'] LOOP
   EXECUTE format('ALTER TABLE billing_trial.%I ENABLE ROW LEVEL SECURITY',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['legacy','result','charge','history'] LOOP
   EXECUTE format('CREATE TRIGGER frozen BEFORE UPDATE OR DELETE ON billing_trial.%I FOR EACH ROW EXECUTE FUNCTION billing_trial.immutable()',t);
 END LOOP;
END $$;
GRANT USAGE ON SCHEMA billing_trial TO qp_subscription;
GRANT SELECT(business,projection,deadline,stamp) ON account TO qp_subscription;
CREATE POLICY my_business ON account FOR SELECT TO qp_subscription USING(business=current_setting('qp.payer',true));

-- Keep pre-existing station assignments intact while denying unpurchased
-- locations. Add restrictive policies only in the disposable database.
CREATE FUNCTION public.qp_trial_seat(b text,s text,manual boolean) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM billing_trial.legacy WHERE business=b)
 OR NOT EXISTS(SELECT FROM public."EnrollmentDraft" d WHERE d.business=b AND d.mode='TRIAL')
 OR EXISTS(SELECT FROM billing_trial.account a WHERE a.business=b AND a.stamp<a.deadline
    AND a.projection->'current'->'sites' ? s
    AND (manual OR a.projection->>'status' IN ('paid','ending') AND NOT coalesce((a.projection->>'free')::boolean,false)
    AND (a.catalog->'plans'->(a.projection->'current'->>'tier')->>'advanced')::boolean))
$$;
REVOKE ALL ON FUNCTION public.qp_trial_seat(text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.qp_trial_seat(text,text,boolean) TO qp_identity,qp_gcaf,qp_dispatch;
CREATE POLICY subscription_station ON public."Station" AS RESTRICTIVE FOR SELECT TO qp_identity
 USING(public.qp_trial_seat("businessId",id,true));
CREATE POLICY subscription_work ON public."GcafWork" AS RESTRICTIVE TO qp_dispatch,qp_gcaf
 USING(public.qp_trial_seat("businessId","stationId",kind='MANUAL'));
CREATE POLICY subscription_schedule ON public."GcafSchedule" AS RESTRICTIVE TO qp_dispatch,qp_gcaf
 USING(public.qp_trial_seat("businessId","stationId",false));
-- Further narrow Phase 4 report reads and Phase 3 provider requests. The
-- original policy still authenticates the transaction and selected station.
CREATE FUNCTION public.qp_trial_request() RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM public."Station" s WHERE s.active
   AND encode(convert_to(s."businessId",'UTF8'),'hex')=current_setting('qp.business',true)
   AND encode(convert_to(s."stationHash",'UTF8'),'hex')=current_setting('qp.station',true)
   AND public.qp_trial_seat(s."businessId",s.id,true))
$$;
REVOKE ALL ON FUNCTION public.qp_trial_request() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.qp_trial_request() TO qp_tenant,qp_gcaf;
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT tablename,policyname FROM pg_policies WHERE schemaname='public'
   AND policyname IN ('qp_identity','qp_identity_broker') LOOP
   EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE TO %I USING (public.qp_trial_request())',
     'subscription_' || r.policyname,r.tablename, CASE r.policyname WHEN 'qp_identity' THEN 'qp_tenant' ELSE 'qp_gcaf' END);
 END LOOP;
END $$;
COMMIT;
