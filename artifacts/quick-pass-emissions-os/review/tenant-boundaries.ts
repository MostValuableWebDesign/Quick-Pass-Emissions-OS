import { configurationModels } from "../src/modules/configuration/register";
import { identityModels } from "../src/modules/identity/boundary";
import { connectionModels } from "../src/modules/gcaf/independent/boundary";
import { Prisma } from "@prisma/client";
import { readFile } from "node:fs/promises";
import type { Client } from "pg";
import {
  inspectOwnership,
  quote,
  type Findings,
} from "../scripts/preservation/integrity";
import {
  BUSINESS_WIDE_MODELS,
  CERTIFICATE_MODELS,
} from "../src/lib/tenancy/extension";

// Code-owned identifiers only. A missing/cleared transaction setting fails closed.
const setting = (name: string) =>
  `NULLIF(convert_from(decode(current_setting('qp.${name}',true),'hex'),'UTF8'),'')`;
const flag = (name: string) => `(${setting(name)}='1')`;
const business = setting("business");
const active = setting("station");
const inactive = "NOT " + flag("restricted");

function policy(name: string, fields: Set<string>) {
  const parts = [`"businessId"=${business}`];
  if (BUSINESS_WIDE_MODELS.has(name)) parts.push(flag("wide"));
  if (CERTIFICATE_MODELS.has(name)) parts.push(flag("certificates"));
  if (name === "Station")
    parts.push(`(${inactive} OR "stationHash"=${active})`);
  else if (fields.has("stationHash")) parts.push(`"stationHash"=${active}`);
  if (name === "InspectionHistoryJob")
    parts.push(`"stationHashes"=ARRAY[${active}]`);
  if (name === "MarketingCampaign" || name === "MarketingPromo")
    parts.push(`(${inactive} OR "stationHashes"=jsonb_build_array(${active}))`);
  if (name === "MarketingMaterial" || name === "MarketingAction")
    parts.push(
      'EXISTS(SELECT FROM "MarketingCampaign" p WHERE p.id=' +
        quote(name) +
        '."campaignId")',
    );
  if (name === "Equipment")
    parts.push(
      `(${inactive} OR "stationId" IS NULL OR "stationId"=${setting("station_id")})`,
    );
  if (name === "AuditLog") {
    parts.push(`(${flag("certificates")} OR left(action,12)<>'CERTIFICATE_')`);
    parts.push(
      `(${inactive} OR "entityId"=${active} OR "actorId"=${setting("actor")} OR (${flag("certificates")} AND left(action,12)='CERTIFICATE_'))`,
    );
  }
  // Child rows inherit the parent's policy. Optional equipment links retain
  // genuinely shared business equipment and unlinked maintenance history.
  const links: Record<string, string> = {
    equipmentId: "Equipment",
    ticketId: "MaintenanceTicket",
    windowId: "InspectionHistoryWindow",
    stationAuthorizationId: "StationAuthorization",
    maintenanceId: "MaintenanceTicket",
  };
  if (name === "InspectionHistoryDecision")
    links.rowId = "InspectionHistoryRow";
  if (["GoogleBusinessSync", "GoogleBusinessCache"].includes(name))
    links.locationId = "GoogleBusinessLocation";
  if (
    [
      "AnalyticsAction",
      "AnalyticsStationGrant",
      "GoogleBusinessLocation",
      "MarketingAttribution",
    ].includes(name)
  )
    links.stationId = "AnalyticsStation";
  for (const [key, parent] of Object.entries(links))
    if (fields.has(key))
      parts.push(
        `(${quote(key)} IS NULL OR EXISTS(SELECT FROM ${quote(parent)} p WHERE p.id=${quote(name)}.${quote(key)}))`,
      );
  return parts.join(" AND ");
}

