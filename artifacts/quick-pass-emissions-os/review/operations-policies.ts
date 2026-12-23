import { configurationPolicies } from "./configuration-policies";
import type { Client } from "pg";
import {
  operationsEnabled,
  requireAccess as check,
} from "../src/modules/identity/boundary";
import { operations } from "../src/modules/operations/permissions";

// Only called inside the pinned, loopback-only Phase 4 fixture installer.
// Each group is independently provisioned. Never grant these groups to qp_app.
export async function installOperations(db: Client) {
  check(operationsEnabled());
  const roles = await db.query(
    `SELECT 1 FROM pg_roles r WHERE rolname IN ('qp_operations','qp_identity','qp_dispatch')
 AND NOT (rolcanlogin OR rolsuper OR rolinherit OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
 AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid)
 AND NOT EXISTS(SELECT FROM pg_class WHERE relowner=r.oid)
 AND NOT EXISTS(SELECT FROM pg_database WHERE datdba=r.oid)
 AND current_database()=$1 AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port()=$2
 AND NOT EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r'
 AND has_table_privilege(r.oid,oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))`,
    [
      new URL(process.env.DATABASE_URL!).pathname.slice(1),
      Number(new URL(process.env.DATABASE_URL!).port),
    ],
  );
  check(roles.rowCount === 3);
  const commands = Object.entries(operations)
    .map(([name, [area, access]]) => `('${name}','${area}','${access}')`)
    .join(",");
  await db.query(`
 GRANT USAGE ON SCHEMA public TO qp_operations,qp_identity,qp_dispatch;
 GRANT EXECUTE ON FUNCTION qp_subscription_access(text,text,text),qp_subscription_seat(text,text,boolean) TO qp_identity,qp_dispatch,qp_operations,qp_gcaf;
 GRANT EXECUTE ON FUNCTION qp_workspace_open(text),qp_setup_ready(text,text) TO qp_identity,qp_dispatch,qp_operations;
 -- Only credential proof, authority lookup and transaction permits. No payroll,
 -- documents, provider secrets, authentication accounts or role mutation.
 GRANT SELECT ON "AccessLogin","AccessMember","AccessStation","AccessAuthority","AccessIdentity","AccessCode","AccessEvent","Business","BusinessSetting","Station" TO qp_identity;
 GRANT SELECT (id,name,email,active,role,"businessId") ON "User" TO qp_identity;
 GRANT SELECT (id,"userId","expiresAt","createdAt") ON "Session" TO qp_identity;
 GRANT UPDATE ("lastStep") ON "AccessIdentity" TO qp_identity;
 GRANT UPDATE ("usedAt") ON "AccessCode" TO qp_identity;
 GRANT UPDATE ("readPermit") ON "AccessLogin" TO qp_identity;
 GRANT INSERT ON "AccessEvent","AuditLog" TO qp_identity;
 GRANT SELECT ON "AuditLog" TO qp_identity;
 CREATE POLICY qp_access_audit ON "AuditLog" AS RESTRICTIVE FOR SELECT TO qp_identity USING (action LIKE 'ACCESS_%');
 DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['AccessLogin','AccessMember','AccessStation','AccessAuthority','AccessIdentity','AccessCode','AccessEvent','User','Session','Business','BusinessSetting','Station','AuditLog'] LOOP
 EXECUTE format('CREATE POLICY qp_proof ON %I FOR SELECT TO qp_identity USING (true)',t);
 IF t IN ('AccessIdentity','AccessCode','AccessLogin') THEN
 EXECUTE format('CREATE POLICY qp_proof_update ON %I FOR UPDATE TO qp_identity USING (true)',t);
 ELSIF t IN ('Session','AccessMember','Business','Station') THEN
 -- UPDATE privilege is required by PostgreSQL row locks. No updates can commit.
 EXECUTE format('GRANT UPDATE (id) ON %I TO qp_identity',t);
 EXECUTE format('CREATE POLICY qp_proof_lock ON %I FOR UPDATE TO qp_identity USING (true) WITH CHECK(false)',t);
 END IF;
 END LOOP; END $$;
 CREATE POLICY qp_proof_session ON "Session" AS RESTRICTIVE TO qp_identity USING (id=current_setting('qp.session',true));
 CREATE POLICY qp_proof_login ON "AccessLogin" AS RESTRICTIVE TO qp_identity USING ("sessionId"=current_setting('qp.session',true));
 CREATE POLICY qp_proof_identity ON "AccessIdentity" AS RESTRICTIVE TO qp_identity USING ("userId"=current_setting('qp.subject',true));
 CREATE POLICY qp_proof_codes ON "AccessCode" AS RESTRICTIVE TO qp_identity USING ("userId"=current_setting('qp.subject',true));
 CREATE POLICY qp_proof_member ON "AccessMember" AS RESTRICTIVE TO qp_identity USING (subject=current_setting('qp.subject',true));
 CREATE POLICY qp_log_member ON "AccessEvent" FOR INSERT TO qp_identity WITH CHECK(true);
 CREATE POLICY qp_log_security ON "AuditLog" FOR INSERT TO qp_identity WITH CHECK(action LIKE 'ACCESS_%');
 GRANT SELECT ON "GcafWork","GcafSchedule","GcafWorkEvent","AccessBinding" TO qp_dispatch;
 GRANT UPDATE (state,"lastTurn",epoch,attempt,reason,"leaseUntil","readyAt",cooldown,"providerWide","updatedAt") ON "GcafWork" TO qp_dispatch;
 GRANT UPDATE ("nextAt",status,enabled,"changedAt") ON "GcafSchedule" TO qp_dispatch;
 GRANT INSERT ON "GcafWorkEvent" TO qp_dispatch;
 DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['GcafWork','GcafSchedule','GcafWorkEvent','AccessBinding'] LOOP
 EXECUTE format('CREATE POLICY qp_dispatch_queue ON %I TO qp_dispatch USING ("businessId"<>''quick-pass'' AND public.qp_workspace_open("businessId"))',t);
 END LOOP; END $$;
 CREATE FUNCTION public.qp_operation(area text, mutation boolean) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM public."AccessLogin" a
 JOIN public."Session" l ON l.id=a."sessionId"
 JOIN public."User" u ON u.id=l."userId" AND u.active AND u.role IN ('ADMIN','OWNER')
 JOIN public."AccessIdentity" i ON i."userId"=u.id AND i."verifiedEmail"=u.email AND i."verifiedAt" IS NOT NULL AND i."confirmedAt" IS NOT NULL AND NOT i.platform
 JOIN public."AccessMember" m ON m.id=a."memberId" AND m.subject=u.id AND m.state='ACTIVE' AND m.revision=a.revision
 LEFT JOIN public."AccessAuthority" h ON h."memberId"=m.id
 JOIN public."Business" b ON b.id=m."businessId" AND b."ownershipVerifiedAt" IS NOT NULL
 JOIN public."Station" s ON s.id=a."stationId" AND s."businessId"=b.id AND s.active
 JOIN (VALUES ${commands}) cmd(name,domain,access) ON cmd.domain=area
 WHERE public.qp_setup_ready(b.id,area) AND a.nonce=current_setting('qp.choice',true) AND a."readPermit"=pg_current_xact_id_if_assigned()::text||'/op/'||cmd.name
 AND cmd.name=current_setting('qp.command',true)
 AND (cmd.name<>'receipt' OR m.role='OWNER' OR 'export'=ANY(m.rights))
 AND (NOT mutation OR cmd.access<>'read' AND cmd.name<>'settings')
 AND l."expiresAt">clock_timestamp() AT TIME ZONE 'UTC' AND l."createdAt">(clock_timestamp() AT TIME ZONE 'UTC')-interval '12 hours'
 AND (h."expiresAt" IS NULL OR h."expiresAt">clock_timestamp() AT TIME ZONE 'UTC')
 AND encode(convert_to(b.id,'UTF8'),'hex')=current_setting('qp.business',true)
 AND encode(convert_to(s.id,'UTF8'),'hex')=current_setting('qp.station_id',true)
 AND encode(convert_to(s."stationHash" ,'UTF8'),'hex')=current_setting('qp.station',true)
 AND encode(convert_to(coalesce(h."actorId",m.subject),'UTF8'),'hex')=current_setting('qp.actor',true)
 AND (u."businessId"=b.id OR h."actorId" IS NOT NULL)
 AND (m.role<>'STATION' OR EXISTS(SELECT FROM public."AccessStation" g WHERE g."memberId"=m.id AND g."stationId"=s.id))
 AND (area<>'certificates' OR s."certificatePortal")
 AND (m.role='OWNER' OR cmd.access<>'owner' AND (
  area IN ('emissions','certificates') OR m.role='MANAGER' AND (area='personal' OR
  (area=ANY(m.rights) OR area='marketing' AND 'marketing'=ANY(h.actions))
  AND (cmd.access='read' OR (area||'.'||cmd.access)=ANY(h.actions))))));
 $$;
 REVOKE ALL ON FUNCTION public.qp_operation(text,boolean) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION public.qp_operation(text,boolean) TO qp_operations;
 CREATE FUNCTION public.qp_duplicate_reference(ref text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT (public.qp_operation('finance',true) OR public.qp_operation('billing',true)) AND EXISTS(
 SELECT FROM public."DealerPayment" WHERE reference=ref AND encode(convert_to("businessId",'UTF8'),'hex')=current_setting('qp.business',true)
 UNION ALL SELECT FROM public."FinanceEntry" WHERE reference=ref AND encode(convert_to("businessId",'UTF8'),'hex')=current_setting('qp.business',true))
 $$;
 REVOKE ALL ON FUNCTION public.qp_duplicate_reference(text) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION public.qp_duplicate_reference(text) TO qp_operations;
 `);
  const business = `encode(convert_to("businessId",'UTF8'),'hex')=current_setting('qp.business',true)`;
  const station = `encode(convert_to("stationHash",'UTF8'),'hex')=current_setting('qp.station',true)`;
  const personal = `encode(convert_to("userId",'UTF8'),'hex')=current_setting('qp.actor',true)`;
  // Static registry only. Reads and mutations have separate restrictive predicates.
  const allowed: Record<string, [string, string]> = {
    PayArrangement: ["publishSettings", ""],
    CommissionPolicy: ["publishSettings", ""],

    Employee: ["", "staffPhone"],
    StationRecord: ["", "reviewInspection"],
    PayrollPeriod: ["period", "reviewDraft"],
    PayrollDraft: ["draft", "reviewDraft"],
    PayrollLine: ["draft", ""],
    PayrollInput: ["time", "time approveTime"],
    FinanceEntry: ["entry", "reviewEntry"],
    Dealership: ["dealer", ""],
    DealerService: ["service", "invoice reviewInvoice"],
    DealerInvoice: ["invoice", "payment reviewInvoice"],
    DealerInvoiceLine: ["invoice", ""],
    DealerPayment: ["payment", ""],
    DealerCollectionEvent: ["collection", ""],
    CertificateStock: ["reconcile", "reconcile useCertificates receive"],
    CertificatePurchase: ["requestPurchase", "reviewPurchase order receive"],
    CertificateMovement: ["reconcile useCertificates receive", ""],

    MarketingCampaign: ["campaign", "archive"],
    PersonalNote: ["note", "saveNote"],
    PersonalTask: ["task", "task complete"],
    PersonalTaskEvent: ["task complete", ""],
    PersonalExpense: ["expense", "expense"],
    PersonalExpenseHistory: ["expense", ""],
    PersonalExpenseAttachment: ["attach", ""],
  };
  function predicate(name: string, update: boolean) {
    if (name === "AuditLog") return "true";
    const commands = allowed[name]?.[update ? 1 : 0];
    return commands
      ? "current_setting('qp.command',true) IN (" +
          commands
            .split(" ")
            .map((c) => "'" + c + "'")
            .join(",") +
          ")"
      : "false";
  }
  async function grant(
    area: string,
    names: string,
    write = "",
    filter = business,
  ) {
    for (const name of names.split(" ")) {
      const table = '"' + name + '"';
      await db.query(`GRANT SELECT${write ? ", " + write : ""} ON ${table} TO qp_operations;
   CREATE POLICY qp_${area}_read ON ${table} FOR SELECT TO qp_operations USING (${filter} AND public.qp_operation('${area}',false))`);
      if (write.includes("INSERT"))
        await db.query(
          `CREATE POLICY qp_${area}_insert ON ${table} FOR INSERT TO qp_operations WITH CHECK (${filter} AND ${predicate(name, false)} AND public.qp_operation('${area}',true))`,
        );
      if (write.includes("UPDATE"))
        await db.query(
          `CREATE POLICY qp_${area}_update ON ${table} FOR UPDATE TO qp_operations USING (${filter} AND ${predicate(name, true)} AND public.qp_operation('${area}',true))`,
        );
    }
  }
  for (const area of [
    "settings",
    "payroll",
    "billing",
    "staff",
    "certificates",
    "personal",
    "finance",
    "marketing",
    "emissions",
  ]) {
    await grant(
      area,
      "AuditLog",
      "INSERT",
      business +
        ` AND encode(convert_to("actorId",'UTF8'),'hex')=current_setting('qp.actor',true)`,
    );
  }
  await db.query(`GRANT SELECT(id,"businessId") ON "User" TO qp_operations;
 CREATE POLICY qp_actor_fk ON "User" FOR SELECT TO qp_operations USING (${business} AND encode(convert_to(id,'UTF8'),'hex')=current_setting('qp.actor',true) AND
 EXISTS(SELECT FROM unnest(ARRAY['settings','staff','payroll','finance','billing','personal','certificates','emissions','marketing']) area WHERE public.qp_operation(area,false)))`);
  const businessRow = business.replace('"businessId"', "id");
  await grant("settings", "Business", "", businessRow);
  await grant("settings", "BusinessSetting");
  await grant("certificates", "CertificateSetting");
  await grant("staff", "Employee", "UPDATE (phone)");
  await grant(
    "payroll",
    "Employee User BusinessSetting BusinessSetup EmployeeSchedule DailyEmission PayArrangement CommissionPolicy",
  );
  await db.query(`GRANT SELECT(id,"businessId","dailyEmissionId","countVersion",evidence) ON "StationReconciliation" TO qp_operations;
 CREATE POLICY qp_payroll_counts ON "StationReconciliation" FOR SELECT TO qp_operations USING (${business} AND public.qp_operation('payroll',false));
 GRANT SELECT("businessId","stationId",identity,date,minute,"vinHash","plateHash",outcome,payment,retest,completion) ON "GcafVisit" TO qp_operations;
 CREATE POLICY qp_selected_visits ON "GcafVisit" FOR SELECT TO qp_operations USING (${business} AND
 encode(convert_to("stationId",'UTF8'),'hex')=current_setting('qp.station_id',true) AND public.qp_operation('emissions',false));
 CREATE POLICY qp_deleted_invoice_numbers ON "AuditLog" FOR SELECT TO qp_operations USING (${business} AND action='DEALER_INVOICE_DELETED' AND public.qp_operation('billing',true))`);
  await grant(
    "payroll",
    "StationAuthorization",
    "",
    business + " AND " + station,
  );
  await grant("payroll", "Business", "", businessRow);
  await grant(
    "payroll",
    "PayrollPeriod PayrollInput PayrollDraft PayrollLine",
    "INSERT,UPDATE",
  );
  await grant("finance", "FinanceEntry", "INSERT,UPDATE");
  await db.query(`GRANT SELECT(id,key,revision,"timeZone","businessId") ON "SummarySchedule" TO qp_operations;
 CREATE POLICY qp_collection_zone ON "SummarySchedule" FOR SELECT TO qp_operations USING (${business} AND public.qp_operation('billing',false) AND key='daily')`);
  await grant("billing", "Business", "", businessRow);
  await grant(
    "billing",
    "Dealership DealerContact DealerService DealerInvoice DealerInvoiceLine DealerPayment DealerCollectionAccount DealerCollectionEvent",
    "INSERT,UPDATE",
  );
  await grant(
    "billing",
    "DealerCollectionPolicy DealerCollectionInvoicePause DealerInvoicePaymentLink DealerInvoiceEmailResend",
  );
  await grant(
    "certificates",
    "CertificateStock CertificatePurchase",
    "INSERT,UPDATE",
  );
  await grant("certificates", "CertificateMovement", "INSERT");
  await grant("marketing", "Station", "", business + " AND " + station);
  await grant(
    "marketing",
    "MarketingCampaign",
    "INSERT,UPDATE",
    business +
      ` AND "stationHashes"=jsonb_build_array(convert_from(decode(current_setting('qp.station',true),'hex'),'UTF8'))`,
  );
  await grant(
    "emissions",
    "StationRecord",
    "UPDATE",
    business + " AND " + station,
  );
  await grant(
    "emissions",
    "Station StationRevision StationInspectionEvidence StationRule StationMapping StationSetting InspectionHistoryWindow",
    "",
    business + " AND " + station,
  );

  await grant(
    "personal",
    "PersonalNote PersonalTask PersonalExpense",
    "INSERT,UPDATE",
    business + " AND " + personal,
  );
  await grant(
    "personal",
    "PersonalFolder PersonalSummary PersonalSummarySchedule",
    "",
    business + " AND " + personal,
  );
  await grant("personal", "PersonalSummaryRunner");
  for (const [parent, field, tables] of [
    ["PersonalNote", "noteId", "PersonalNoteImage"],
    ["PersonalTask", "taskId", "PersonalTaskEvent PersonalTaskImage"],
    [
      "PersonalExpense",
      "expenseId",
      "PersonalExpenseEntry PersonalExpenseHistory PersonalExpenseLink PersonalExpenseAttachment",
    ],
  ]) {
    await grant(
      "personal",
      tables,
      "INSERT,UPDATE",
      business + ` AND EXISTS(SELECT FROM "${parent}" p WHERE p.id="${field}")`,
    );
  }
  await configurationPolicies(db, business);
  await grant(
    "settings",
    "Station Employee Dealership PayrollPeriod PayrollDraft",
  );
  await grant("settings", "PayArrangement CommissionPolicy", "INSERT");
}
