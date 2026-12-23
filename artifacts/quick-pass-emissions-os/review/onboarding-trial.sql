-- Isolated proof only. This file is never applied by db:migrate.
BEGIN;
DO $$
BEGIN
 IF NOT EXISTS (
  SELECT FROM public."DataStore" d, pg_roles r
  WHERE d.id='business' AND d."instanceId"::text=current_setting('qp.trial_pin',true)
   AND current_database() ~ '^drill_[0-9a-f]{32}_test$'
   AND inet_server_addr()='127.0.0.1'::inet AND inet_client_addr()='127.0.0.1'::inet
   AND to_regprocedure('public.qp_operation(text,boolean)') IS NOT NULL
   AND to_regclass('public."ConfigurationRevision"') IS NOT NULL
   AND r.rolname='qp_enroll'
   AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolinherit OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
   AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid)
   AND NOT EXISTS (SELECT FROM pg_database WHERE datdba=r.oid)
   AND NOT EXISTS (SELECT FROM pg_class WHERE relowner=r.oid OR
     (relnamespace='public'::regnamespace AND relkind='r' AND
       has_table_privilege(r.oid,oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')))
 ) THEN RAISE EXCEPTION 'Pinned isolated enrollment database required'; END IF;
END $$;

CREATE SCHEMA enrollment;
REVOKE ALL ON SCHEMA enrollment FROM PUBLIC;
CREATE TABLE enrollment.permit (
 digest text PRIMARY KEY, email text NOT NULL CHECK(email LIKE '%@example.test' AND email=lower(trim(email))),
 issuer text NOT NULL REFERENCES public."AccessIdentity"("userId"),
 purpose text NOT NULL CHECK(purpose IN ('REGISTER','INVITE')),
 mode text NOT NULL CHECK(mode IN ('TRIAL','DEMO')),
 expires timestamptz NOT NULL, used timestamptz
);
CREATE TABLE enrollment.draft (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subject text NOT NULL REFERENCES public."AccessIdentity"("userId"),
 business text UNIQUE NOT NULL REFERENCES public."Business"(id) CHECK(business ~ '^trial-[a-f0-9-]{36}$'),
 request uuid NOT NULL,
 source text REFERENCES public."AccessMember"(id), source_revision integer,
 permit text UNIQUE REFERENCES enrollment.permit(digest),
 mode text NOT NULL CHECK(mode IN ('TRIAL','DEMO')),
 state text NOT NULL DEFAULT 'SETUP' CHECK(state IN ('SETUP','ACTIVE','EXPIRED')),
 version integer NOT NULL DEFAULT 0 CHECK(version>=0),
 answers jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(answers)='object'),
 created timestamptz NOT NULL DEFAULT clock_timestamp(), expires timestamptz,
 UNIQUE(subject,request),
 CHECK ((permit IS NULL)=(source IS NOT NULL) AND (source IS NULL)=(source_revision IS NULL)),
 CHECK ((state='SETUP')=(expires IS NULL))
);
CREATE TABLE enrollment.claim (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 draft uuid NOT NULL REFERENCES enrollment.draft,
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 label text NOT NULL, state text NOT NULL DEFAULT 'PENDING'
   CHECK(state IN ('PENDING','VERIFIED','REJECTED','SUPERSEDED','BOUND')),
 reviewer text REFERENCES public."AccessIdentity"("userId"), evidence uuid UNIQUE,
 expires timestamptz NOT NULL,
 CHECK (state NOT IN ('VERIFIED','BOUND') OR (reviewer IS NOT NULL AND evidence IS NOT NULL))
);
CREATE UNIQUE INDEX one_claim ON enrollment.claim(draft) WHERE state IN ('PENDING','VERIFIED','BOUND');
CREATE UNIQUE INDEX one_binding ON enrollment.claim(fingerprint) WHERE state IN ('VERIFIED','BOUND');
CREATE TABLE enrollment.event (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 draft uuid REFERENCES enrollment.draft, actor text REFERENCES public."AccessIdentity"("userId"),
 action text NOT NULL, recorded timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE enrollment.draft ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrollment.permit ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrollment.claim ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrollment.event ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA enrollment TO qp_enroll;
GRANT SELECT (id,subject,version,mode,state,answers,created,expires) ON enrollment.draft TO qp_enroll;
CREATE POLICY own_draft ON enrollment.draft FOR SELECT TO qp_enroll
 USING (subject=current_setting('qp.enrolling',true));
COMMIT;
