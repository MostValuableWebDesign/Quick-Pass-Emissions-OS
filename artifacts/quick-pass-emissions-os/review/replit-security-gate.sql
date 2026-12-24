-- Read-only PG16 post-install check. Run in a consistent snapshot with
-- search_path=pg_catalog,public. All booleans must be TRUE. No row contents,
-- role names or endpoints returned. Supplement with per-role runtime tests.
WITH scopes AS (
 SELECT oid FROM pg_namespace WHERE nspname IN ('public','platform','integration')
), relations AS (
 SELECT * FROM pg_class WHERE relnamespace IN (SELECT oid FROM scopes) AND relkind IN ('r','p')
), policies AS (
 SELECT schemaname || '.' || tablename || '.' || policyname AS label,
 jsonb_build_array(permissive,roles,cmd,qual,with_check)::text AS definition
 FROM pg_policies WHERE schemaname IN ('public','platform','integration')
), bindings(login,groups) AS (VALUES
 ('app','tenant'),('sampler','operator_monitor'),
 ('console','operator_auth operator_director operator_trust operator_revenue operator_ops operator_support operator_audit'),
 ('request','tenant operations identity'),('accounts','tenant'),('provider','gcaf'),('queue','dispatch'),
 ('setup','enroll provision'),('payer','subscription'),('delivery',''),('login','')
), expected AS (
 SELECT 'qp_'||login AS member,'qp_'||g AS target FROM bindings CROSS JOIN LATERAL unnest(string_to_array(groups,' ')) g
), identities AS (
 SELECT * FROM pg_roles WHERE left(rolname,3)='qp_'
), edges AS (
 SELECT m.rolname::text AS member,p.rolname::text AS target,a.admin_option,a.inherit_option,a.set_option
 FROM pg_auth_members a JOIN pg_roles m ON a.member=m.oid JOIN pg_roles p ON a.roleid=p.oid
 WHERE left(m.rolname,3)='qp_' OR left(p.rolname,3)='qp_'
), protected AS (
 SELECT oid FROM relations WHERE relnamespace='public'::regnamespace AND relname IN
 ('PayrollInput','PayrollLine','DealerInvoice','DealerPayment','StationRecord','StationInspectionEvidence',
  'PersonalExpenseAttachment','GcafCredentialVersion','SharedGcafCredential')
)
SELECT
 current_setting('server_version_num')::int/10000=16 AND current_setting('row_security')='on'
   AND current_setting('session_replication_role')='origin' AS ordinary_enforcement,
 (SELECT count(*)=87 AND count(*) FILTER(WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL)=86
   AND count(*) FILTER(WHERE finished_at IS NULL AND rolled_back_at IS NOT NULL
    AND migration_name='202611250001_presend_payment_authorization' AND applied_steps_count=0
    AND checksum='aa2519460edce2886b5693eaf621f30b109ea48ec3e50261b6c3a0d82bd51a65'
    AND position('42701' IN logs)>0 AND position('paymentAuthorizedBeforeSend' IN logs)>0)=1
   AND encode(sha256(convert_to(string_agg(migration_name||checksum,',' ORDER BY migration_name COLLATE "C")
     FILTER(WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL),'UTF8')),'hex')
     ='fa49b3d31c0240968ac56a471f6cf1882b268088a52d8bb7e1d4c0b3bdfd78b6'
   FROM public._prisma_migrations) AS adopted_ledger,
 (SELECT count(*)=3 FROM scopes) AND (SELECT count(*)=212
    AND count(*) FILTER(WHERE relrowsecurity AND relnamespace='public'::regnamespace)=184 FROM relations)
    AND NOT EXISTS(SELECT FROM pg_policy p JOIN relations r ON r.oid=p.polrelid WHERE NOT r.relrowsecurity) AS active_policies,
 (SELECT count(*)=1235 AND encode(sha256(convert_to(jsonb_agg(jsonb_build_array(label,definition)
     ORDER BY label COLLATE "C",definition COLLATE "C")::text,'UTF8')),'hex')
     ='8e602990c6f9228838a0d58d326cf47b8d600d87966a6e3a537180f6aed47b79' FROM policies) AS policy_definitions,
 (SELECT count(*)=377 AND bool_and(t.tgenabled IN ('A','O'))
   AND count(*) FILTER(WHERE t.tgname='a_explicit_owner')=160
   FROM pg_trigger t JOIN relations r ON r.oid=t.tgrelid WHERE NOT t.tgisinternal)
   AND (SELECT count(*)=131 AND bool_and(c.convalidated) FROM pg_constraint c JOIN relations r ON r.oid=c.conrelid
     WHERE c.conname='qp_owner' AND c.contype='c') AS owner_guards,
 (SELECT count(*)=29 AND count(*) FILTER(WHERE rolcanlogin)=11
    AND bool_and(rolcanlogin=(rolname IN (SELECT 'qp_'||login FROM bindings))
      AND NOT (rolsuper OR rolinherit OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
      AND NOT EXISTS(SELECT FROM pg_database d WHERE d.datdba=r.oid)
      AND NOT EXISTS(SELECT FROM scopes n WHERE has_schema_privilege(r.oid,n.oid,'CREATE'))
      AND NOT EXISTS(SELECT FROM pg_class c WHERE c.relnamespace IN (SELECT oid FROM scopes) AND c.relowner=r.oid)
      AND NOT EXISTS(SELECT FROM pg_proc p WHERE p.pronamespace IN (SELECT oid FROM scopes) AND p.proowner=r.oid))
    FROM identities r) AS limited_roles,
 (SELECT count(*)=18 AND bool_and(NOT admin_option AND NOT inherit_option AND set_option) FROM edges)
   AND NOT EXISTS(SELECT member,target FROM expected EXCEPT SELECT member,target FROM edges) AS role_graph,
 (SELECT count(*)=9 FROM protected)
   AND NOT EXISTS(SELECT FROM identities r CROSS JOIN protected t
     WHERE (left(r.rolname,12)='qp_operator_' OR r.rolname IN ('qp_console','qp_sampler','qp_platform'))
     AND (has_any_column_privilege(r.oid,t.oid,'SELECT,INSERT,UPDATE,REFERENCES')
       OR has_table_privilege(r.oid,t.oid,'DELETE,TRUNCATE,TRIGGER'))) AS no_operator_data_grants;
