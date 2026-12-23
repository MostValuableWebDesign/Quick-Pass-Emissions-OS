-- Install only on the pinned isolated database, after subscription policy rehearsal.
BEGIN;
DO $$
BEGIN
 IF NOT coalesce(platform.pin()=current_setting('qp.trial_pin',true) AND current_database() ~ '^drill_[0-9a-f]{32}_test$'
  AND inet_server_addr()='127.0.0.1'::inet AND inet_client_addr()='127.0.0.1'::inet
  AND to_regprocedure('public.qp_subscription_request()') IS NOT NULL,false)
 THEN RAISE EXCEPTION 'Pinned loopback rehearsal required'; END IF;
 IF 10<>(SELECT count(*) FROM pg_roles r WHERE r.rolname IN ('qp_sampler','qp_console','qp_operator_auth','qp_operator_director',
 'qp_operator_trust','qp_operator_revenue','qp_operator_ops','qp_operator_support','qp_operator_audit','qp_operator_monitor')
 AND NOT (rolsuper OR rolinherit OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
 AND rolcanlogin=(rolname IN ('qp_console','qp_sampler'))
 AND NOT EXISTS(SELECT FROM pg_auth_members m WHERE (m.member=r.oid OR m.roleid=r.oid) AND NOT (m.member='qp_sampler'::regrole AND m.roleid='qp_operator_monitor'::regrole)
   AND NOT (m.member='qp_console'::regrole AND m.roleid IN (SELECT oid FROM pg_roles WHERE rolname IN
   ('qp_operator_auth','qp_operator_director','qp_operator_trust','qp_operator_revenue','qp_operator_ops','qp_operator_support','qp_operator_audit'))))
 AND NOT EXISTS(SELECT FROM pg_database WHERE datdba=r.oid)
 AND NOT EXISTS(SELECT FROM pg_class WHERE relowner=r.oid OR (relnamespace='public'::regnamespace AND relkind='r'
   AND has_any_column_privilege(r.oid,oid,'SELECT,INSERT,UPDATE'))))
 THEN RAISE EXCEPTION 'Restricted service roles required'; END IF;
END $$;
GRANT USAGE ON SCHEMA platform TO qp_operator_auth,qp_operator_director,qp_operator_trust,qp_operator_revenue,qp_operator_ops,qp_operator_support,qp_operator_audit,qp_operator_monitor;
GRANT EXECUTE ON FUNCTION platform.pin() TO qp_operator_auth,qp_operator_monitor;
GRANT SELECT,INSERT,UPDATE ON platform.attempt,platform.operator,platform.token,platform.session TO qp_operator_auth;
GRANT INSERT ON platform.event TO qp_operator_auth;
GRANT SELECT,INSERT ON platform.passkey,platform.challenge TO qp_operator_auth;
GRANT UPDATE(counter,revoked) ON platform.passkey TO qp_operator_auth;
GRANT UPDATE(used) ON platform.challenge TO qp_operator_auth;
GRANT EXECUTE ON FUNCTION platform.sample_alerts() TO qp_operator_monitor;
GRANT SELECT ON platform.conditions,platform.alert TO qp_operator_ops,qp_operator_revenue,qp_operator_director,qp_operator_audit;
GRANT SELECT ON platform.roster TO qp_operator_director,qp_operator_audit;
GRANT SELECT ON platform.event TO qp_operator_audit,qp_operator_director;
GRANT SELECT ON platform.activity TO qp_operator_director,qp_operator_ops,qp_operator_audit;
GRANT SELECT ON platform.signals,platform.observation TO qp_operator_ops,qp_operator_revenue,qp_operator_director;
GRANT USAGE ON SCHEMA integration TO qp_operator_ops,qp_operator_revenue,qp_operator_director;
GRANT SELECT ON integration.summary TO qp_operator_ops,qp_operator_revenue,qp_operator_director;
GRANT INSERT ON platform.observation TO qp_operator_monitor;
GRANT SELECT ON platform.contracts TO qp_operator_director,qp_operator_trust,qp_operator_revenue;
GRANT SELECT ON platform.directory,platform.claims,platform.enrollment TO qp_operator_director,qp_operator_trust;
GRANT SELECT ON platform.assigned TO qp_operator_director,qp_operator_support;
GRANT EXECUTE ON FUNCTION platform.actor(platform.duty[]),platform.support(text,text,text),platform.expire_cases() TO qp_operator_director,qp_operator_support;
GRANT EXECUTE ON FUNCTION platform.review(uuid,uuid,text,boolean),platform.change(text,int,text,text,int) TO qp_operator_director,qp_operator_trust;
GRANT EXECUTE ON FUNCTION platform.extend_trial(text,bigint,int) TO qp_operator_director,qp_operator_revenue;
GRANT SELECT ON platform.unlinked TO qp_operator_director,qp_operator_revenue;
GRANT SELECT ON platform.release TO qp_operator_director,qp_operator_revenue;
GRANT INSERT ON platform.release TO qp_operator_director;
GRANT INSERT ON platform.proposal TO qp_operator_revenue,qp_operator_director;
GRANT SELECT,UPDATE ON platform.proposal TO qp_operator_director;
GRANT qp_operator_auth,qp_operator_director,qp_operator_trust,qp_operator_revenue,qp_operator_ops,qp_operator_support,qp_operator_audit TO qp_console;

CREATE POLICY operator_hold_work ON public."GcafWork" AS RESTRICTIVE TO qp_dispatch,qp_gcaf USING(public.qp_workspace_open("businessId"));
CREATE POLICY operator_hold_schedule ON public."GcafSchedule" AS RESTRICTIVE TO qp_dispatch,qp_gcaf USING(public.qp_workspace_open("businessId"));
GRANT EXECUTE ON FUNCTION public.qp_workspace_open(text) TO qp_gcaf;
COMMIT;
