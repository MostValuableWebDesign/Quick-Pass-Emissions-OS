-- psql only. Disposable *cluster* bootstrap, before any application databases.
-- Credentials are ephemeral and for a private loopback process only.
\set ON_ERROR_STOP on
\getenv pass QP_FIXTURE_APP_PASSWORD
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
 IF NOT coalesce(current_database()='postgres' AND inet_client_addr()='127.0.0.1'::inet
 AND inet_server_addr()='127.0.0.1'::inet AND current_setting('listen_addresses')='127.0.0.1'
 AND current_setting('password_encryption')='scram-sha-256' AND current_setting('log_statement')='none'
 AND NOT EXISTS(SELECT FROM pg_database WHERE NOT datistemplate AND datname<>'postgres')
 AND NOT EXISTS(SELECT FROM pg_roles WHERE rolname NOT LIKE 'pg\_%' AND rolname<>current_user)
 AND NOT EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace),false)
 THEN RAISE EXCEPTION 'Pristine disposable loopback cluster required'; END IF;
END $guard$;
SELECT 1/((length(:'pass')>=32)::int);
CREATE ROLE qp_tenant NOLOGIN NOINHERIT;
CREATE ROLE qp_gcaf NOLOGIN NOINHERIT;
CREATE ROLE qp_identity NOLOGIN NOINHERIT;
CREATE ROLE qp_operations NOLOGIN NOINHERIT;
CREATE ROLE qp_dispatch NOLOGIN NOINHERIT;
CREATE ROLE qp_config NOLOGIN NOINHERIT;
CREATE ROLE qp_enroll NOLOGIN NOINHERIT;
CREATE ROLE qp_provision NOLOGIN NOINHERIT;
CREATE ROLE qp_subscription NOLOGIN NOINHERIT;
CREATE ROLE qp_platform NOLOGIN NOINHERIT;
CREATE ROLE qp_operator_auth NOLOGIN NOINHERIT;
CREATE ROLE qp_operator_director NOLOGIN NOINHERIT;
CREATE ROLE qp_operator_trust NOLOGIN NOINHERIT;
CREATE ROLE qp_operator_revenue NOLOGIN NOINHERIT;
CREATE ROLE qp_operator_ops NOLOGIN NOINHERIT;
CREATE ROLE qp_operator_support NOLOGIN NOINHERIT;
CREATE ROLE qp_operator_audit NOLOGIN NOINHERIT;
CREATE ROLE qp_operator_monitor NOLOGIN NOINHERIT;
CREATE ROLE qp_app LOGIN NOINHERIT PASSWORD :'pass';
CREATE ROLE qp_sampler LOGIN NOINHERIT PASSWORD :'pass';
CREATE ROLE qp_console LOGIN NOINHERIT PASSWORD :'pass';
GRANT qp_tenant TO qp_app; GRANT qp_operator_monitor TO qp_sampler;
SELECT encode(sha256(convert_to(:'pass'||'qp_login','UTF8')),'hex') AS pw \gset
CREATE ROLE qp_login LOGIN NOINHERIT PASSWORD :'pw';
SELECT encode(sha256(convert_to(:'pass'||'qp_accounts','UTF8')),'hex') AS pw \gset
CREATE ROLE qp_accounts LOGIN NOINHERIT PASSWORD :'pw';
SELECT encode(sha256(convert_to(:'pass'||'qp_request','UTF8')),'hex') AS pw \gset
CREATE ROLE qp_request LOGIN NOINHERIT PASSWORD :'pw';
SELECT encode(sha256(convert_to(:'pass'||'qp_provider','UTF8')),'hex') AS pw \gset
CREATE ROLE qp_provider LOGIN NOINHERIT PASSWORD :'pw';
SELECT encode(sha256(convert_to(:'pass'||'qp_queue','UTF8')),'hex') AS pw \gset
CREATE ROLE qp_queue LOGIN NOINHERIT PASSWORD :'pw';
SELECT encode(sha256(convert_to(:'pass'||'qp_delivery','UTF8')),'hex') AS pw \gset
CREATE ROLE qp_delivery LOGIN NOINHERIT PASSWORD :'pw';
SELECT encode(sha256(convert_to(:'pass'||'qp_payer','UTF8')),'hex') AS pw \gset
CREATE ROLE qp_payer LOGIN NOINHERIT PASSWORD :'pw';
SELECT encode(sha256(convert_to(:'pass'||'qp_setup','UTF8')),'hex') AS pw \gset
CREATE ROLE qp_setup LOGIN NOINHERIT PASSWORD :'pw';
COMMIT;
\unset pw
\unset pass