// One-shot reviewed DDL. No entry point from application startup, setup, or Publish.
// The caller supplies a separate, non-owner NOLOGIN role and a disposable clone.
export async function migrateIsolatedClone(
  db: Client,
  pin: string,
  nested = false,
) {
  if (process.env.REPLIT_DEPLOYMENT || !pin)
    throw Error("Isolated clone required");
  await db.query(nested ? "SAVEPOINT qp_install" : "BEGIN");
  try {
    await db.query(
      "SET LOCAL search_path = public, pg_temp; SET LOCAL lock_timeout='3s'",
    );
    const safe = await db.query(
      `SELECT 1 FROM pg_roles r, "DataStore" s
      WHERE current_database() ~ '^drill_[a-f0-9]{32}_test$' AND inet_server_addr()='127.0.0.1'::inet
      AND s.id='business' AND s."instanceId"::text=$1
      AND r.rolname='qp_tenant' AND NOT (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication)
      AND EXISTS (SELECT FROM pg_roles login WHERE login.rolname='qp_app' AND login.rolcanlogin
        AND NOT (login.rolsuper OR login.rolbypassrls OR login.rolinherit OR login.rolcreatedb OR login.rolcreaterole OR login.rolreplication)
        AND NOT EXISTS (SELECT FROM pg_database WHERE datdba=login.oid)
        AND NOT EXISTS (SELECT FROM pg_class WHERE relowner=login.oid)
        AND EXISTS (SELECT FROM pg_auth_members WHERE member=login.oid AND roleid=r.oid AND NOT admin_option)
        AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=login.oid AND roleid<>r.oid))
      AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
      AND NOT EXISTS (SELECT FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND
        (has_table_privilege('qp_app',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR
         has_table_privilege('qp_tenant',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')))
      AND NOT EXISTS (SELECT FROM pg_class WHERE relowner=r.oid)
      AND NOT EXISTS (SELECT FROM pg_database WHERE datdba=r.oid)
      AND NOT EXISTS (SELECT FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid WHERE c.relnamespace='public'::regnamespace)`,
      [pin],
    );
    if (!safe.rowCount) throw Error("Unverified clone, role or policy set");
    await db.query("SELECT set_config('app.review_storage_id',$1,true)", [pin]);
    await db.query(
      await readFile("review/dealer-collection-guards.sql", "utf8"),
    );
    // The guard pins pg_catalog first for inspection. Restore the DDL
    // namespace before subsequent statements in this same transaction.
    await db.query("SET LOCAL search_path = public, pg_temp");
    const issues: Findings = {};
    await inspectOwnership(db, issues);
    if (Object.keys(issues).length)
      throw Error(
        "Unresolved preservation checks: " + Object.keys(issues).join(", "),
      );
    await db.query(await readFile("review/tenant-boundaries.sql", "utf8"));
    await db.query("GRANT USAGE ON SCHEMA public TO qp_tenant");
    let owned = 0,
      nullable = 0;
    for (const model of Prisma.dmmf.datamodel.models) {
      const name = model.name;
      const fields = new Set(
        model.fields.filter((f) => f.kind !== "object").map((f) => f.name),
      );
      const table = quote(name);
      const owner = model.fields.find((f) => f.name === "businessId");
      let predicate: string,
        grants = "SELECT,INSERT,UPDATE,DELETE",
        check = "";
      if (owner) {
        owned++;
        if (!owner.isRequired) {
          nullable++;
          await db.query(`ALTER TABLE ${table} ADD CONSTRAINT qp_owner CHECK ("businessId" IS NOT NULL) NOT VALID;
            ALTER TABLE ${table} VALIDATE CONSTRAINT qp_owner;`);
        }
        await db.query(`CREATE TRIGGER a_explicit_owner BEFORE INSERT OR UPDATE ON ${table}
          FOR EACH ROW EXECUTE FUNCTION public.qp_no_bypass()`);
        // No tenant access to broker-owned credentials, approvals or audit.
        // The only projection available to an owner is an active station grant.
        if (identityModels.includes(name) || configurationModels.includes(name))
          continue;
        if (connectionModels.includes(name)) {
          if (name !== "GcafStationGrant") continue;
          grants = "SELECT";
          predicate = `"businessId"=${business} AND ${flag("owner")} AND "endedAt" IS NULL
            AND "stationId"=${setting("station_id")} AND EXISTS (SELECT FROM "Station" s
            WHERE s.id="GcafStationGrant"."stationId" AND s.active AND s."stationHash"=${active}
            AND s."businessId"="GcafStationGrant"."businessId")`;
        } else predicate = policy(name, fields);
        if (name === "Station") {
          grants = "SELECT, INSERT, UPDATE";
          check = " AND " + flag("owner");
        }
        if (name === "User") grants = "SELECT, INSERT, UPDATE";
        if (
          name === "StationGcafConnection" ||
          name === "AnalyticsStationGrant"
        ) {
          grants = "SELECT, INSERT, UPDATE";
          check = " AND " + flag("owner");
          if (name === "AnalyticsStationGrant") grants += ", DELETE";
        }
      } else if (name === "Session" || name === "Account") {
        predicate =
          'EXISTS (SELECT FROM "User" WHERE id=' + table + '."userId")';
        grants =
          name === "Session"
            ? 'SELECT (id,"userId"),DELETE'
            : 'SELECT (id,"userId","providerId"),INSERT';
        if (name === "Account") check = " AND " + flag("token");
      } else if (name === "Business") {
        predicate = `id=${business}`;
        grants = "SELECT, UPDATE";
        check = " AND " + flag("owner");
      } else if (name === "UserStationAccess") {
        predicate =
          'EXISTS (SELECT FROM "User" WHERE id="UserStationAccess"."userId") AND EXISTS (SELECT FROM "Station" WHERE id="UserStationAccess"."stationId")';
        grants = "SELECT,INSERT,DELETE";
        check = " AND " + flag("owner");
      } else if (name === "SharedGcafCredential") {
        predicate = `${business}='quick-pass' AND ${flag("managed")}`;
        grants = "SELECT,INSERT,UPDATE";
        check = " AND " + flag("owner");
      } else continue;
      if (
        fields.has("stationHash") ||
        fields.has("stationHashes") ||
        name === "UserStationAccess" ||
        name === "CertificateAlertSchedule"
      )
        await db.query(`CREATE TRIGGER qp_station BEFORE INSERT OR UPDATE ON ${table}
          FOR EACH ROW EXECUTE FUNCTION public.qp_station_guard()`);
      await db.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
        GRANT ${grants} ON ${table} TO qp_tenant;
        CREATE POLICY qp_scope ON ${table} TO qp_tenant USING (${predicate}) WITH CHECK ((${predicate})${check})`);
      if (name === "UserStationAccess" || name === "AnalyticsStationGrant")
        await db.query(
          `CREATE POLICY qp_grant_owner ON ${table} AS RESTRICTIVE FOR DELETE TO qp_tenant USING (${flag("owner")})`,
        );
    }
    if (owned !== 160 || nullable !== 131)
      throw Error("Reclassify changed schema before proceeding");
    await db.query(
      'GRANT SELECT ON "DataStore", "GeorgiaBriefIssue", "GeorgiaBriefCollectionSchedule" TO qp_tenant',
    );
    await db.query(nested ? "RELEASE SAVEPOINT qp_install" : "COMMIT");
    return { owned, nullable };
  } catch (e) {
    await db.query(nested ? "ROLLBACK TO SAVEPOINT qp_install" : "ROLLBACK");
    throw e;
  }
}
