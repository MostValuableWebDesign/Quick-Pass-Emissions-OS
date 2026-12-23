-- Test harness only. Never install through Prisma, a deployment or a running app.
BEGIN;
DO $$
BEGIN
 IF NOT EXISTS (
   SELECT FROM public."DataStore" d, pg_roles r WHERE d.id='business'
   AND d."instanceId"::text=current_setting('qp.trial_pin',true)
   AND current_database() ~ '^drill_[a-f0-9]{32}_test$'
   AND inet_server_addr()='127.0.0.1'::inet AND inet_client_addr()='127.0.0.1'::inet
   AND to_regprocedure('public.qp_operation(text,boolean)') IS NOT NULL
   AND r.rolname='qp_config'
   AND NOT (rolcanlogin OR rolsuper OR rolinherit OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
   AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid)
   AND NOT EXISTS (SELECT FROM pg_database WHERE datdba=r.oid)
   AND NOT EXISTS (SELECT FROM pg_class WHERE relowner=r.oid OR
     (relnamespace='public'::regnamespace AND relkind='r' AND
       has_table_privilege(r.oid,oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')))
 ) THEN RAISE EXCEPTION 'Requires a pinned loopback Phase 4 trial and a dedicated empty role'; END IF;
END $$;

CREATE SCHEMA config_trial;
REVOKE ALL ON SCHEMA config_trial FROM PUBLIC;
GRANT USAGE ON SCHEMA config_trial, public TO qp_config;

-- Synthetic platform state. No tenant writes, uploads, credentials or outbound integrations.
CREATE TABLE config_trial.plan (
 business text PRIMARY KEY REFERENCES public."Business"(id),
 logo uuid UNIQUE NOT NULL,
 eligible text[] NOT NULL
);
CREATE TABLE config_trial.edition (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business text NOT NULL REFERENCES config_trial.plan,
 station text,
 effective date NOT NULL,
 revision int NOT NULL CHECK (revision > 0),
 actor text NOT NULL REFERENCES public."AccessMember"(id),
 recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
 payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
 FOREIGN KEY (station,business) REFERENCES public."Station"(id,"businessId"),
 UNIQUE NULLS NOT DISTINCT (business,station,effective),
 UNIQUE NULLS NOT DISTINCT (business,station,revision),
 UNIQUE (business,id),
 UNIQUE (business,station,id)
);
-- A sample bundles one day's independent sources for comparison. It is not a posting.
CREATE TABLE config_trial.sample (
 business text NOT NULL,
 station text NOT NULL,
 day date NOT NULL,
 actor text NOT NULL REFERENCES public."AccessMember"(id),
 base uuid NOT NULL,
 override_id uuid,
 snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot)='object'),
 invoice text NOT NULL,
 PRIMARY KEY (business,station,day),
 UNIQUE (business,invoice),
 FOREIGN KEY (station,business) REFERENCES public."Station"(id,"businessId"),
 FOREIGN KEY (business,base) REFERENCES config_trial.edition(business,id),
 FOREIGN KEY (business,station,override_id) REFERENCES config_trial.edition(business,station,id)
);

-- Reuse the Phase 4 transaction permit. Do not trust a business/station GUC alone.
-- Only the emissions projection accepts a non-owner. A summary spans this owner's stations.
CREATE FUNCTION config_trial.allowed(b text,s text,p text,actor text DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p IN ('config-view','config-publish','config-freeze','config-summary','emissions')
 AND public.qp_workspace(p) AND EXISTS (
 SELECT FROM public."AccessLogin" a JOIN public."AccessMember" m ON m.id=a."memberId"
 JOIN public."Station" t ON t.id=a."stationId" AND t."businessId"=m."businessId"
 WHERE a.nonce=current_setting('qp.choice',true) AND b=m."businessId"
 AND (p='emissions' OR m.role='OWNER') AND (actor IS NULL OR m.id=actor)
 AND (s IS NULL OR s=t.id OR p='config-summary'))
$$;

ALTER TABLE config_trial.plan ENABLE ROW LEVEL SECURITY;
ALTER TABLE config_trial.edition ENABLE ROW LEVEL SECURITY;
ALTER TABLE config_trial.sample ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON config_trial.plan, config_trial.edition, config_trial.sample TO qp_config;
GRANT INSERT ON config_trial.edition, config_trial.sample TO qp_config;
CREATE POLICY plan_read ON config_trial.plan FOR SELECT TO qp_config
 USING (config_trial.allowed(business,NULL,current_setting('qp.purpose',true))
        AND current_setting('qp.purpose',true) IN ('config-publish','config-view','config-freeze'));
CREATE POLICY edition_read ON config_trial.edition FOR SELECT TO qp_config
 USING (config_trial.allowed(business,station,current_setting('qp.purpose',true))
        AND current_setting('qp.purpose',true) IN ('config-publish','config-view','config-freeze'));
CREATE POLICY publish ON config_trial.edition FOR INSERT TO qp_config
 WITH CHECK (config_trial.allowed(business,station,'config-publish',actor)
   AND (station IS NOT NULL OR EXISTS (SELECT FROM config_trial.plan p
     WHERE p.business=edition.business AND p.logo::text=payload->>'logo')));
CREATE POLICY sample_read ON config_trial.sample FOR SELECT TO qp_config
 -- Only the owner can see prior business-wide closes for numbering and date fences.
 USING (config_trial.allowed(business,CASE WHEN current_setting('qp.purpose',true)='config-view'
          THEN station ELSE NULL END,current_setting('qp.purpose',true))
        AND current_setting('qp.purpose',true) IN ('config-view','config-freeze','config-publish','config-summary'));
CREATE POLICY record_sample ON config_trial.sample FOR INSERT TO qp_config
 WITH CHECK (config_trial.allowed(business,station,'config-freeze',actor)
   AND EXISTS (SELECT FROM config_trial.edition e WHERE e.business=sample.business
     AND e.id=sample.base AND e.station IS NULL));

-- No raw financial policy, recipient, logo identifier or plan access for managers.
CREATE FUNCTION config_trial.counter(b text,s text,d date) RETURNS TABLE (
 name text, theme text, price int, hours jsonb, holidays jsonb
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH latest AS (
   SELECT DISTINCT ON (station) station,payload FROM config_trial.edition
   WHERE business=b AND (station IS NULL OR station=s) AND effective<=d
   ORDER BY station,effective DESC
 )
 SELECT x.payload->>'name',x.payload->>'theme',coalesce(y.payload->>'price',x.payload->>'price')::int,
 coalesce(y.payload->'hours',x.payload->'hours'),coalesce(y.payload->'holidays',x.payload->'holidays')
 FROM latest x LEFT JOIN latest y ON y.station=s
 WHERE x.station IS NULL AND s IS NOT NULL AND config_trial.allowed(b,s,'emissions')
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA config_trial FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA config_trial TO qp_config;

CREATE FUNCTION config_trial.immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Frozen evidence'; END $$;
CREATE TRIGGER edition_lock BEFORE UPDATE OR DELETE ON config_trial.edition
 FOR EACH ROW EXECUTE FUNCTION config_trial.immutable();
CREATE TRIGGER sample_lock BEFORE UPDATE OR DELETE ON config_trial.sample
 FOR EACH ROW EXECUTE FUNCTION config_trial.immutable();
COMMIT;
