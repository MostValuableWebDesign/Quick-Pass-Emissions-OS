-- PostgreSQL 16. Read-only comparison on trusted, independently identified
-- endpoints. Run in a read-only transaction with search_path=pg_catalog,public.
-- Only compare against a same-stage reference with the same installer roles.
WITH relations AS (
 SELECT c.*, n.nspname || '.' || c.relname AS label FROM pg_catalog.pg_class c
 JOIN pg_catalog.pg_namespace n ON c.relnamespace=n.oid
 WHERE n.nspname IN ('public','platform','integration') AND c.relkind IN ('r','p')
), routines AS (
 SELECT p.*, n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS label
 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname IN ('public','platform','integration') AND p.prokind IN ('f','p')
 AND NOT EXISTS (SELECT FROM pg_catalog.pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
), manifest(category,label,definition) AS (
 SELECT 'routine', label, jsonb_build_array(pg_get_functiondef(oid),pg_get_userbyid(proowner),proacl)::text FROM routines
 UNION ALL SELECT 'trigger', r.label || '.' || t.tgname, jsonb_build_array(t.tgenabled,pg_get_triggerdef(t.oid))::text
 FROM relations r JOIN pg_trigger t ON t.tgrelid=r.oid WHERE NOT t.tgisinternal
 UNION ALL SELECT 'table', label, jsonb_build_array(relrowsecurity,relforcerowsecurity,pg_get_userbyid(relowner),relacl)::text FROM relations
 UNION ALL SELECT 'policy', schemaname || '.' || tablename || '.' || policyname,
 jsonb_build_array(permissive,roles,cmd,qual,with_check)::text FROM pg_policies WHERE schemaname IN ('public','platform','integration')
 UNION ALL SELECT 'check', r.label||'.'||c.conname,jsonb_build_array(c.convalidated,pg_get_constraintdef(c.oid))::text
 FROM relations r JOIN pg_constraint c ON c.conrelid=r.oid WHERE c.contype='c'
 UNION ALL SELECT 'column grants', r.label||'.'||a.attname,a.attacl::text FROM pg_attribute a JOIN relations r ON a.attrelid=r.oid
 WHERE a.attnum>0 AND NOT a.attisdropped AND a.attacl IS NOT NULL
 UNION ALL SELECT 'schema', nspname, jsonb_build_array(pg_get_userbyid(nspowner),nspacl)::text FROM pg_namespace
 WHERE nspname IN ('public','platform','integration')
 UNION ALL SELECT 'membership',m.rolname||'>'||p.rolname,jsonb_build_array(a.admin_option,a.inherit_option,a.set_option)::text
 FROM pg_auth_members a JOIN pg_roles m ON m.oid=a.member JOIN pg_roles p ON p.oid=a.roleid
 WHERE left(m.rolname,3)='qp_' OR left(p.rolname,3)='qp_'
 UNION ALL SELECT 'default grants', r.rolname||':'||coalesce(n.nspname,'*')||':'||d.defaclobjtype::text,d.defaclacl::text
 FROM pg_default_acl d JOIN pg_roles r ON r.oid=d.defaclrole LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace
 WHERE d.defaclnamespace=0 OR n.nspname IN ('public','platform','integration')
 UNION ALL SELECT 'role',rolname,jsonb_build_array(rolcanlogin,rolinherit,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,rolreplication,rolconnlimit)::text
 FROM pg_roles WHERE left(rolname,3)='qp_'
)
SELECT category,count(*)::int AS objects,
 encode(sha256(convert_to(jsonb_agg(jsonb_build_array(label,definition) ORDER BY label COLLATE "C",definition COLLATE "C")::text,'UTF8')),'hex') AS fingerprint
FROM manifest GROUP BY category ORDER BY category COLLATE "C";
