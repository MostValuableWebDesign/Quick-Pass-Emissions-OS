import { installOperations } from "./operations-policies";
import { operationsEnabled } from "../src/modules/identity/boundary";
import type { Client } from "pg";
import { enabled, requireAccess } from "../src/modules/identity/boundary";

// Dedicated, pinned Phase 2 clone only. No production grants. Restrict ALL
// policies of the tenant role, including tables without a Phase 4B reader.
export async function installIdentityPolicies(
  db: Client,
  pin: string,
  nested = false,
) {
  requireAccess(enabled() && pin);
  await db.query(nested ? "SAVEPOINT qp_install" : "BEGIN");
  try {
    const guard = await db.query(
      `SELECT 1 FROM "DataStore" WHERE "instanceId"::text=$1
 AND current_database()=$2 AND current_database() ~ '^drill_[a-f0-9]{32}_test$'
 AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port()=$3
 AND EXISTS(SELECT FROM pg_policies WHERE schemaname='public' AND tablename='StationRecord' AND policyname='qp_scope')
 AND EXISTS(SELECT FROM pg_policies WHERE schemaname='public' AND tablename='AccessBinding' AND policyname='qp_bind')`,
      [
        pin,
        new URL(process.env.DATABASE_URL!).pathname.slice(1),
        Number(new URL(process.env.DATABASE_URL!).port),
      ],
    );
    requireAccess(guard.rowCount === 1);
    await db.query(`
 GRANT EXECUTE ON FUNCTION qp_workspace_open(text),qp_setup_ready(text,text) TO qp_gcaf;
 CREATE FUNCTION public.qp_workspace(op text) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM public."AccessLogin" a
   JOIN public."Session" l ON l.id=a."sessionId"
   JOIN public."User" u ON u.id=l."userId" AND u.active AND u.role IN ('ADMIN','OWNER')
   JOIN public."AccessIdentity" i ON i."userId"=u.id AND i."verifiedAt" IS NOT NULL AND i."verifiedEmail"=u.email AND i."confirmedAt" IS NOT NULL AND NOT i.platform
   JOIN public."AccessMember" m ON m.id=a."memberId" AND m.subject=u.id AND m.state='ACTIVE' AND m.revision=a.revision
   LEFT JOIN public."AccessAuthority" h ON h."memberId"=m.id
   JOIN public."Business" b ON b.id=m."businessId" AND b."ownershipVerifiedAt" IS NOT NULL
   JOIN public."Station" s ON s.id=a."stationId" AND s."businessId"=b.id AND s.active
   WHERE public.qp_setup_ready(b.id,op) AND (h."expiresAt" IS NULL OR h."expiresAt">clock_timestamp() AT TIME ZONE 'UTC') AND a.nonce=current_setting('qp.choice',true) AND a."readPermit"=pg_current_xact_id_if_assigned()::text||'/'||op
   AND l."expiresAt">clock_timestamp() AT TIME ZONE 'UTC' AND l."createdAt">(clock_timestamp() AT TIME ZONE 'UTC')-interval '12 hours'
   AND encode(convert_to(b.id,'UTF8'),'hex')=current_setting('qp.business',true)
   AND encode(convert_to(s.id,'UTF8'),'hex')=current_setting('qp.station_id',true)
   AND encode(convert_to(s."stationHash",'UTF8'),'hex')=current_setting('qp.station',true)
   AND (op<>'private' OR encode(convert_to(coalesce(h."actorId",m.subject),'UTF8'),'hex')=current_setting('qp.local_actor',true))
   AND encode(convert_to(u.id,'UTF8'),'hex')=current_setting('qp.actor',true)
   AND (m.role<>'STATION' OR EXISTS(SELECT FROM public."AccessStation" g WHERE g."memberId"=m.id AND g."stationId"=s.id))
   AND op=current_setting('qp.purpose',true)
   AND (op='private' AND m.role='MANAGER' OR op='emissions' OR op='certificates' AND s."certificatePortal" OR m.role='OWNER' AND op<>'certificates'
     OR m.role='MANAGER' AND op=ANY(m.rights) AND op IN ('billing','finance','payroll','staff')))
 $$;
 REVOKE ALL ON FUNCTION public.qp_workspace(text) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION public.qp_workspace(text) TO qp_tenant;
 DO $$
 DECLARE r record; op text; predicate text;
 BEGIN
 FOR r IN SELECT tablename FROM pg_policies WHERE schemaname='public' AND policyname='qp_scope' LOOP
   op:=CASE r.tablename WHEN 'StationRecord' THEN 'emissions' WHEN 'StationRevision' THEN 'emissions'
      WHEN 'StationInspectionEvidence' THEN 'emissions' WHEN 'InspectionHistoryWindow' THEN 'emissions'
      WHEN 'CertificateStock' THEN 'certificates' WHEN 'CertificateMovement' THEN 'certificates'
      WHEN 'PayrollInput' THEN 'payroll' WHEN 'PayrollDraft' THEN 'payroll' WHEN 'PayrollPeriod' THEN 'payroll'
      WHEN 'DealerInvoice' THEN 'billing' WHEN 'DealerPayment' THEN 'billing'
      WHEN 'FinanceEntry' THEN 'finance' WHEN 'Employee' THEN 'staff'
      WHEN 'PersonalExpenseAttachment' THEN 'private' WHEN 'PersonalExpense' THEN 'private'
      WHEN 'PersonalNoteImage' THEN 'private' WHEN 'PersonalNote' THEN 'private'
      ELSE NULL END;
   predicate:=CASE WHEN op IS NULL THEN 'false' ELSE format('public.qp_workspace(%L)',op) END;
   IF r.tablename IN ('PersonalExpense','PersonalNote') THEN
     predicate:=predicate||' AND encode(convert_to("userId",''UTF8''),''hex'')=current_setting(''qp.local_actor'',true)';
   ELSIF r.tablename='PersonalNoteImage' THEN
     predicate:=predicate||' AND EXISTS(SELECT FROM public."PersonalNote" n WHERE n.id="noteId")';
   ELSIF r.tablename='PersonalExpenseAttachment' THEN
     predicate:=predicate||' AND EXISTS(SELECT FROM public."PersonalExpense" e WHERE e.id="expenseId")';
   END IF;
   EXECUTE format('CREATE POLICY qp_identity ON public.%I AS RESTRICTIVE FOR SELECT TO qp_tenant USING (%s)',r.tablename,predicate);
   EXECUTE format('CREATE POLICY qp_no_insert ON public.%I AS RESTRICTIVE FOR INSERT TO qp_tenant WITH CHECK (false)',r.tablename);
   EXECUTE format('CREATE POLICY qp_no_update ON public.%I AS RESTRICTIVE FOR UPDATE TO qp_tenant USING (false)',r.tablename);
   EXECUTE format('CREATE POLICY qp_no_delete ON public.%I AS RESTRICTIVE FOR DELETE TO qp_tenant USING (false)',r.tablename);
 END LOOP;
 END $$;
 REVOKE SELECT ON "Employee", "StationInspectionEvidence", "StationRevision", "PayrollInput", "PayrollDraft",
   "DealerInvoice", "DealerPayment", "FinanceEntry" FROM qp_tenant;
 -- Same session-bound permit as the other emissions reports. No source,
 -- VIN, plate, signature or cryptographic material reaches the report role.
 GRANT SELECT ("businessId","stationId",date,minute,outcome,payment,retest,completion) ON "GcafVisit" TO qp_tenant;
 CREATE POLICY qp_visit_report ON "GcafVisit" FOR SELECT TO qp_tenant USING (
   encode(convert_to("businessId",'UTF8'),'hex')=current_setting('qp.business',true)
   AND encode(convert_to("stationId",'UTF8'),'hex')=current_setting('qp.station_id',true)
   AND public.qp_workspace('emissions'));
 GRANT SELECT (id,"businessId") ON "Employee" TO qp_tenant;
 GRANT SELECT (id,"businessId","stationHash","recordId","businessDate","sourceKind","identityStatus",completion) ON "StationInspectionEvidence" TO qp_tenant;
 GRANT SELECT (id,"businessId","stationHash","recordId","businessDate",outcome,"vehicleSuffix") ON "StationRevision" TO qp_tenant;
 GRANT SELECT (id,"businessId","periodId","employeeId",minutes,"approvedAt") ON "PayrollInput" TO qp_tenant;
 GRANT SELECT (id,"businessId","periodId",status,"totalCents") ON "PayrollDraft" TO qp_tenant;
 GRANT SELECT (id,"businessId",state,number,"issueDate","totalCents") ON "DealerInvoice" TO qp_tenant;
 GRANT SELECT (id,"businessId","invoiceId","amountCents",date,"reversesId") ON "DealerPayment" TO qp_tenant;
 GRANT SELECT (id,"businessId",date,category,"amountCents",direction) ON "FinanceEntry" TO qp_tenant;
 -- The provider role has no direct application login. Limit even its existing
 -- Phase 3 grants to a current, independently verified business owner.
 CREATE FUNCTION public.qp_provider_owner() RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM public."AccessMember" m
   JOIN public."AccessIdentity" i ON i."userId"=m.subject
   JOIN public."User" u ON u.id=m.subject
   JOIN public."Business" b ON b.id=m."businessId" AND b."ownershipVerifiedAt" IS NOT NULL
   JOIN public."Station" s ON s."businessId"=b.id AND s.active
   WHERE public.qp_workspace_open(b.id) AND NOT EXISTS(SELECT FROM public."AccessAuthority" h WHERE h."memberId"=m.id AND h."expiresAt"<=clock_timestamp() AT TIME ZONE 'UTC')
   AND m.id=current_setting('qp.membership',true) AND m.revision::text=current_setting('qp.revision',true)
   AND m.state='ACTIVE' AND m.role='OWNER' AND b.id<>'quick-pass' AND NOT b."environmentIntegrations"
   AND u.active AND u.role IN ('ADMIN','OWNER') AND i."verifiedAt" IS NOT NULL AND i."verifiedEmail"=u.email
   AND NOT i.platform AND i."confirmedAt" IS NOT NULL
   AND encode(convert_to(u.id,'UTF8'),'hex')=current_setting('qp.actor',true)
   AND encode(convert_to(b.id,'UTF8'),'hex')=current_setting('qp.business',true)
   AND encode(convert_to(s.id,'UTF8'),'hex')=current_setting('qp.station_id',true)
   AND encode(convert_to(s."stationHash",'UTF8'),'hex')=current_setting('qp.station',true))
 $$;
 REVOKE ALL ON FUNCTION public.qp_provider_owner() FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION public.qp_provider_owner() TO qp_gcaf;
 DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT tablename FROM pg_policies WHERE schemaname='public' AND policyname IN ('gcaf_owner','qp_bind') LOOP
 EXECUTE format('CREATE POLICY qp_identity_broker ON public.%I AS RESTRICTIVE TO qp_gcaf USING (public.qp_provider_owner()) WITH CHECK (public.qp_provider_owner())',r.tablename);
 END LOOP;
 END $$;`);
    if (operationsEnabled()) await installOperations(db);
    await db.query(nested ? "RELEASE SAVEPOINT qp_install" : "COMMIT");
  } catch (e) {
    await db.query(nested ? "ROLLBACK TO SAVEPOINT qp_install" : "ROLLBACK");
    throw e;
  }
}
