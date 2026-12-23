-- Isolated proof only. This file is never applied by db:migrate.
BEGIN;
DO $$
BEGIN
 IF 2 <> (SELECT count(*) FROM (
  SELECT FROM public."DataStore" d, pg_roles r
  WHERE d.id='business' AND d."instanceId"::text=current_setting('qp.trial_pin',true)
   AND current_database() ~ '^drill_[0-9a-f]{32}_test$'
   AND inet_server_addr()='127.0.0.1'::inet AND inet_client_addr()='127.0.0.1'::inet
   AND to_regprocedure('public.qp_operation(text,boolean)') IS NOT NULL
   AND to_regclass('public."ConfigurationRevision"') IS NOT NULL
   AND r.rolname IN ('qp_enroll','qp_provision')
   AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolinherit OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
   AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid)
   AND NOT EXISTS (SELECT FROM pg_database WHERE datdba=r.oid)
   AND NOT EXISTS (SELECT FROM pg_class WHERE relowner=r.oid OR
     (relnamespace='public'::regnamespace AND relkind='r' AND
       has_table_privilege(r.oid,oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')))
 ) permitted) THEN RAISE EXCEPTION 'Pinned isolated enrollment database required'; END IF;
END $$;

GRANT SELECT (id,subject,version,mode,state,created,expires) ON "EnrollmentDraft" TO qp_enroll;
CREATE POLICY own_draft ON "EnrollmentDraft" FOR SELECT TO qp_enroll
 USING (subject=current_setting('qp.enrolling',true));
CREATE FUNCTION qp_approved_claim(c uuid,d uuid) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM public."EnrollmentDraft" r
 JOIN public."EnrollmentClaim" a ON a.draft=r.id
 JOIN public."EnrollmentProof" p ON p.claim=a.id AND p.id=a.evidence AND p.fingerprint=a.fingerprint
 JOIN public."AccessMember" m ON m.subject=r.subject AND m."businessId"=r.business AND m.state='ACTIVE' AND m.role='OWNER'
 WHERE a.id=c AND r.id=d AND public.qp_workspace_open(r.business)
 AND d::text=current_setting('qp.receipt',true) AND r.subject=current_setting('qp.applicant',true)
 AND r.subject<>p.witness AND r.subject<>a.reviewer AND p.witness<>a.reviewer
 AND p.valid_until>clock_timestamp() AND a.expires>clock_timestamp())
$$;
REVOKE ALL ON FUNCTION qp_approved_claim(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION qp_approved_claim(uuid,uuid) TO qp_provision;
GRANT SELECT(id,draft,state,expires), UPDATE(state) ON "EnrollmentClaim" TO qp_provision;
CREATE POLICY claim_lookup ON "EnrollmentClaim" FOR SELECT TO qp_provision USING (qp_approved_claim(id,draft));
CREATE POLICY bind_approved ON "EnrollmentClaim" FOR UPDATE TO qp_provision
 USING (state='VERIFIED' AND qp_approved_claim(id,draft))
 WITH CHECK (state='BOUND' AND qp_approved_claim(id,draft));
COMMIT;
