import { subscriptionModels } from "../../src/modules/subscription/register";
import { onboardingModels } from "../../src/modules/onboarding/register";
import { configurationModels } from "../../src/modules/configuration/register";
import { identityModels } from "../../src/modules/identity/boundary";
import {
  connectionModels,
  retrievalModels,
} from "../../src/modules/gcaf/independent/boundary";
import { Prisma } from "@prisma/client";
import type { Client } from "pg";
import {
  BUSINESS_CREATION_GUARD_SQL,
  GUARD_FUNCTION_SQL,
} from "../../src/lib/tenancy/guard";

export const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
export type Findings = Record<string, number>;

// Only an owned synthetic 75 through 82 predecessor may lack the entire new register.
// Outside the opt-in drill, every missing model remains a blocking finding.
export async function preservationModels(db: Client) {
  const schemaModels = Prisma.dmmf.datamodel.models;
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.RUN_TENANT_REHEARSAL !== "1" ||
    process.env.REPLIT_DEPLOYMENT
  )
    return schemaModels;
  const preConfig = await db.query(
    `SELECT 1 WHERE inet_server_addr()='127.0.0.1'::inet
    AND current_database() ~ '^drill_[a-f0-9]{32}_test$'
    AND (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL) BETWEEN 75 AND 80
    AND NOT EXISTS(SELECT FROM "_prisma_migrations" WHERE migration_name >= '202612230005_configuration')
    AND NOT EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=ANY($1::text[]))`,
    [configurationModels],
  );
  const beforeSetup = await db.query(
    `SELECT 1 WHERE inet_server_addr()='127.0.0.1'::inet
    AND current_database() ~ '^drill_[a-f0-9]{32}_test$'
    AND (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL) BETWEEN 75 AND 81
    AND NOT EXISTS(SELECT FROM "_prisma_migrations" WHERE migration_name >= '202612230006_workspace_onboarding')
    AND NOT EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=ANY($1::text[]))`,
    [onboardingModels],
  );
  const beforeBilling = await db.query(
    `SELECT 1 WHERE inet_server_addr()='127.0.0.1'::inet
    AND current_database() ~ '^drill_[a-f0-9]{32}_test$'
    AND (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL) BETWEEN 75 AND 82
    AND NOT EXISTS(SELECT FROM "_prisma_migrations" WHERE migration_name >= '202612230007_subscription')
    AND NOT EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=ANY($1::text[]))`,
    [subscriptionModels],
  );
  const before = schemaModels.filter(
    (m) =>
      !(beforeSetup.rowCount && onboardingModels.includes(m.name)) &&
      !(beforeBilling.rowCount && subscriptionModels.includes(m.name)),
  );
  const all = preConfig.rowCount
    ? before.filter((m) => !configurationModels.includes(m.name))
    : before;
  const preIdentity = await db.query(
    `SELECT 1 WHERE inet_server_addr()='127.0.0.1'::inet
    AND current_database() ~ '^drill_[a-f0-9]{32}_test$'
    AND (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL) BETWEEN 75 AND 78
    AND NOT EXISTS (SELECT FROM "_prisma_migrations" WHERE migration_name >= '202612230003_workspace_identity')
    AND NOT EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=ANY($1::text[]))`,
    [identityModels],
  );
  const preOperations =
    await db.query(`SELECT 1 WHERE inet_server_addr()='127.0.0.1'::inet
    AND current_database() ~ '^drill_[a-f0-9]{32}_test$'
    AND (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL)=79
    AND NOT EXISTS(SELECT FROM "_prisma_migrations" WHERE migration_name >= '202612230004_operational_authority')
    AND to_regclass('public."AccessAuthority"') IS NULL`);
  const base = preIdentity.rowCount
    ? all.filter((m) => !identityModels.includes(m.name))
    : preOperations.rowCount
      ? all.filter((m) => m.name !== "AccessAuthority")
      : all;
  const previous = await db.query(
    `SELECT 1 WHERE inet_server_addr()='127.0.0.1'::inet
    AND current_database() ~ '^drill_[a-f0-9]{32}_test$'
    AND (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL) IN (75,76)
    AND NOT EXISTS (SELECT FROM "_prisma_migrations" WHERE migration_name >= '202612230001_gcaf_connections')
    AND NOT EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=ANY($1::text[]))`,
    [connectionModels],
  );
  if (previous.rowCount)
    return base.filter((m) => !connectionModels.includes(m.name));
  const connectionOnly = await db.query(
    `SELECT 1 WHERE inet_server_addr()='127.0.0.1'::inet
    AND current_database() ~ '^drill_[a-f0-9]{32}_test$'
    AND (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL)=77
    AND EXISTS (SELECT FROM "_prisma_migrations" WHERE migration_name='202612230001_gcaf_connections' AND finished_at IS NOT NULL)
    AND NOT EXISTS (SELECT FROM "_prisma_migrations" WHERE migration_name >= '202612230002_gcaf_retrieval')
    AND NOT EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=ANY($1::text[]))`,
    [retrievalModels],
  );
  return connectionOnly.rowCount
    ? base.filter((m) => !retrievalModels.includes(m.name))
    : base;
}

