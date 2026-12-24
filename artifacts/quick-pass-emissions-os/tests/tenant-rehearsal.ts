import { verifyTransactionPool } from "./transaction-pool";
import { execFile } from "node:child_process";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Snapshot } from "../scripts/preservation/snapshot";
import { compare } from "../scripts/preservation/compare";
import { installGcafPolicies } from "../review/gcaf-role";
import { rehearseGcaf } from "./gcaf-design/postgres";
import { Client } from "pg";
import { expect } from "vitest";
import { PrismaClient } from "@prisma/client";
import { migrateIsolatedClone } from "../review/tenant-boundaries";
import { tenantClient } from "../src/lib/tenancy/runtime";
import { runInScope, type TenantScope } from "../src/lib/tenancy/context";

const migration = "202612220001_tenant_keys";
export async function deployFixtureMigrations(
  url: string,
  previous?: string,
  includeKeys = false,
  includeConnections = false,
  includeRetrieval = false,
  includeIdentity = false,
  includeOperations = false,
  includeConfiguration = false,
  includeOnboarding = false,
  includeBilling = false,
  includePlatform = false,
  includeIntegrations = false,
) {
  const fixture = new URL(url);
  if (
    process.env.NODE_ENV !== "test" ||
    fixture.hostname !== "127.0.0.1" ||
    !/^\/drill_[a-f0-9]{32}_test$/.test(fixture.pathname) ||
    fixture.search ||
    process.env.REPLIT_DEPLOYMENT
  )
    throw Error("Disposable clone required");
  if (previous)
    await cp("prisma", join(previous, "prisma"), {
      recursive: true,
      filter: (src) =>
        (includeKeys || !src.endsWith(migration)) &&
        (includeConnections ||
          !src.endsWith("202612230001_gcaf_connections")) &&
        (includeRetrieval || !src.endsWith("202612230002_gcaf_retrieval")) &&
        (includeIdentity || !src.endsWith("202612230003_workspace_identity")) &&
        (includeOperations ||
          !src.endsWith("202612230004_operational_authority")) &&
        (includeConfiguration || !src.endsWith("202612230005_configuration")) &&
        (includeOnboarding ||
          !src.endsWith("202612230006_workspace_onboarding")) &&
        (includeBilling || !src.endsWith("202612230007_subscription")) &&
        (includePlatform || !src.endsWith("202612230008_platform")) &&
        (includeIntegrations || !src.endsWith("202612230009_integrations")) &&
        !src.endsWith("202612230010_hardening"),
    });
  const schema = join(previous ?? process.cwd(), "prisma", "schema.prisma");
  await promisify(execFile)(
    process.execPath,
    [
      require.resolve("prisma/build/index.js"),
      "migrate",
      "deploy",
      "--schema",
      schema,
    ],
    { env: { ...process.env, DATABASE_URL: url } },
  );
}

