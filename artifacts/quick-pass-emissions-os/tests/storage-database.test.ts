import { PrismaClient } from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { backupDatabase, migrateDatabase, restoreDatabase } from "../src/lib/database-maintenance";
import { checkStorage } from "../src/lib/storage";

const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith("_test"))
    throw new Error("Storage fixtures require an isolated _test database.");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

(enabled ? describe : describe.skip)("Durable PostgreSQL storage and recovery", () => {
  let db: PrismaClient;
  let restored: PrismaClient;
  let temporary: string;
  let ownerId: string;
  let status: typeof import("../src/modules/storage/service").storageStatus;
  const restoreName = `quick_pass_restore_${randomUUID().replaceAll("-", "")}_test`;
  let created = false;
  const sourceName = `quick_pass_storage_${randomUUID().replaceAll("-", "")}_test`;
  let sourceCreated = false;
  let cluster: PrismaClient;
  let env: NodeJS.ProcessEnv;

  async function snapshot(client: PrismaClient) {
    const tables = await client.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
    `;
    const result: Record<string, Record<string, unknown>[]> = {};
    for (const { tablename } of tables) {
      const quoted = tablename.replaceAll('"', '""');
      const [row] = await client.$queryRawUnsafe<{ data: Record<string, unknown>[] }[]>(
        `SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text), '[]'::jsonb) AS data FROM "${quoted}" t`,
      );
      result[tablename] = row.data;
    }
    return result;
  }

  function changedFields(
    before: Awaited<ReturnType<typeof snapshot>>,
    after: Awaited<ReturnType<typeof snapshot>>,
  ) {
    return Object.keys({ ...before, ...after }).flatMap((table) => {
      const key = (row: Record<string, unknown>) => String(row.id ?? JSON.stringify(row));
      const oldRows = new Map((before[table] ?? []).map((r) => [key(r), r]));
      const newRows = new Map((after[table] ?? []).map((r) => [key(r), r]));
      const fields = new Set<string>();
      for (const id of new Set([...oldRows.keys(), ...newRows.keys()])) {
        const a = oldRows.get(id) ?? {};
        const b = newRows.get(id) ?? {};
        for (const field of Object.keys({ ...a, ...b }))
          if (JSON.stringify(a[field]) !== JSON.stringify(b[field])) fields.add(field);
      }
      return fields.size ? [{ table, fields: [...fields].sort() }] : [];
    });
  }

  async function timed<T>(stage: string, work: () => Promise<T>) {
    const start = performance.now();
    try {
      return await work();
    } finally {
      process.stdout.write(
        `Storage stage: ${stage} (${Math.round(performance.now() - start)}ms)\n`,
      );
    }
  }

  // Compare every table (including frozen snapshots, credentials, history and migration
  // metadata), but expose only a digest if an assertion fails.
  async function digest(client: PrismaClient) {
    const tables = await client.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
    `;
    const hash = createHash("sha256");
    for (const { tablename } of tables) {
      const quoted = tablename.replaceAll('"', '""');
      const [row] = await client.$queryRawUnsafe<{ data: string }[]>(
        `SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text), '[]'::jsonb)::text AS data FROM "${quoted}" t`,
      );
      hash.update(tablename).update(row.data);
    }
    return hash.digest("hex");
  }

  beforeAll(async () => {
    // The stale-station case deliberately clears the ownership verification gate.
    // Keep it off the shared test DB so it cannot affect subsequent onboarding.
    const source = new URL(process.env.TEST_DATABASE_URL!);
    cluster = new PrismaClient({ datasourceUrl: source.toString() });
    await cluster.$executeRawUnsafe(`CREATE DATABASE "${sourceName}"`);
    sourceCreated = true;
    source.pathname = "/" + sourceName;
    vi.stubEnv("DATABASE_URL", source.toString());
    vi.stubEnv("TEST_DATABASE_URL", source.toString());
    const initial = new PrismaClient({ datasourceUrl: source.toString() });
    try {
      await migrateDatabase(initial, process.env);
    } finally {
      await initial.$disconnect();
    }
    const { tenantClient } = await import("../src/lib/tenancy/runtime");
    db = tenantClient(new PrismaClient({ datasourceUrl: source.toString() }), false);
    vi.doMock("@/lib/db", () => ({ db }));
    const [target] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    expect(target.name).toBe(sourceName);
    status = (await import("../src/modules/storage/service")).storageStatus;
    temporary = await mkdtemp(path.join(os.tmpdir(), "quick-pass-storage-"));
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.pathname = `/${restoreName}`;
    env = {
      ...process.env,
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      RESTORE_DATABASE_URL: url.toString(),
      DATA_BACKUP_DIR: temporary,
      EXPECTED_DATABASE_ID: "",
    };
    await db.$executeRawUnsafe(`CREATE DATABASE "${restoreName}"`);
    created = true;
    restored = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    const owner = await db.user.create({
      data: { name: "Storage fixture owner", email: `${randomUUID()}@example.test`, role: "OWNER" },
    });
    ownerId = owner.id;
    await db.employee.create({
      data: { userId: ownerId, managerNotes: "Retained storage fixture" },
    });
    await db.auditLog.create({
      data: { actorId: ownerId, entityId: ownerId, action: "STORAGE_FIXTURE", details: {} },
    });
  }, 60000);

  afterAll(async () => {
    await restored?.$disconnect();
    if (created) await db.$executeRawUnsafe(`DROP DATABASE "${restoreName}"`);
    if (temporary) await rm(temporary, { recursive: true, force: true });
    await db?.$disconnect();
    vi.doUnmock("@/lib/db");
    vi.unstubAllEnvs();
    if (sourceCreated) await cluster.$executeRawUnsafe(`DROP DATABASE "${sourceName}"`);
    await cluster?.$disconnect();
  });

  it("only clears stale ownership verification when a fixture station is unregistered", async () => {
    const stationHash = createHash("sha256").update(randomUUID()).digest("hex");
    const row = await db.stationAuthorization.create({
      data: { stationHash, expiresOn: "2027-06-30" },
    });
    try {
      // Model the full-suite state: verification was recorded before a later fixture
      // introduced station data that cannot be matched to a registered station.
      await db.$executeRaw`UPDATE "Business" SET "ownershipVerifiedAt" = CURRENT_TIMESTAMP WHERE id = 'quick-pass'`;
      const before = await snapshot(db);
      const oldDigest = await digest(db);
      expect(await digest(db)).toBe(oldDigest);
      await migrateDatabase(db, env);
      const after = await snapshot(db);
      const differences = changedFields(before, after);
      process.stdout.write(`Stale verification changed fields: ${JSON.stringify(differences)}\n`);
      expect(differences).toEqual([{ table: "Business", fields: ["ownershipVerifiedAt"] }]);
      expect(after.Business.find((b) => b.id === "quick-pass")?.ownershipVerifiedAt).toBeNull();
      expect(await digest(db)).not.toBe(oldDigest);
      // Restoring only the explicitly expected verification field must reproduce the
      // entire original snapshot. No business records, timestamps or migration rows are ignored.
      after.Business = after.Business.map((b) => ({
        ...b,
        ownershipVerifiedAt: before.Business.find((old) => old.id === b.id)?.ownershipVerifiedAt,
      }));
      expect(changedFields(before, after)).toEqual([]);
    } finally {
      await db.stationAuthorization.delete({ where: { id: row.id } });
    }
  });

  it("retains identity and all rows through repeat migrations and a new connection", async () => {
    // Reconcile ownership once before defining a no-op baseline. Earlier files can leave
    // unregistered station fixtures; clearing their stale verification is intentional.
    await migrateDatabase(db, env);
    const before = await digest(db);
    const beforeRows = await snapshot(db);
    expect(await digest(db)).toBe(before);
    const store = await checkStorage(db, undefined);
    await migrateDatabase(db, { ...env, EXPECTED_DATABASE_ID: store!.instanceId });
    const fresh = new PrismaClient({ datasourceUrl: env.DATABASE_URL });
    try {
      expect((await checkStorage(fresh, store!.instanceId))?.instanceId).toBe(store!.instanceId);
      const differences = changedFields(beforeRows, await snapshot(fresh));
      process.stdout.write(`Repeat migration changed fields: ${JSON.stringify(differences)}\n`);
      expect(differences).toEqual([]);
      expect(await digest(fresh)).toBe(before);
    } finally {
      await fresh.$disconnect();
    }
  });

  it("blocks the wrong database pin before applying migrations or changing data", async () => {
    const before = await digest(db);
    await expect(
      migrateDatabase(db, { ...env, EXPECTED_DATABASE_ID: randomUUID() }),
    ).rejects.toThrow("Storage identity does not match");
    expect(await digest(db)).toBe(before);
    await expect(checkStorage(restored, randomUUID(), true)).rejects.toThrow(
      "Storage identity is missing",
    );
    expect(await checkStorage(restored, undefined, true)).toBeNull();
  });

  it("rechecks owner role and activation before exposing storage counts", async () => {
    expect((await status(ownerId)).auditEntries).toBeGreaterThan(0);
    for (const role of ["ADMIN", "BOOKKEEPER", "EMPLOYEE"] as const) {
      await db.user.update({ where: { id: ownerId }, data: { role } });
      await expect(status(ownerId)).rejects.toThrow("Only an active owner");
    }
    await db.user.update({ where: { id: ownerId }, data: { role: "OWNER", active: false } });
    await expect(status(ownerId)).rejects.toThrow("Only an active owner");
    await db.user.update({ where: { id: ownerId }, data: { active: true } });
  });

  // This is an entire release deployment (all historical migrations), failed-backup
  // rehearsal, successful backup+upgrade and no-op rerun, not one database call.
  // Bound the baseline CLI separately and give this integration scenario its own budget;
  // keep the ordinary 30-second limit for the other storage checks.
  it("backs up an existing release before upgrading and stops the upgrade if its backup fails", async () => {
    const start = performance.now();
    const name = `quick_pass_upgrade_${randomUUID().replaceAll("-", "")}_test`;
    const url = new URL(env.DATABASE_URL!);
    url.pathname = `/${name}`;
    const baseline = path.join(temporary, "baseline");
    await mkdir(path.join(baseline, "migrations"), { recursive: true });
    await cp("prisma/schema.prisma", path.join(baseline, "schema.prisma"));
    for (const migration of await readdir("prisma/migrations")) {
      if (migration !== "202610100007_durable_storage")
        await cp(
          path.join("prisma/migrations", migration),
          path.join(baseline, "migrations", migration),
          { recursive: true },
        );
    }
    const upgradeEnv = {
      ...env,
      DATABASE_URL: url.toString(),
      DATA_BACKUP_DIR: path.join(temporary, "upgrade-backups"),
    };
    await db.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
    const client = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    try {
      const require = createRequire(path.join(process.cwd(), "package.json"));
      const migration = spawnSync(
        process.execPath,
        [
          require.resolve("prisma/build/index.js"),
          "migrate",
          "deploy",
          "--schema",
          path.join(baseline, "schema.prisma"),
        ],
        { env: upgradeEnv, stdio: "ignore", timeout: 60000 },
      );
      process.stdout.write(
        `Storage stage: baseline schema (${Math.round(performance.now() - start)}ms)\n`,
      );
      expect(migration.error).toBeUndefined();
      expect(migration.status).toBe(0);
      // Records in a workspace-era release always belong to a business.
      const businessId = "quick-pass";
      await client.business.create({
        data: { id: businessId, name: "Quick Pass", slug: businessId, invoicePrefix: "QP" },
      });
      const user = await client.user.create({
        data: {
          businessId,
          name: "Prior release fixture",
          email: `${randomUUID()}@example.test`,
          role: "OWNER",
          employee: { create: { businessId, managerNotes: "Retain original profile" } },
        },
        include: { employee: true },
      });
      await client.auditLog.create({
        data: {
          businessId,
          actorId: user.id,
          entityId: user.id,
          action: "UPGRADE_FIXTURE",
          details: { retained: true },
        },
      });
      await timed("reject missing backup tools", () =>
        expect(
          migrateDatabase(client, {
            ...upgradeEnv,
            PG_TOOLS_BIN: path.join(temporary, "missing-tools"),
          }),
        ).rejects.toThrow("Backup failed"),
      );
      expect(
        (
          await client.$queryRaw<
            { present: boolean }[]
          >`SELECT to_regclass('"DataStore"') IS NOT NULL AS present`
        )[0].present,
      ).toBe(false);
      expect(
        await client.user.findUnique({ where: { id: user.id }, include: { employee: true } }),
      ).toEqual(user);
      await timed("upgrade with backup", () => migrateDatabase(client, upgradeEnv));
      expect((await checkStorage(client, undefined))?.instanceId).toMatch(/^[0-9a-f-]{36}$/);
      expect(
        await client.user.findUnique({ where: { id: user.id }, include: { employee: true } }),
      ).toEqual(user);
      expect(await client.auditLog.count()).toBe(1);
      expect(await readdir(upgradeEnv.DATA_BACKUP_DIR)).toHaveLength(1);
      await timed("no-op upgrade", () => migrateDatabase(client, upgradeEnv));
      expect(await readdir(upgradeEnv.DATA_BACKUP_DIR)).toHaveLength(1);
    } finally {
      await client.$disconnect();
      await db.$executeRawUnsafe(`DROP DATABASE "${name}"`);
    }
    process.stdout.write(
      `Storage stage: complete upgrade scenario (${Math.round(performance.now() - start)}ms)\n`,
    );
  }, 120000);

  it("writes a private complete backup and restores all tables into a separate empty database", async () => {
    const before = await digest(db);
    const beforeRows = await snapshot(db);
    const file = await timed("pg_dump", () => backupDatabase(env.DATABASE_URL!, env));
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    await expect(
      restoreDatabase(file, { ...env, RESTORE_DATABASE_URL: env.DATABASE_URL }),
    ).rejects.toThrow("separate empty database");
    await timed("pg_restore", () => restoreDatabase(file, env));
    const restoredRows = await snapshot(restored);
    expect(changedFields(beforeRows, restoredRows)).toEqual([]);
    expect((await checkStorage(restored, undefined))?.instanceId).toBe(
      (await checkStorage(db, undefined))?.instanceId,
    );
    expect(
      await restored.employee.findFirst({
        where: { userId: ownerId },
        select: { managerNotes: true },
      }),
    ).toEqual({ managerNotes: "Retained storage fixture" });
    expect(
      await restored.auditLog.count({ where: { actorId: ownerId, action: "STORAGE_FIXTURE" } }),
    ).toBe(1);
    expect(await digest(restored)).toBe(before);
    expect(await digest(db)).toBe(before);
    await expect(restoreDatabase(file, env)).rejects.toThrow("not empty");
    expect(await digest(restored)).toBe(before);
    process.stdout.write(
      `Backup/restore verified: ${Object.keys(beforeRows).length} tables, ${Object.values(beforeRows).reduce((total, rows) => total + rows.length, 0)} rows; source and restored digests match; private archive mode 0600.\n`,
    );
  });

  it("cleans incomplete backups and rejects invalid archives without changing stored records", async () => {
    const before = await digest(db);
    await expect(
      backupDatabase(env.DATABASE_URL!, {
        ...env,
        PG_TOOLS_BIN: path.join(temporary, "missing-tools"),
      }),
    ).rejects.toThrow("Backup failed");
    expect((await readdir(temporary)).some((file) => file.endsWith(".partial"))).toBe(false);
    const invalid = path.join(temporary, "invalid.dump");
    await writeFile(invalid, "invalid", { mode: 0o600 });
    await expect(restoreDatabase(invalid, env)).rejects.toThrow("custom-format backup");
    expect(await digest(db)).toBe(before);
  });
});