// Use the application's expected relations as well as the live catalog. Removing a
// constraint must not also remove the check that would reveal the missing parent.
export async function inspectOwnership(db: Client, issues: Findings) {
  async function check(label: string, from: string) {
    const { rows } = await db.query("SELECT count(*) FROM " + from);
    if (Number(rows[0].count)) issues[label] = Number(rows[0].count);
  }
  const models = await preservationModels(db);
  const has = (name: string, col: string) =>
    models.find((m) => m.name === name)?.fields.some((f) => f.name === col);
  const guards = await db.query(`
    SELECT c.relname, t.tgname, p.prosrc, t.tgtype, p.proname
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE c.relnamespace='public'::regnamespace AND p.pronamespace=c.relnamespace
      AND t.tgenabled IN ('O','A') AND t.tgqual IS NULL AND t.tgattr = ''::int2vector
      AND t.tgname IN ('business_scope_guard','business_ownership_gate')`);
  function verifyGuard(table: string, gate = false) {
    const body = (gate ? BUSINESS_CREATION_GUARD_SQL : GUARD_FUNCTION_SQL)
      .split("$$")[1]
      .trim();
    if (
      !guards.rows.some(
        (r) =>
          r.relname === table &&
          r.tgname ===
            (gate ? "business_ownership_gate" : "business_scope_guard") &&
          r.proname ===
            (gate ? "enforce_verified_ownership" : "enforce_business_scope") &&
          r.tgtype === (gate ? 7 : 23) &&
          r.prosrc.trim() === body,
      )
    )
      issues[table + ".guard"] = 1;
  }
  verifyGuard("Business", true);
  const fks = await db.query(`
    SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent,
      ARRAY(SELECT attname::text FROM unnest(c.conkey) WITH ORDINALITY k(num,i)
        JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num ORDER BY i) AS cols,
      ARRAY(SELECT attname::text FROM unnest(c.confkey) WITH ORDINALITY k(num,i)
        JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num ORDER BY i) AS refs
    FROM pg_constraint c WHERE c.contype='f' AND c.connamespace='public'::regnamespace AND c.convalidated`);
  for (const model of models) {
    const name = model.name;
    const table = quote(name);
    const tenant = has(name, "businessId");
    if (tenant) {
      verifyGuard(name);
      await check(name + ".unassigned", table + ' WHERE "businessId" IS NULL');
    }
    for (const f of model.fields) {
      const cols = f.relationFromFields;
      const refs = f.relationToFields;
      if (!cols?.length || !refs?.length) continue;
      const label = name + "." + f.name;
      if (
        !fks.rows.some(
          (k) =>
            k.child === table &&
            k.parent === quote(f.type) &&
            k.cols.join() === cols.join() &&
            k.refs.join() === refs.join(),
        )
      )
        issues[label + ".constraint"] = 1;
      const join = cols.map((c, i) => "t." + quote(c) + "=p." + quote(refs[i]));
      for (const col of ["businessId", "stationHash"]) {
        if (has(name, col) && has(f.type, col) && !cols.includes(col))
          join.push("t." + quote(col) + "=p." + quote(col));
      }
      await check(
        label + ".reference",
        `${table} t WHERE ${cols.map((c) => "t." + quote(c) + " IS NOT NULL").join(" AND ")}
        AND NOT EXISTS (SELECT FROM ${quote(f.type)} p WHERE ${join.join(" AND ")})`,
      );
    }
    if (tenant && name !== "Station" && has(name, "stationHash"))
      await check(
        name + ".unknownStation",
        `${table} t WHERE NOT EXISTS (SELECT FROM "Station" s
        WHERE s."businessId"=t."businessId" AND s."stationHash"=t."stationHash")`,
      );
    if (has(name, "stationHashes"))
      await check(
        name + ".unknownStation",
        `${table} t WHERE CASE
        WHEN jsonb_typeof(to_jsonb(t."stationHashes"))='array' THEN
          jsonb_array_length(to_jsonb(t."stationHashes"))=0 OR EXISTS (
            SELECT FROM jsonb_array_elements_text(to_jsonb(t."stationHashes")) h(hash)
            WHERE NOT EXISTS (SELECT FROM "Station" s WHERE s."businessId"=t."businessId" AND s."stationHash"=h.hash))
        ELSE true END`,
      );
  }
  await check(
    "QuickPass.missing",
    `(SELECT 1 WHERE NOT EXISTS (SELECT FROM "Business" WHERE id='quick-pass')) q`,
  );
  await check(
    "QuickPass.noStation",
    `(SELECT 1 WHERE NOT EXISTS (SELECT FROM "Station" WHERE "businessId"='quick-pass')) q`,
  );
  await check(
    "QuickPass.noOwner",
    `(SELECT 1 WHERE NOT EXISTS (SELECT FROM "User" WHERE "businessId"='quick-pass' AND active AND role='OWNER')) q`,
  );
  await check(
    "Business.unverified",
    '"Business" WHERE "ownershipVerifiedAt" IS NULL',
  );
  await check(
    "UserStationAccess.crossBusiness",
    `"UserStationAccess" a JOIN "User" u ON u.id=a."userId"
    JOIN "Station" s ON s.id=a."stationId" WHERE s."businessId" IS DISTINCT FROM u."businessId"`,
  );
  await check(
    "CertificateAlertSchedule.station",
    `"CertificateAlertSchedule" a WHERE a."stationId" IS NOT NULL
    AND NOT EXISTS (SELECT FROM "Station" s WHERE s.id=a."stationId" AND s."businessId"=a."businessId" AND s."certificatePortal")`,
  );
  await check(
    "StationRecord.currentRevision",
    `"StationRecord" r WHERE r."currentRevisionId" IS NOT NULL
    AND NOT EXISTS (SELECT FROM "StationRevision" v WHERE v.id=r."currentRevisionId" AND v."recordId"=r.id)`,
  );
  await check(
    "StationInspectionEvidence.revision",
    `"StationInspectionEvidence" e JOIN "StationRevision" r ON r.id=e."revisionId"
    WHERE r."recordId"<>e."recordId"`,
  );
  await check(
    "InspectionHistoryWindow.import",
    `"InspectionHistoryWindow" w WHERE w."importId" IS NOT NULL AND
      NOT EXISTS (SELECT FROM "StationImport" i WHERE i.id=w."importId" AND
        i."stationHash"=w."stationHash" AND i."businessId"=w."businessId")`,
  );
  await check(
    "InspectionHistoryRow.review",
    `"InspectionHistoryRow" h JOIN "InspectionHistoryWindow" w ON h."windowId"=w.id
    WHERE NOT w.superseded AND (h.status IN ('UNRESOLVED','REJECTED') OR h."identityReview"
      OR (h.status IN ('IMPORTED','DUPLICATE') AND h."recordId" IS NULL))`,
  );
  await check(
    "InspectionHistoryWindow.review",
    `"InspectionHistoryWindow" WHERE NOT superseded AND
      (unresolved>0 OR rejected>0 OR "identityReview">0 OR status='PARTIAL')`,
  );
  await check(
    "InspectionHistoryRow.record",
    `"InspectionHistoryRow" h JOIN "InspectionHistoryWindow" w ON h."windowId"=w.id
      WHERE h."recordId" IS NOT NULL AND NOT EXISTS (SELECT FROM "StationRecord" r
        WHERE r.id=h."recordId" AND r."businessId"=h."businessId" AND r."stationHash"=w."stationHash")`,
  );
  await check(
    "CertificateStock.station",
    `"CertificateStock" c WHERE (SELECT count(*) FROM "Station" s
      WHERE s."businessId"=c."businessId" AND s."certificatePortal")<>1`,
  );
  await check(
    "ChemicalSensorEvent.station",
    `"ChemicalSensorEvent" e JOIN "ChemicalSensor" s ON s.id=e."sensorId"
      WHERE e."stationId" IS DISTINCT FROM s."stationId"`,
  );
  await check(
    "InspectionHistoryWindow.scope",
    `"InspectionHistoryWindow" w JOIN "InspectionHistoryJob" j ON j.id=w."jobId"
    WHERE NOT (w."stationHash"=ANY(j."stationHashes"))`,
  );
  await check(
    "DealerInvoiceLine.dealership",
    `"DealerInvoiceLine" l JOIN "DealerService" s ON s.id=l."serviceId"
    JOIN "DealerInvoice" i ON i.id=l."invoiceId" WHERE s."dealershipId"<>i."dealershipId"`,
  );
  await check(
    "DealerPayment.reversal",
    `"DealerPayment" p JOIN "DealerPayment" r ON r.id=p."reversesId"
    WHERE p."invoiceId"<>r."invoiceId" OR p."amountCents"::bigint + r."amountCents"<>0`,
  );
}
