-- Isolated Phase 8A synthetic operator fixture only. Never part of db:migrate.
BEGIN;
DO $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM public."DataStore" d, pg_roles r
  WHERE d.id='business' AND d."instanceId"::text=current_setting('qp.trial_pin',true)
    AND current_database() ~ '^drill_[0-9a-f]{32}_test$'
    AND inet_server_addr()='127.0.0.1'::inet AND inet_client_addr()='127.0.0.1'::inet
    AND to_regprocedure('public.qp_subscription_request()') IS NOT NULL
    AND r.rolname='qp_platform' AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolinherit
      OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid)
    AND NOT EXISTS (SELECT FROM pg_database WHERE datdba=r.oid)
    AND NOT EXISTS (SELECT FROM pg_class WHERE relowner=r.oid OR
      (relnamespace='public'::regnamespace AND relkind='r' AND
       has_table_privilege(r.oid,oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')))
 ) THEN RAISE EXCEPTION 'Isolated platform fixture required'; END IF;
END $$;

CREATE SCHEMA platform_trial;
REVOKE ALL ON SCHEMA platform_trial FROM PUBLIC;
GRANT USAGE ON SCHEMA platform_trial TO qp_platform;
CREATE TABLE platform_trial.operator (
 subject text PRIMARY KEY REFERENCES public."AccessIdentity"("userId"),
 duty text NOT NULL CHECK(duty IN ('Director','Trust','Revenue','Operations','Support','Audit')),
 active boolean NOT NULL DEFAULT true
);
CREATE TABLE platform_trial.event (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 at timestamptz NOT NULL DEFAULT clock_timestamp(),
 actor text NOT NULL REFERENCES public."AccessIdentity"("userId"),
 action text NOT NULL, target text NOT NULL, reason text NOT NULL
);
CREATE TABLE platform_trial.release (
 version integer PRIMARY KEY CHECK(version>0), effective timestamptz UNIQUE NOT NULL,
 terms jsonb NOT NULL, days integer NOT NULL CHECK(days BETWEEN 1 AND 90),
 promo integer NOT NULL CHECK(promo BETWEEN 0 AND 90)
);
CREATE TABLE platform_trial.control (
 business text PRIMARY KEY REFERENCES public."SubscriptionAccount"(business),
 revision integer NOT NULL DEFAULT 0, suspended boolean NOT NULL DEFAULT false,
 pause_performance_until timestamptz
);
CREATE TABLE platform_trial.ticket (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business text NOT NULL REFERENCES public."SubscriptionAccount"(business),
 member text NOT NULL, revision integer NOT NULL, site text NOT NULL,
 agent text NOT NULL REFERENCES platform_trial.operator,
 expires timestamptz NOT NULL, closed timestamptz,
 FOREIGN KEY(member,business) REFERENCES public."AccessMember"(id,"businessId"),
 FOREIGN KEY(site,business) REFERENCES public."Station"(id,"businessId")
);
CREATE UNIQUE INDEX one_open_ticket ON platform_trial.ticket(business,agent) WHERE closed IS NULL;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['event','release'] LOOP
  EXECUTE format('CREATE TRIGGER frozen BEFORE UPDATE OR DELETE ON platform_trial.%I FOR EACH ROW EXECUTE FUNCTION public.subscription_immutable()',t);
 END LOOP;
END $$;

-- Retain the original enrollment and subscription predicates in this drill only.
-- Existing function OIDs stay attached to callers. Holds only narrow access.
CREATE OR REPLACE FUNCTION public.qp_workspace_open(b text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT NOT EXISTS(SELECT FROM public."EnrollmentDraft" d WHERE d.business=b
   AND (state<>'ACTIVE' OR expires<=clock_timestamp()))
 AND NOT EXISTS(SELECT FROM platform_trial.control WHERE business=b AND suspended)
$$;
CREATE OR REPLACE FUNCTION public.qp_subscription_access(b text,s text,area text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT public.qp_workspace_open(b) AND public.qp_subscription_seat(b,s,area<>'provider')
 AND NOT EXISTS(SELECT FROM platform_trial.control WHERE business=b AND area='performance'
   AND pause_performance_until>clock_timestamp())
 AND NOT EXISTS(SELECT FROM public."SubscriptionAccount" a WHERE a.business=b
 AND CASE area
 WHEN 'performance' THEN NOT coalesce((a.catalog->'plans'->(a.projection->'current'->>'tier')->>'advanced')::boolean,false)
 WHEN 'rollup' THEN NOT coalesce((a.catalog->'plans'->(a.projection->'current'->>'tier')->>'consolidated')::boolean,false)
 WHEN 'seat' THEN false WHEN 'provider' THEN false
 ELSE NOT (a.catalog->'plans'->(a.projection->'current'->>'tier')->'features' ? area) END)
$$;
CREATE POLICY platform_work ON public."GcafWork" AS RESTRICTIVE TO qp_dispatch,qp_gcaf
 USING(public.qp_workspace_open("businessId"));
CREATE POLICY platform_schedule ON public."GcafSchedule" AS RESTRICTIVE TO qp_dispatch,qp_gcaf
 USING(public.qp_workspace_open("businessId"));
GRANT EXECUTE ON FUNCTION public.qp_workspace_open(text) TO qp_dispatch,qp_gcaf;

-- Phase 6 adjudication is a separate transaction. Lock and recheck authority
-- inside that transaction, including if it changed since the queue was read.
CREATE FUNCTION platform_trial.review() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.state='PENDING' AND NEW.state IN ('VERIFIED','REJECTED') THEN
   PERFORM FROM platform_trial.operator o WHERE o.subject=NEW.reviewer AND o.active
    AND o.duty IN ('Director','Trust') AND NOT EXISTS
     (SELECT FROM public."AccessMember" m WHERE m.subject=o.subject)
    FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Reviewer unavailable'; END IF;
   INSERT INTO platform_trial.event(actor,action,target,reason)
    VALUES(NEW.reviewer,'STATION_'||NEW.state,NEW.id,'INDEPENDENT_EVIDENCE');
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER station_decision BEFORE UPDATE OF state ON public."EnrollmentClaim"
 FOR EACH ROW EXECUTE FUNCTION platform_trial.review();

-- Definer views expose scalar facts only. No unfiltered provider payload,
-- owner email, credential, source evidence, invoice ID or site identifier.
CREATE VIEW platform_trial.contracts WITH (security_barrier=true) AS
 SELECT a.business,d.activated,
  (SELECT count(*)::int FROM public."EnrollmentClaim" c WHERE c.draft=d.id AND c.state='BOUND') AS locations,
  a.projection->>'status' AS status, a.projection->'current'->>'tier' AS tier,
  a.projection->'current'->>'interval' AS cadence,
  jsonb_array_length(a.projection->'current'->'sites') AS seats,
  a.catalog AS book, coalesce((a.projection->>'free')::boolean,false) AS free,
  (CASE WHEN a.stamp=0 THEN floor(extract(epoch FROM statement_timestamp())*1000)::bigint ELSE a.stamp END)
   >=(a.projection->>'start')::bigint AND
  (CASE WHEN a.stamp=0 THEN floor(extract(epoch FROM statement_timestamp())*1000)::bigint ELSE a.stamp END)
   <(a.projection->>'end')::bigint AS current,
  EXISTS(SELECT FROM public."SubscriptionCharge" c WHERE c.customer=a.customer AND c.currency='usd') AS converted,
  EXISTS(SELECT FROM public."SubscriptionRemote" r WHERE r.customer=a.customer AND r.snapshot=a.projection) AS matched
 FROM public."SubscriptionAccount" a JOIN public."EnrollmentDraft" d ON (a.draft,a.business)=(d.id,d.business)
 WHERE d.mode='TRIAL' AND d.activated IS NOT NULL AND d.state IN ('ACTIVE','EXPIRED');
CREATE VIEW platform_trial.directory WITH (security_barrier=true) AS
 SELECT b.id,b.name,d.state,d.expires,coalesce(h.suspended,false) AS held,
 coalesce(h.revision,0) AS revision,h.pause_performance_until AS limited,
 ARRAY(SELECT u.name FROM public."AccessMember" m JOIN public."User" u ON m.subject=u.id
   WHERE m."businessId"=b.id AND m.state='ACTIVE' AND u.active AND m.role='OWNER' ORDER BY u.name) AS owners
 FROM public."EnrollmentDraft" d JOIN public."Business" b ON b.id=d.business
 LEFT JOIN platform_trial.control h ON h.business=b.id WHERE d.mode='TRIAL' AND d.activated IS NOT NULL;
CREATE VIEW platform_trial.claims WITH (security_barrier=true) AS
 SELECT c.id,d.answers->'profile'->>'name' AS name,c.label,c.state,d.state AS stage,c.expires,
 EXISTS(SELECT FROM public."EnrollmentProof" p WHERE p.claim=c.id AND p.valid_until>statement_timestamp()) AS attested
 FROM public."EnrollmentClaim" c JOIN public."EnrollmentDraft" d ON d.id=c.draft
 WHERE d.mode='TRIAL' AND c.state IN ('PENDING','VERIFIED','REJECTED');
CREATE VIEW platform_trial.signals AS SELECT
 (SELECT count(*)::int FROM public."SubscriptionInbox" WHERE handled IS NULL) AS backlog,
 (SELECT count(*)::int FROM public."GcafConnection") AS connections,
 (SELECT count(*)::int FROM public."GcafConnection" WHERE status<>'ACTIVE') AS uncertain,
 (SELECT count(*)::int FROM public."GcafWork" WHERE state IN ('RETRY','STOPPED','PARTIAL','REVIEW')) AS issues,
 (SELECT count(*)::int FROM public."GcafWork" WHERE state='RUNNING') AS running,
 (SELECT count(*)::int FROM public."GcafWork" WHERE state='READY') AS waiting,
 (SELECT coalesce(sum(cursor),0)::int FROM public."GcafWork") AS steps,
 (SELECT coalesce(sum(steps),0)::int FROM public."GcafWork") AS total,
 (SELECT count(*)::int FROM public."WorkspaceJobRun" WHERE status IN ('FAILED','MISSED')
   AND "startedAt">=(statement_timestamp() AT TIME ZONE 'UTC')-interval '24 hours') AS failures,
 (SELECT count(*)::int FROM public."AutomationJob" WHERE status='FAILED') AS blocked,
 (SELECT count(*)::int FROM public."GcafSchedule" WHERE status IN ('SUSPENDED','DEFERRED')) AS delayed,
 (SELECT count(*)::int FROM public."EnrollmentDraft" WHERE mode='TRIAL' AND state='SETUP') AS setup,
 (SELECT count(*)::int FROM platform_trial.claims WHERE state='PENDING' AND expires>statement_timestamp()) AS pending,
 (SELECT count(*)::int FROM platform_trial.contracts WHERE NOT matched OR
    (status='paid' AND (NOT converted OR NOT current OR free))) AS drift;
GRANT SELECT ON platform_trial.contracts, platform_trial.directory, platform_trial.claims, platform_trial.signals,
 platform_trial.release, platform_trial.event TO qp_platform;
COMMIT;
