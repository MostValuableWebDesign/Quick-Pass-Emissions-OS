import type { PrismaClient } from "@prisma/client";
import { environmentStationHash } from "./scope";
import { STATION_MODELS } from "./extension";
import { installBusinessGuard, type GuardStatus } from "./guard";

/** Fixed identity so the backfill is repeatable in every environment. */
export const QUICK_PASS_BUSINESS_ID = "quick-pass";
export const QUICK_PASS_STATION_ID = "quick-pass-station";

export type BackfillReport = {
  businessCreated: boolean;
  stationCreated: boolean;
  stationIssue: string | null;
  singleTenant: boolean;
  assigned: Record<string, number>;
  usersGrantedAllStations: number;
  /** Rows still without a business; never guessed once other businesses exist. */
  unassigned: Record<string, number>;
  /** Child rows whose business differs from the row they reference. */
  crossBusinessReferences: Record<string, number>;
  /** Station-level rows whose station hash is not a station of the same business. */
  unverifiedStationRows: Record<string, number>;
  /** Database guard after (re)installation; Publish does not copy triggers. */
  guard: GuardStatus | null;
  /** Ownership is verified only when nothing above needs attention. */
  ownershipVerified: boolean;
};

const quote = (identifier: string) => `"${identifier.replaceAll('"', '""')}"`;

async function tenantTables(client: PrismaClient) {
  const rows = await client.$queryRaw<{ table_name: string }[]>`
    SELECT table_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND column_name = 'businessId'
      AND table_name NOT IN ('Business', 'Station')
    ORDER BY table_name`;
  return rows.map((r) => r.table_name);
}

/**
 * Assign existing (pre-workspace) records to the Quick Pass workspace. Safe to rerun:
 * it never changes IDs, amounts or files, only fills `businessId` where it is still empty, and
 * only while Quick Pass is the sole business. Once another business exists, empty rows are
 * reported as unverifiable instead of being guessed.
 */
