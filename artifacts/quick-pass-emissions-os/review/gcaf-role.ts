import type { Client } from "pg";
import {
  connectionModels,
  syntheticDatabase,
} from "../src/modules/gcaf/independent/boundary";

// Only the synthetic drill calls this. No role creation or grants at startup.
// qp_gcaf is a separate, pre-provisioned NOLOGIN group. qp_app cannot assume it.
export async function installGcafPolicies(db: Client, url: string) {
  if (
    !syntheticDatabase(url) ||
    process.env.REPLIT_DEPLOYMENT ||
    process.env.EXPECTED_DATABASE_ID ||
    (process.env.NODE_ENV !== "test" && !process.env.E2E_OWNED_DATABASE)
  )
    throw Error("Fixture required");
  const safe = await db.query(
    `SELECT 1 FROM pg_roles r WHERE rolname='qp_gcaf'
    AND current_database()=$1 AND inet_server_addr()='127.0.0.1'::inet
    AND NOT (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid)
    AND NOT EXISTS (SELECT FROM pg_class WHERE relowner=r.oid)
    AND NOT EXISTS (SELECT FROM pg_database WHERE datdba=r.oid)`,
    [new URL(url).pathname.slice(1)],
  );
  if (!safe.rowCount)
    throw Error("Require unprivileged, independent qp_gcaf group");
  await db.query("GRANT USAGE ON SCHEMA public TO qp_gcaf");
  // A broker can bind the current owner revision only. Job bindings cannot be reassigned.
  await db.query(`GRANT SELECT, INSERT, UPDATE ("memberId",revision) ON "AccessBinding" TO qp_gcaf;
    CREATE POLICY qp_bind ON "AccessBinding" TO qp_gcaf USING (
      "businessId"=convert_from(decode(current_setting('qp.business',true),'hex'),'UTF8')
      AND "businessId"<>'quick-pass' AND current_setting('qp.owner',true)='31'
    ) WITH CHECK (
      "businessId"=convert_from(decode(current_setting('qp.business',true),'hex'),'UTF8')
      AND "businessId"<>'quick-pass' AND current_setting('qp.owner',true)='31'
      AND "memberId"=current_setting('qp.membership',true)
      AND revision::text=current_setting('qp.revision',true)
      AND "stationId"=convert_from(decode(current_setting('qp.station_id',true),'hex'),'UTF8')
    );
    CREATE POLICY qp_schedule_update ON "AccessBinding" AS RESTRICTIVE FOR UPDATE TO qp_gcaf USING (key LIKE 'schedule:%')`);
  for (const name of connectionModels) {
    const table = '"' + name + '"';
    const predicate = `"businessId"=convert_from(decode(current_setting('qp.business',true),'hex'),'UTF8')
      AND "businessId"<>'quick-pass' AND current_setting('qp.owner',true)='31'
      AND nullif(current_setting('qp.actor',true),'') IS NOT NULL`;
    const write: Record<string, string> = {
      GcafConnection: 'INSERT, UPDATE (generation,status,"checkedAt")',
      GcafCredentialVersion: 'INSERT, UPDATE ("retiredAt")',
      GcafStationGrant: 'INSERT, UPDATE ("endedAt")',
      GcafConnectionEvent: "INSERT",
      GcafWork:
        'INSERT, UPDATE (state,cursor,attempt,epoch,"leaseUntil","readyAt","lastTurn",reason,accepted,duplicates,held,review,"approvedBy","approvedAt","updatedAt")',
      GcafReport: "INSERT",
      GcafVisit: "INSERT",
      GcafWorkEvent: "INSERT",
      GcafSchedule:
        'INSERT, UPDATE ("actorId","permitId",generation,enabled,status,"nextAt","changedAt")',
    };
    await db.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
      GRANT SELECT${write[name] ? ", " + write[name] : ""} ON ${table} TO qp_gcaf;
      CREATE POLICY gcaf_owner ON ${table} TO qp_gcaf USING (${predicate}) WITH CHECK (${predicate})`);
  }
}
