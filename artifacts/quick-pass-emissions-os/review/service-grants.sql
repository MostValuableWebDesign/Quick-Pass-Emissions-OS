-- Run ONCE, after all fixture installers, on a dedicated empty drill cluster.
-- Logins are pre-created separately by the cluster custodian. No passwords here.
BEGIN;
SET LOCAL search_path=pg_catalog,public;
DO $guard$
DECLARE r record;
BEGIN
 IF NOT coalesce(current_database() ~ '^drill_[0-9a-f]{32}_test$'
   AND inet_client_addr()='127.0.0.1'::inet AND inet_server_addr()='127.0.0.1'::inet
   AND platform.pin()=current_setting('qp.trial_pin',true)
   AND to_regprocedure('public.qp_subscription_request()') IS NOT NULL
   AND EXISTS(SELECT FROM pg_policies WHERE tablename='StationRecord' AND policyname='qp_scope')
   AND EXISTS(SELECT FROM pg_policies WHERE tablename='GcafWork' AND policyname='operator_hold_work'),false)
 THEN RAISE EXCEPTION 'Provisioned pinned drill required'; END IF;
 FOR r IN SELECT * FROM pg_roles WHERE rolname=ANY(ARRAY['qp_login','qp_accounts','qp_request','qp_provider','qp_queue','qp_delivery','qp_payer','qp_setup']) LOOP
 IF NOT r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolinherit OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
   OR EXISTS(SELECT FROM pg_auth_members WHERE r.oid IN(member,roleid))
   OR EXISTS(SELECT FROM pg_database WHERE datdba=r.oid)
   OR EXISTS(SELECT FROM pg_class WHERE relowner=r.oid OR (relnamespace IN ('platform'::regnamespace,'integration'::regnamespace,'public'::regnamespace)
   AND relkind IN ('r','v') AND (has_any_column_privilege(r.oid,oid,'SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(r.oid,oid,'DELETE,TRUNCATE'))))
 THEN RAISE EXCEPTION 'Unexpected service privileges'; END IF;
 END LOOP;
END $guard$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT qp_tenant,qp_operations,qp_identity TO qp_request;
GRANT qp_tenant TO qp_accounts;
GRANT qp_gcaf TO qp_provider;
GRANT qp_dispatch TO qp_queue;
GRANT qp_enroll,qp_provision TO qp_setup;
GRANT qp_subscription TO qp_payer;
GRANT USAGE ON SCHEMA platform TO qp_accounts,qp_setup,qp_payer;
GRANT SELECT(business,suspended,pause_performance_until) ON platform.control TO qp_accounts;
GRANT SELECT ON platform.release TO qp_setup;
GRANT USAGE ON SCHEMA integration TO qp_payer,qp_delivery,qp_accounts,qp_setup;
GRANT EXECUTE ON FUNCTION public.qp_subscription_access(text,text,text),public.qp_workspace_open(text),public.qp_setup_ready(text,text)
 TO qp_accounts,qp_provider,qp_delivery,qp_setup,qp_payer;
-- Column-level access for the broker proof queries. No operational register
-- (including payroll, private files or VIR evidence) belongs to an auth login.
GRANT SELECT ON "User","Account","Session","RateLimit" TO qp_login;
GRANT INSERT,UPDATE,DELETE ON "Session" TO qp_login;
GRANT UPDATE(password,"updatedAt") ON "Account" TO qp_login;
GRANT INSERT,UPDATE ON "RateLimit" TO qp_login,qp_accounts;
GRANT SELECT ON "RateLimit","Account","UserStationAccess" TO qp_accounts;
GRANT SELECT("allStations","businessWideAccess") ON "User" TO qp_accounts;
GRANT UPDATE(password,"updatedAt") ON "Account" TO qp_accounts;
GRANT UPDATE("emailVerified","updatedAt") ON "User" TO qp_accounts;
GRANT SELECT,INSERT ON "AuditLog" TO qp_login,qp_accounts;
GRANT SELECT,INSERT,UPDATE ON "AccessIdentity","AccessCode","AccessToken","AccessLogin","AccessInvite","AccessMember","AccessAuthority" TO qp_accounts;
GRANT DELETE ON "AccessCode","AccessLogin","Session","AccessStation" TO qp_accounts;
GRANT INSERT ON "AccessStation" TO qp_accounts;
GRANT SELECT ON "BusinessSetting","ConfigurationGrant","ConfigurationRevision" TO qp_accounts;
GRANT SELECT(business,state,expires,mode) ON "EnrollmentDraft" TO qp_accounts;
GRANT SELECT (business,projection,deadline,stamp,catalog) ON "SubscriptionAccount" TO qp_accounts;
GRANT SELECT(id,"userId","expiresAt","createdAt"),UPDATE(id) ON "Session" TO qp_accounts,qp_provider,qp_setup,qp_payer;
GRANT SELECT ON "AccessMember","AccessAuthority","AccessStation","AccessLogin","Business","Station" TO qp_accounts,qp_provider,qp_setup,qp_payer;
GRANT SELECT ON "AccessIdentity" TO qp_setup,qp_payer;
GRANT SELECT("userId","verifiedAt","verifiedEmail","confirmedAt",platform) ON "AccessIdentity" TO qp_provider;
GRANT SELECT(id,name,role,active,email,"businessId") ON "User" TO qp_accounts,qp_provider,qp_setup,qp_payer,qp_delivery;
GRANT UPDATE(id) ON "AccessMember","Business","Station" TO qp_accounts,qp_provider,qp_payer;
GRANT UPDATE("userId") ON "AccessIdentity" TO qp_provider,qp_payer,qp_setup;
GRANT UPDATE("sessionId") ON "AccessLogin" TO qp_provider,qp_payer,qp_setup;
GRANT SELECT,UPDATE("usedAt") ON "AccessCode" TO qp_payer,qp_setup;
GRANT UPDATE("lastStep") ON "AccessIdentity" TO qp_setup,qp_payer;
GRANT SELECT,INSERT ON "AccessEvent" TO qp_accounts,qp_payer,qp_setup;
GRANT SELECT ON "AccessBinding" TO qp_provider;
GRANT SELECT(id,"businessId"),UPDATE(id) ON "GcafProviderPermit" TO qp_provider;
GRANT SELECT("businessId","stationId"),UPDATE("stationId") ON "GcafStationAuthority" TO qp_provider;
GRANT SELECT(id,"businessId"),UPDATE(id) ON "GcafManualApproval" TO qp_provider;
GRANT SELECT ON "DataStore","SubscriptionLegacy","SubscriptionAccount","EnrollmentDraft" TO qp_setup,qp_payer;
GRANT INSERT ON "SubscriptionAccount","SubscriptionRemote","SubscriptionHistory" TO qp_setup;
GRANT INSERT,UPDATE ON "EnrollmentDraft","Business","Station","AccessMember" TO qp_setup;
GRANT SELECT,INSERT,UPDATE ON "EnrollmentPermit","EnrollmentProof","EnrollmentClaim","AccessInvite" TO qp_setup;
GRANT SELECT,INSERT ON "EnrollmentEvent","BusinessSetting","ConfigurationGrant","ConfigurationRevision","AccessStation" TO qp_setup;
GRANT INSERT ON "User","AccessIdentity","Account","Employee" TO qp_setup;
GRANT SELECT(id,"businessId","userId") ON "Employee" TO qp_setup;
GRANT SELECT(id,"userId") ON "Account" TO qp_setup;
GRANT UPDATE(active) ON "Station" TO qp_payer;
GRANT UPDATE(state,expires,version,plan) ON "EnrollmentDraft" TO qp_payer;
GRANT UPDATE(deadline,sub,projection,stamp) ON "SubscriptionAccount" TO qp_payer;
GRANT SELECT,INSERT,UPDATE ON "SubscriptionRemote","SubscriptionInbox","SubscriptionIntent","SubscriptionPortal" TO qp_payer;
GRANT SELECT,INSERT ON "SubscriptionHistory","SubscriptionResult","SubscriptionCharge","ConfigurationGrant" TO qp_payer;
GRANT SELECT,DELETE ON "SubscriptionPause" TO qp_payer;
GRANT SELECT ON "EnrollmentClaim" TO qp_payer;
GRANT SELECT("businessId",status,"permitId",generation) ON "GcafConnection" TO qp_payer;
GRANT SELECT(id,"businessId",provider,"revokedAt","expiresAt") ON "GcafProviderPermit" TO qp_payer;
GRANT SELECT("businessId","permitId",generation,"retiredAt","expiresAt") ON "GcafCredentialVersion" TO qp_payer;
GRANT SELECT("businessId","stationId","permitId",generation,"endedAt") ON "GcafStationGrant" TO qp_payer;
GRANT SELECT("businessId","stationId","permitId","revokedAt","expiresAt") ON "GcafStationAuthority" TO qp_payer;
GRANT SELECT("businessId","manualId",state,reason,"updatedAt") ON "GcafWork" TO qp_payer;
GRANT SELECT,INSERT,UPDATE ON integration.merchant,integration.operation,integration.signal TO qp_payer;
GRANT DELETE ON integration.operation TO qp_payer;
CREATE POLICY processor ON integration.merchant TO qp_payer USING(true);
CREATE POLICY processor ON integration.operation TO qp_payer USING(true);
CREATE POLICY processor_report ON integration.signal FOR SELECT TO qp_payer USING(true);
CREATE POLICY processor_event ON integration.signal TO qp_payer USING(channel='STRIPE') WITH CHECK(channel='STRIPE');
GRANT SELECT,INSERT,UPDATE ON integration.mail,integration.signal TO qp_delivery;
GRANT INSERT ON integration.attempt TO qp_delivery;
CREATE POLICY delivery ON integration.mail TO qp_delivery USING(true);
CREATE POLICY delivery ON integration.attempt FOR INSERT TO qp_delivery WITH CHECK(true);
CREATE POLICY delivery ON integration.signal TO qp_delivery USING(channel='EMAIL') WITH CHECK(channel='EMAIL');
GRANT INSERT,SELECT(id,dedupe,fingerprint) ON integration.mail TO qp_accounts,qp_setup;
CREATE POLICY challenge_mail ON integration.mail TO qp_accounts,qp_setup USING (purpose IN ('RESET','VERIFY','ADMISSION','STAFF','INVITE'));
GRANT SELECT ON "EnrollmentPermit","EnrollmentDraft","AccessInvite","AccessToken","AccessMember","AccessAuthority","SubscriptionHistory","ConfigurationRun","ConfigurationRevision","ConfigurationGrant" TO qp_delivery;
GRANT SELECT(id,"businessId",features) ON "BusinessSetting" TO qp_delivery;
GRANT SELECT(id,"ownershipVerifiedAt") ON "Business" TO qp_delivery;
GRANT SELECT(id,active,"businessId") ON "Station" TO qp_delivery;
GRANT SELECT("userId","confirmedAt","verifiedAt","verifiedEmail",platform) ON "AccessIdentity" TO qp_delivery;
GRANT SELECT("businessId","stationId",date) ON "GcafVisit" TO qp_delivery;
GRANT SELECT(id,"businessId","stationId",kind,state) ON "GcafWork" TO qp_delivery;
GRANT SELECT("businessId","stationId","jobId",page,summary,"capturedAt") ON "GcafReport" TO qp_delivery;
GRANT SELECT(id,"businessId","dealershipId","archivedAt",state,"approvedAt",number,version,"totalCents","dueDate") ON "DealerInvoice" TO qp_delivery;
GRANT SELECT(id,"invoiceId","businessId","amountCents") ON "DealerPayment" TO qp_delivery;
GRANT SELECT("businessId","invoiceId") ON "DealerCollectionInvoicePause" TO qp_delivery;
GRANT SELECT("businessId","dealershipId",paused,"manualHold","pauseUntilPromise") ON "DealerCollectionAccount" TO qp_delivery;
GRANT SELECT("businessId",enabled) ON "DealerCollectionPolicy" TO qp_delivery;
GRANT SELECT(id,"businessId","dealershipId","invoiceIds","approvedAt","approvalFingerprint",state) ON "DealerCollectionMail" TO qp_delivery;
GRANT SELECT(id,"businessId",active,email) ON "Dealership" TO qp_delivery;
GRANT SELECT(id) ON "EnrollmentDraft" TO qp_accounts;
GRANT SELECT ON platform.release,platform.control,platform.ticket,platform.extension,platform.trial_request TO qp_payer;
GRANT SELECT(id,email,active,duty) ON platform.operator TO qp_payer;
GRANT EXECUTE ON FUNCTION platform.expire_cases() TO qp_payer;
GRANT SELECT(id,"stationId") ON "GcafWork" TO qp_payer;
-- Grant only the service-specific operations above. Attach policies only to
-- the tables those service logins can use. No blanket privileges on new tables.
DO $policies$
DECLARE r record; filter text; col text; writable boolean;
BEGIN
 FOR r IN SELECT c.oid,c.relname,p.rolname FROM pg_class c CROSS JOIN pg_roles p
 WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND c.relrowsecurity
 AND p.rolname IN ('qp_login','qp_accounts','qp_provider','qp_payer','qp_delivery','qp_setup')
 AND has_any_column_privilege(p.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') LOOP
 SELECT attname INTO col FROM pg_attribute WHERE attrelid=r.oid AND attname IN ('businessId','business') AND attnum>0 LIMIT 1;
 IF r.relname='Business' THEN col:='id'; END IF;
 filter:='true';
 IF r.rolname='qp_provider' THEN
 IF col IS NOT NULL AND r.relname<>'User' THEN filter:=format('%I=current_setting(''qp.service_business'',true) AND %I<>''quick-pass''',col,col); END IF;
 IF r.relname IN ('Session','AccessLogin') THEN filter:=format('%I=current_setting(''qp.session'',true)',CASE r.relname WHEN 'Session' THEN 'id' ELSE 'sessionId' END); END IF;
 IF r.relname IN ('User','AccessIdentity','AccessMember') THEN filter:=filter||' AND '||format('%I=current_setting(''qp.subject'',true)',CASE r.relname WHEN 'User' THEN 'id' WHEN 'AccessMember' THEN 'subject' ELSE 'userId' END); END IF;
 ELSIF r.rolname='qp_delivery' AND col IS NOT NULL AND r.relname NOT IN ('User','SubscriptionHistory','ConfigurationRun','GcafReport','GcafWork') THEN
 filter:=format('%I=current_setting(''qp.service_business'',true) AND %I<>''quick-pass''',col,col);
 ELSIF r.rolname IN ('qp_payer','qp_setup') AND col IS NOT NULL AND r.relname NOT IN ('SubscriptionLegacy','User') THEN
 filter:=format('%I LIKE ''trial-%%''',col);
 ELSIF r.relname='AuditLog' THEN filter:=CASE WHEN r.rolname='qp_login' THEN 'action=''PASSWORD_CHANGED''' ELSE 'action LIKE ''ACCESS_%''' END;
 END IF;
 writable:=NOT ((r.rolname='qp_provider') OR
  (r.rolname IN ('qp_payer','qp_setup','qp_accounts') AND r.relname IN ('Session','Business','Station','AccessLogin','AccessMember') AND NOT has_table_privilege(r.rolname,r.oid,'UPDATE') AND NOT (r.rolname='qp_payer' AND r.relname='Station')));
 EXECUTE format('CREATE POLICY svc_%s ON public.%I TO %I USING (%s) WITH CHECK (%s)',r.rolname,r.relname,r.rolname,filter,CASE WHEN writable THEN filter ELSE 'false' END);
 END LOOP;
END $policies$;
COMMIT;
