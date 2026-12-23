-- Isolated Phase 7B synthetic operator fixture only. Never part of db:migrate.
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
INSERT INTO public."SubscriptionLegacy" VALUES ('quick-pass','INTERNAL') ON CONFLICT DO NOTHING;
GRANT SELECT(business,projection,deadline,stamp) ON public."SubscriptionAccount" TO qp_subscription;
CREATE POLICY my_business ON public."SubscriptionAccount" FOR SELECT TO qp_subscription USING(business=current_setting('qp.payer',true));

GRANT EXECUTE ON FUNCTION public.qp_subscription_seat(text,text,boolean) TO qp_identity,qp_gcaf,qp_dispatch,qp_operations;
CREATE POLICY subscription_station ON public."Station" AS RESTRICTIVE FOR SELECT TO qp_identity
 USING(public.qp_subscription_seat("businessId",id,true));
CREATE POLICY subscription_work ON public."GcafWork" AS RESTRICTIVE TO qp_dispatch,qp_gcaf
 USING(public.qp_subscription_seat("businessId","stationId",kind='MANUAL'));
CREATE POLICY subscription_schedule ON public."GcafSchedule" AS RESTRICTIVE TO qp_dispatch,qp_gcaf
 USING(public.qp_subscription_seat("businessId","stationId",false));
-- Further narrow Phase 4 report reads and Phase 3 provider requests. The
-- original policy still authenticates the transaction and selected station.
CREATE FUNCTION public.qp_subscription_request() RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM public."Station" s WHERE s.active
   AND encode(convert_to(s."businessId",'UTF8'),'hex')=current_setting('qp.business',true)
   AND encode(convert_to(s."stationHash",'UTF8'),'hex')=current_setting('qp.station',true)
   AND public.qp_subscription_seat(s."businessId",s.id,true))
$$;
REVOKE ALL ON FUNCTION public.qp_subscription_request() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.qp_subscription_request() TO qp_tenant,qp_gcaf;
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT tablename,policyname FROM pg_policies WHERE schemaname='public'
   AND policyname IN ('qp_identity','qp_identity_broker') LOOP
   EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE TO %I USING (public.qp_subscription_request())',
     'subscription_' || r.policyname,r.tablename, CASE r.policyname WHEN 'qp_identity' THEN 'qp_tenant' ELSE 'qp_gcaf' END);
 END LOOP;
END $$;
COMMIT;