// Preserve the generic comparator's fail-closed schema check. Verify precisely the
// expected replacements separately and require every content check to pass.
export function checkKeyUpgrade(before: Snapshot, after: Snapshot) {
  const keys: Record<string, string[][]> = {
    Notification: [["key"]],
    AutomationDelivery: [["key"]],
    ActionReminder: [["key"]],
    GmailInboxAnnotation: [["accountEmail", "messageId"]],
    DailyEmission: [["sourceRef"]],
    DealerVirRecord: [["reportKey"], ["sourceKey"], ["testKey"]],
  };
  expect(compare(before, after, "migration-check").sort()).toEqual(
    Object.keys(keys)
      .map((k) => k + ".schema")
      .sort(),
  );
  expect(
    Object.keys(after.ledger).filter((k) => k.startsWith(migration + ".")),
  ).toHaveLength(1);
  for (const [name, sets] of Object.entries(keys)) {
    const old = before.tables[name],
      next = after.tables[name];
    expect(next.columns).toEqual(old.columns);
    expect(next.primary).toEqual(old.primary);
    const index = (cols: string[]) =>
      'CREATE UNIQUE INDEX "' +
      name +
      "_" +
      cols.join("_") +
      '_key" ON public."' +
      name +
      '" USING btree (' +
      cols.map((c) => (/[A-Z]/.test(c) ? '"' + c + '"' : c)).join(", ") +
      ")";
    const removed = sets.map(index);
    if (name === "ActionReminder" || name === "AutomationDelivery")
      removed.push("UNIQUE (key)");
    expect(
      old.constraints.filter((c) => !next.constraints.includes(c)).sort(),
    ).toEqual(removed.sort());
    expect(
      next.constraints.filter((c) => !old.constraints.includes(c)).sort(),
    ).toEqual(sets.map((cols) => index(["businessId", ...cols])).sort());
  }
}
export async function rehearseBoundaries(
  url: string,
  pin: string,
  stationHash: string,
  reconcile: () => Promise<void>,
) {
  const fixture = new URL(url);
  if (
    process.env.NODE_ENV !== "test" ||
    fixture.hostname !== "127.0.0.1" ||
    !/^\/drill_[a-f0-9]{32}_test$/.test(fixture.pathname) ||
    fixture.search ||
    process.env.REPLIT_DEPLOYMENT
  )
    throw Error("Disposable clone required");
  const db = new Client({ connectionString: url });
  await db.connect();
  const pool = new PrismaClient({ datasourceUrl: url + "?connection_limit=1" });
  const login = new URL(url);
  login.username = "qp_app";
  if (!process.env.QP_FIXTURE_APP_PASSWORD)
    throw Error("Set the isolated qp_app test password");
  login.password = process.env.QP_FIXTURE_APP_PASSWORD;
  login.searchParams.set("connection_limit", "1");
  const restrictedPool = new PrismaClient({ datasourceUrl: login.href });
  try {
    await expect(migrateIsolatedClone(db, "wrong")).rejects.toThrow(
      /Unverified clone/,
    );
    // Reproduce all five Phase 1 gaps on this copy before the pinned repair.
    for (const table of ["Account", "Event", "InvoicePause", "Mail", "Policy"])
      await db.query(
        'DROP TRIGGER business_scope_guard ON "DealerCollection' + table + '"',
      );
    expect(await migrateIsolatedClone(db, pin)).toEqual({
      owned: 160,
      nullable: 131,
    });
    await installGcafPolicies(db, url);
    await reconcile();
    console.info(
      "Verified 160 tenant guards, 131 owner checks and recovery reconciliation.",
    );
    const station = await pool.station.findFirstOrThrow({
      where: { stationHash },
    });
    const owner = await pool.user.findFirstOrThrow({
      where: { role: "OWNER" },
    });
    const other = await pool.business.create({
      data: { name: "Independent", slug: "independent" },
    });
    const foreign = await pool.station.create({
      data: { businessId: other.id, name: "Other", stationHash: "other" },
    });
    await expect(
      pool.userStationAccess.create({
        data: { userId: owner.id, stationId: foreign.id },
      }),
    ).rejects.toThrow(/Invalid station grant/);
    await expect(
      pool.station.update({
        where: { id: station.id },
        data: { stationHash: "replacement" },
      }),
    ).rejects.toThrow(/Station identity/);
    await expect(
      pool.stationRecord.create({
        data: { businessId: "quick-pass", stationHash: "other" },
      }),
    ).rejects.toThrow(/Invalid station ownership/);
    await expect(
      pool.business.update({
        where: { id: other.id },
        data: { environmentIntegrations: true },
      }),
    ).rejects.toThrow();
    await expect(
      pool.auditLog.create({
        data: { action: "test", entityId: "fixture", details: {} },
      }),
    ).rejects.toThrow();
    expect(
      await restrictedPool.$queryRawUnsafe("SELECT current_user AS role"),
    ).toEqual([{ role: "qp_app" }]);
    await expect(restrictedPool.dealerInvoice.count()).rejects.toThrow();
    const client = tenantClient(restrictedPool, true);
    const sibling = await pool.station.create({
      data: {
        businessId: "quick-pass",
        name: "Sibling",
        stationHash: "sibling",
      },
    });
    const record = await pool.stationRecord.findFirstOrThrow({
      where: { stationHash },
    });
    const siblingRecord = await pool.stationRecord.create({
      data: { businessId: "quick-pass", stationHash: sibling.stationHash },
    });
    await expect(
      pool.stationRecord.update({
        where: { id: siblingRecord.id },
        data: { currentRevisionId: record.currentRevisionId },
      }),
    ).rejects.toThrow(/Invalid current station revision/);

    const scope: TenantScope = {
      businessId: "quick-pass",
      businessName: "Fixture",
      userId: owner.id,
      owner: true,
      stationHashes: [stationHash],
      businessStationHashes: [stationHash],
      activeStationHash: stationHash,
      activeStationId: station.id,
      environmentIntegrations: true,
      businessWideAccess: true,
      certificateAccess: true,
      source: "request",
    };
    const all = () =>
      client.$queryRawUnsafe<{ id: string }[]>(
        'SELECT id FROM "DealerInvoice"',
      );
    await runInScope(scope, async () => {
      expect(await all()).toHaveLength(1);
      expect(await client.dealerInvoice.count()).toBe(1);
      await client.$transaction(async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        expect(await tx.stationRecord.count()).toBe(1);
        expect(await tx.certificateStock.count()).toBe(1);
        expect(await tx.payrollLine.count()).toBe(1);
        expect(await tx.stationInspectionEvidence.count()).toBe(1);
      });
      await expect(
        client.$executeRawUnsafe(
          'UPDATE "Station" SET "businessId"=$1',
          other.id,
        ),
      ).rejects.toThrow();
      await expect(
        client.$executeRawUnsafe(
          'INSERT INTO "StationRecord" (id,"businessId","stationHash") VALUES ($1,$2,$3)',
          "mismatch",
          other.id,
          "other",
        ),
      ).rejects.toThrow();
      await expect(
        client.$transaction(async (tx) => {
          await tx.$executeRawUnsafe("SET LOCAL app.tenancy_backfill='on'");
          return tx.stationRecord.create({ data: { stationHash } });
        }),
      ).rejects.toThrow();
      await client.auditLog.create({
        data: { action: "TEST", entityId: "probe", details: {} },
      });
    });
    await runInScope(
      {
        ...scope,
        owner: false,
        restrictedStations: true,
        businessWideAccess: false,
        certificateAccess: false,
        activeStationHash: null,
        activeStationId: null,
        stationHashes: [],
      },
      async () => {
        expect(await all()).toHaveLength(0);
        await expect(
          client.$executeRawUnsafe(
            'UPDATE "User" SET "allStations"=NOT "allStations" WHERE id=$1',
            owner.id,
          ),
        ).rejects.toThrow(/management access/);
        for (const table of [
          "StationRecord",
          "StationInspectionEvidence",
          "CertificateStock",
          "PayrollLine",
          "DealerPayment",
        ])
          expect(
            await client.$queryRawUnsafe('SELECT * FROM "' + table + '"'),
          ).toHaveLength(0);
      },
    );
    await runInScope(
      { ...scope, owner: false, restrictedStations: true },
      async () => {
        expect(
          await client.$queryRawUnsafe('SELECT id FROM "StationRecord"'),
        ).toEqual([{ id: record.id }]);
        expect(
          await client.$queryRawUnsafe('SELECT id FROM "Station"'),
        ).toEqual([{ id: station.id }]);
        await expect(
          client.$executeRawUnsafe(
            'INSERT INTO "StationRecord" (id,"businessId","stationHash") VALUES ($1,$2,$3)',
            "hidden",
            "quick-pass",
            sibling.stationHash,
          ),
        ).rejects.toThrow();
      },
    );
    await runInScope(
      {
        ...scope,
        owner: false,
        businessId: other.id,
        activeStationId: foreign.id,
        activeStationHash: "other",
        stationHashes: ["other"],
        businessStationHashes: ["other"],
        environmentIntegrations: false,
        userId: null,
        source: "job",
      },
      async () => {
        expect(await all()).toHaveLength(0);
        expect(
          await client.$queryRawUnsafe('SELECT * FROM "SharedGcafCredential"'),
        ).toHaveLength(0);
        expect(
          await client.$queryRawUnsafe('SELECT * FROM "PersonalNoteImage"'),
        ).toHaveLength(0);
        await expect(
          client.$queryRawUnsafe('SELECT password FROM "Account"'),
        ).rejects.toThrow();
      },
    );
    await verifyTransactionPool(login, scope, foreign);
    await rehearseGcaf(db, pin, pool, client, scope);
    // This reused pool connects as the actual Phase 2 application login.
    await runInScope(scope, async () => {
      for (const table of [
        "GcafCredentialVersion",
        "GcafProviderPermit",
        "GcafStationAuthority",
        "GcafConnection",
        "GcafConnectionEvent",
        "GcafWork",
        "GcafWorkEvent",
        "GcafVisit",
        "GcafReport",
        "GcafSchedule",
        "GcafManualApproval",
      ])
        await expect(
          client.$queryRawUnsafe('SELECT * FROM "' + table + '"'),
        ).rejects.toThrow(/permission denied/);
      expect(
        await client.$queryRawUnsafe('SELECT * FROM "GcafStationGrant"'),
      ).toEqual([]);
      await expect(
        client.$executeRawUnsafe("SET LOCAL ROLE qp_gcaf"),
      ).rejects.toThrow(/permission denied/);
    });
    await restrictedPool.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL ROLE qp_tenant");
      expect(
        await tx.$queryRawUnsafe('SELECT id FROM "DealerInvoice"'),
      ).toEqual([]);
    });
  } finally {
    await db.end();
    await restrictedPool.$disconnect();
    await pool.$disconnect();
  }
}