export async function backfillBusinessWorkspaces(
  client: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
  { assignLegacy = true } = {},
): Promise<BackfillReport> {
  const report: BackfillReport = {
    businessCreated: false,
    stationCreated: false,
    stationIssue: null,
    singleTenant: true,
    assigned: {},
    usersGrantedAllStations: 0,
    unassigned: {},
    crossBusinessReferences: {},
    unverifiedStationRows: {},
    guard: null,
    ownershipVerified: false,
  };
  const existing = await client.business.findUnique({ where: { id: QUICK_PASS_BUSINESS_ID } });
  if (!existing) {
    await client.business.create({
      data: {
        id: QUICK_PASS_BUSINESS_ID,
        name: "Quick Pass",
        slug: "quick-pass",
        invoicePrefix: "QP",
        environmentIntegrations: true,
      },
    });
    report.businessCreated = true;
  }
  const hash = environmentStationHash();
  if (!hash)
    report.stationIssue = "GA_STATION_ID is not configured; no Quick Pass station created.";
  else {
    const station = await client.station.findUnique({ where: { stationHash: hash } });
    if (!station) {
      const byId = await client.station.findUnique({ where: { id: QUICK_PASS_STATION_ID } });
      if (byId)
        report.stationIssue =
          "The Quick Pass station exists with a different station portal ID; it was not changed.";
      else {
        await client.station.create({
          data: {
            id: QUICK_PASS_STATION_ID,
            businessId: QUICK_PASS_BUSINESS_ID,
            name: "Quick Pass",
            stationHash: hash,
            certificatePortal: true,
          },
        });
        report.stationCreated = true;
      }
    } else if (station.businessId !== QUICK_PASS_BUSINESS_ID)
      report.stationIssue = "The configured station belongs to another business; it was not moved.";
    else if (!station.certificatePortal) {
      const otherCertificateStation = await client.station.findFirst({
        where: { businessId: QUICK_PASS_BUSINESS_ID, certificatePortal: true },
        select: { id: true },
      });
      if (otherCertificateStation && otherCertificateStation.id !== station.id) {
        report.stationIssue =
          "The configured station conflicts with another GCAF certificate station; its designation was preserved.";
      } else {
        await client.station.update({
          where: { id: station.id },
          data: { certificatePortal: true },
        });
      }
    }
  }
  report.singleTenant =
    (await client.business.count({ where: { id: { not: QUICK_PASS_BUSINESS_ID } } })) === 0;

  const tables = ["User", ...(await tenantTables(client)).filter((t) => t !== "User")];
  for (const table of tables) {
    if (assignLegacy && report.singleTenant) {
      // Short per-table transactions keep the backfill from holding one long lock.
      const assigned = await client.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL app.tenancy_backfill = 'on'`);
          if (table === "User") {
            report.usersGrantedAllStations = await tx.$executeRawUnsafe(
              `UPDATE "User" SET "allStations" = true WHERE "businessId" IS NULL AND role IN ('OWNER', 'ADMIN')`,
            );
          }
          return tx.$executeRawUnsafe(
            `UPDATE ${quote(table)} SET "businessId" = $1 WHERE "businessId" IS NULL`,
            QUICK_PASS_BUSINESS_ID,
          );
        },
        { timeout: 120000, maxWait: 10000 },
      );
      if (assigned) report.assigned[table] = assigned;
    }
    const [left] = await client.$queryRawUnsafe<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM ${quote(table)} WHERE "businessId" IS NULL`,
    );
    if (left.count) report.unassigned[table] = left.count;
  }

  const fks = await client.$queryRaw<
    { child: string; col: string; parent: string; pcol: string }[]
  >`
    SELECT c.conrelid::regclass::text AS child, a.attname AS col,
           c.confrelid::regclass::text AS parent, fa.attname AS pcol
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    JOIN pg_attribute fa ON fa.attrelid = c.confrelid AND fa.attnum = c.confkey[1]
    JOIN pg_namespace n ON n.oid = (SELECT relnamespace FROM pg_class WHERE oid = c.conrelid)
    WHERE c.contype = 'f' AND cardinality(c.conkey) = 1 AND n.nspname = current_schema()
      AND a.attname <> 'businessId'
      AND EXISTS (SELECT 1 FROM pg_attribute b WHERE b.attrelid = c.conrelid AND b.attname = 'businessId' AND NOT b.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute b WHERE b.attrelid = c.confrelid AND b.attname = 'businessId' AND NOT b.attisdropped)`;
  for (const fk of fks) {
    const [row] = await client.$queryRawUnsafe<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM ${fk.child} ch JOIN ${fk.parent} p ON p.${quote(fk.pcol)} = ch.${quote(fk.col)}
       WHERE ch."businessId" IS DISTINCT FROM p."businessId"`,
    );
    if (row.count) report.crossBusinessReferences[`${fk.child}.${fk.col}`] = row.count;
  }
  for (const [model, kind] of Object.entries(STATION_MODELS)) {
    const column =
      kind === "hash"
        ? `t."stationHash" = s."stationHash"`
        : `s."stationHash" = ANY(t."stationHashes")`;
    const [row] = await client.$queryRawUnsafe<{ count: number }[]>(
      `SELECT count(*)::int AS count FROM ${quote(model)} t
       WHERE NOT EXISTS (SELECT 1 FROM "Station" s WHERE ${column} AND s."businessId" = t."businessId")
         ${kind === "hashes" ? `AND cardinality(t."stationHashes") > 0` : ""}`,
    );
    if (row.count) report.unverifiedStationRows[model] = row.count;
  }
  report.guard = await installBusinessGuard(client);
  report.ownershipVerified =
    !Object.keys(report.unassigned).length &&
    !Object.keys(report.crossBusinessReferences).length &&
    !Object.keys(report.unverifiedStationRows).length &&
    report.guard.functionInstalled &&
    report.guard.creationGate &&
    report.guard.guarded === report.guard.tables;
  // Record the result for every business; clear it when problems are found so no new
  // business can be added until they are resolved.
  await client.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL app.tenancy_backfill = 'on'`);
    if (report.ownershipVerified)
      await tx.$executeRawUnsafe(
        `UPDATE "Business" SET "ownershipVerifiedAt" = now() WHERE "ownershipVerifiedAt" IS NULL`,
      );
    else await tx.$executeRawUnsafe(`UPDATE "Business" SET "ownershipVerifiedAt" = NULL`);
  });
  void env;
  return report;
}

export function summarizeBackfill(report: BackfillReport) {
  const total = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
  return [
    `Quick Pass workspace ${report.businessCreated ? "created" : "already present"}.`,
    report.stationIssue ??
      `Quick Pass station ${report.stationCreated ? "created" : "already present"}.`,
    `Assigned ${total(report.assigned)} existing records across ${Object.keys(report.assigned).length} tables.`,
    `Records without a verified business: ${total(report.unassigned)}.`,
    `Cross-business references: ${total(report.crossBusinessReferences)}.`,
    `Station records without a verified station: ${total(report.unverifiedStationRows)}.`,
    report.guard
      ? `Database guard on ${report.guard.guarded} of ${report.guard.tables} tables; new-business gate ${report.guard.creationGate ? "installed" : "missing"}.`
      : "Database guard was not checked.",
    report.ownershipVerified
      ? "Record ownership verified. Additional businesses may be added."
      : "Record ownership NOT verified. Adding another business stays blocked until this is resolved.",
  ].join("\n");
}
