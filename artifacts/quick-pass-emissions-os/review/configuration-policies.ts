import { readFile } from "node:fs/promises";
import type { Client } from "pg";

// The caller is the pinned Phase 4 loopback installer inside its transaction.
// No configuration privileges belong to qp_app, qp_tenant or the provider broker.
export async function configurationPolicies(db: Client, business: string) {
  await db.query(await readFile("review/digest-worker.sql", "utf8"));
  const station = `encode(convert_to("stationId",'UTF8'),'hex')=current_setting('qp.station_id',true)`;
  const bound = `EXISTS (SELECT FROM "AccessLogin" l JOIN "AccessMember" m ON m.id=l."memberId"
 WHERE m.state='ACTIVE' AND m.revision=l.revision AND m."businessId"=`;
  await db.query(`
 GRANT SELECT ON "ConfigurationRevision","ConfigurationGrant" TO qp_identity;
 CREATE POLICY qp_feature_check ON "ConfigurationGrant" FOR SELECT TO qp_identity USING
  (kind='feature' AND ${bound}"ConfigurationGrant"."businessId"));
 CREATE POLICY qp_choice_check ON "ConfigurationRevision" FOR SELECT TO qp_identity USING
  (section='features' AND ${bound}"ConfigurationRevision"."businessId"));

 GRANT SELECT,INSERT ON "ConfigurationRevision" TO qp_operations;
 GRANT SELECT ON "ConfigurationGrant","ConfigurationRun" TO qp_operations;
 CREATE FUNCTION public.qp_setting_actor(actor text, version int) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT "memberId"=actor AND revision=version FROM public."AccessLogin" WHERE nonce=current_setting('qp.choice',true) AND public.qp_operation('settings',true)
 $$;
 REVOKE ALL ON FUNCTION public.qp_setting_actor(text,int) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION public.qp_setting_actor(text,int) TO qp_operations;
 CREATE POLICY qp_configuration ON "ConfigurationRevision" FOR SELECT TO qp_operations USING
 (${business} AND (
 (public.qp_operation('settings',false) AND ("stationId" IS NULL OR ${station} OR section IN ('pricing','hours','digest','stock')))
 OR (section IN ('pricing','hours') AND ("stationId" IS NULL OR ${station}) AND public.qp_operation('emissions',false))
 OR (section IN ('profile','billing','dealer') AND public.qp_operation('billing',false))
 OR (section='stock' AND ("stationId" IS NULL OR ${station}) AND public.qp_operation('certificates',false))
 OR (section='assignment' AND ${station} AND public.qp_operation('staff',false))
 OR (section='features' AND public.qp_operation('payroll',false))
 ));
 CREATE POLICY qp_publish ON "ConfigurationRevision" FOR INSERT TO qp_operations WITH CHECK
 (${business} AND ("stationId" IS NULL OR ${station}) AND public.qp_setting_actor("memberId","memberRevision")
 AND current_setting('qp.command',true)='publishSettings');
 CREATE POLICY qp_grant_view ON "ConfigurationGrant" FOR SELECT TO qp_operations USING
 (${business} AND (public.qp_operation('settings',false) OR (kind='feature' AND public.qp_operation('payroll',false))));
 CREATE POLICY qp_digest_view ON "ConfigurationRun" FOR SELECT TO qp_operations USING
 (${business} AND ${station} AND public.qp_operation('settings',false));
 CREATE POLICY qp_settings_visits ON "GcafVisit" FOR SELECT TO qp_operations USING
 (${business} AND public.qp_operation('settings',false));
 CREATE POLICY qp_settings_users ON "User" FOR SELECT TO qp_operations USING
 (${business} AND public.qp_operation('settings',false));
 `);
}
