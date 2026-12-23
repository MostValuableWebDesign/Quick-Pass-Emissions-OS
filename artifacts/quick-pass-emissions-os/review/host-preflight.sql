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
-- Named logins are separate from the NOLOGIN roles activated inside transactions.
-- This is a catalog screen. Verify effective access with actual service sessions too.
WITH identities AS (
  SELECT * FROM pg_roles WHERE rolname IN
    ('qp_login','qp_accounts','qp_request','qp_provider','qp_queue','qp_delivery',
     'qp_payer','qp_setup','qp_console','qp_sampler','qp_app')
)
SELECT count(*) FILTER (WHERE rolcanlogin)::int AS service_logins,
       count(*) FILTER (WHERE rolsuper OR rolbypassrls OR rolinherit OR rolcreaterole OR rolcreatedb
         OR rolreplication OR NOT rolcanlogin OR EXISTS
           (SELECT FROM pg_database WHERE datname=current_database() AND datdba=r.oid)
         OR EXISTS (SELECT FROM pg_namespace n WHERE n.nspname IN ('public','integration','platform')
                    AND has_schema_privilege(r.oid,n.oid,'CREATE'))
         OR EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                    WHERE n.nspname IN ('public','integration','platform') AND c.relowner=r.oid)
         OR EXISTS (SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                    WHERE n.nspname IN ('public','integration','platform') AND p.proowner=r.oid)
         )::int AS unsafe_logins,
       bool_or(rolname=current_user) IS TRUE AS service_session,
       (SELECT count(*)::int FROM pg_namespace WHERE nspname IN ('integration','platform')) AS private_schemas,
       (SELECT count(DISTINCT c.oid)::int FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
        JOIN pg_proc p ON p.oid=t.tgfoid
        WHERE c.relnamespace='public'::regnamespace AND p.pronamespace=c.relnamespace
          AND p.proname='enforce_business_scope' AND t.tgname='business_scope_guard'
          AND t.tgenabled IN ('O','A') AND t.tgtype=23 AND NOT t.tgisinternal AND t.tgqual IS NULL
          AND c.relname IN ('DealerCollectionAccount','DealerCollectionEvent','DealerCollectionInvoicePause',
                            'DealerCollectionMail','DealerCollectionPolicy')) AS collection_guards
FROM identities r;
ROLLBACK;
