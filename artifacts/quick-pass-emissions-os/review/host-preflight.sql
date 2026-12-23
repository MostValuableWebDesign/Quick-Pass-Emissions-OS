-- Operator diagnostic. Run separately on an authorized connection with psql -X.
-- Aggregate capability data only. No role, object, customer or host names.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='5s';
SET LOCAL lock_timeout='1s';
SELECT current_setting('server_version_num')::int / 10000 AS server_major,
       current_setting('row_security')='on' AS session_rls,
       current_setting('transaction_read_only')='on' AS read_only,
       current_setting('transaction_isolation')='repeatable read' AS consistent_read,
       current_setting('max_connections')::int AS instance_limit,
       current_setting('superuser_reserved_connections')::int AS superuser_reserve,
       current_setting('reserved_connections',true) AS extra_reserve,
       (SELECT datconnlimit FROM pg_database WHERE datname=current_database()) AS db_limit,
       (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()) AS connections,
       EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl) AS backend_tls,
       session_user=current_user AS initial_role;
SELECT rolsuper OR rolbypassrls AS bypass,
       rolcreaterole OR rolcreatedb OR rolreplication AS elevated,
       rolinherit AS inherits, rolconnlimit AS role_limit,
       has_schema_privilege('public','CREATE') AS can_create_public,
       EXISTS(SELECT FROM pg_database WHERE datname=current_database() AND datdba=r.oid) AS database_owner,
       EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
              WHERE n.nspname IN ('public','integration','platform') AND c.relowner=r.oid) AS owns_objects
FROM pg_roles r WHERE rolname=current_user;
SELECT count(*) AS tables,
       count(*) FILTER (WHERE c.relrowsecurity) AS with_rls,
       count(*) FILTER (WHERE c.relforcerowsecurity) AS forced,
       count(*) FILTER (WHERE row_security_active(c.oid)) AS applies_to_current_role,
       count(*) FILTER (WHERE c.relrowsecurity AND NOT EXISTS
          (SELECT FROM pg_policy p WHERE p.polrelid=c.oid)) AS default_deny_only,
       count(*) FILTER (WHERE has_table_privilege(c.oid,'TRUNCATE')) AS truncatable
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname IN ('public','platform','integration') AND c.relkind IN ('r','p');
SELECT count(*) FILTER (WHERE has_function_privilege(p.oid,'EXECUTE')) AS callable_definers,
       count(*) FILTER (WHERE NOT EXISTS(SELECT FROM unnest(p.proconfig) s WHERE s LIKE 'search_path=%')) AS unpinned_definers
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname IN ('public','platform','integration') AND p.prosecdef;
ROLLBACK;
