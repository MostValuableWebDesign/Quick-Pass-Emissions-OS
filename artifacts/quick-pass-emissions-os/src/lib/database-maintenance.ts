import { PrismaClient } from "@prisma/client";
import { inspectArchive } from "./archive-compatibility";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, mkdir, open, readdir, realpath, rename, rm, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { checkStorage, StorageError } from "./storage";

const require = createRequire(path.join(process.cwd(), "package.json"));

export function requireDevelopment(env: NodeJS.ProcessEnv) {
  if (env.NODE_ENV === "production" || env.REPLIT_DEPLOYMENT)
    throw new StorageError("Database changes are disabled in the published application.");
}

export function databaseUrl(value: string | undefined) {
  try {
    const url = new URL(value ?? "");
    if (!["postgres:", "postgresql:"].includes(url.protocol) || url.pathname.length < 2)
      throw new Error();
    return url;
  } catch {
    throw new StorageError("Configure a persistent PostgreSQL DATABASE_URL in server secrets.");
  }
}

// libpq rejects Prisma-only parameters. Keep credentials in the subprocess environment,
// never in its command line, output, manifests or source control.
export function postgresEnvironment(value: string, env: NodeJS.ProcessEnv) {
  const url = databaseUrl(value);
  // Do not pass source URLs, application keys or integration credentials to restore tools.
  const clean: NodeJS.ProcessEnv = { NODE_ENV: env.NODE_ENV, PATH: env.PATH, LANG: env.LANG };
  const connection: Record<string, string> = {
    PGHOST: url.searchParams.get("host") ?? url.hostname,
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
  };
  for (const [parameter, variable] of Object.entries({
    sslmode: "PGSSLMODE",
    sslcert: "PGSSLCERT",
    sslkey: "PGSSLKEY",
    sslrootcert: "PGSSLROOTCERT",
    sslcrl: "PGSSLCRL",
    connect_timeout: "PGCONNECT_TIMEOUT",
    application_name: "PGAPPNAME",
    options: "PGOPTIONS",
  })) {
    const value = url.searchParams.get(parameter);
    if (value) connection[variable] = value;
  }
  return { ...clean, ...connection };
}

async function run(command: string, args: string[], env: NodeJS.ProcessEnv, message: string) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: "ignore" });
    child.once("error", () => reject(new StorageError(message)));
    child.once("close", (code) => (code === 0 ? resolve() : reject(new StorageError(message))));
  });
}

function tool(name: string, env: NodeJS.ProcessEnv) {
  return env.PG_TOOLS_BIN ? path.join(env.PG_TOOLS_BIN, name) : name;
}

export async function backupDatabase(value: string, env: NodeJS.ProcessEnv, snapshot?: string) {
  if (snapshot !== undefined && !/^[a-f0-9]+-[a-f0-9]+-[0-9]+$/i.test(snapshot))
    throw new StorageError("Invalid exported PostgreSQL snapshot.");
  if (!env.DATA_BACKUP_DIR)
    throw new StorageError("Set DATA_BACKUP_DIR to private, persistent backup storage first.");
  function checkPath(directory: string) {
    for (const served of ["public", ".next"]) {
      const relative = path.relative(path.resolve(served), directory);
      if (relative === "" || (!relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)))
        throw new StorageError("Backups must be outside public and application build directories.");
    }
  }
  checkPath(path.resolve(env.DATA_BACKUP_DIR));
  await mkdir(env.DATA_BACKUP_DIR, { recursive: true, mode: 0o700 });
  const directory = await realpath(env.DATA_BACKUP_DIR);
  checkPath(directory);
  if ((await stat(directory)).mode & 0o077)
    throw new StorageError("Use a private backup directory accessible only to the operator.");
  const filename = `quick-pass-${new Date().toISOString().replaceAll(/[:.]/g, "-")}-${randomUUID()}.dump`;
  const destination = path.join(directory, filename);
  const partial = `${destination}.partial`;
  const handle = await open(partial, "wx", 0o600);
  await handle.close();
  try {
    await run(
      tool("pg_dump", env),
      [
        "--format=custom",
        "--no-owner",
        "--no-privileges",
        "--no-password",
        "--lock-wait-timeout=5000",
        ...(snapshot ? ["--snapshot", snapshot] : []),
        "--file",
        partial,
      ],
      postgresEnvironment(value, env),
      "Backup failed. Check connectivity, private backup storage and matching PostgreSQL client tools. Migration was not started.",
    );
    if ((await stat(partial)).size < 5) throw new StorageError("Backup archive is empty.");
    await inspectArchive(tool("pg_restore", env), partial, env);
    await chmod(partial, 0o600);
    const completed = await open(partial, "r+");
    try {
      await completed.sync();
    } finally {
      await completed.close();
    }
    await rename(partial, destination);
    return destination;
  } finally {
    await rm(partial, { force: true });
  }
}

// Only the private signed census contains archive metadata. The table of
// contents can contain sensitive identifiers and must never reach stdout.
export async function backupSnapshot(value: string, env: NodeJS.ProcessEnv, snapshot: string) {
  const file = await backupDatabase(value, env, snapshot);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return { name: path.basename(file), bytes: (await stat(file)).size, sha256: hash.digest("hex") };
}

export async function migrateDatabase(client: PrismaClient, env: NodeJS.ProcessEnv) {
  requireDevelopment(env);
  const value = env.DATABASE_URL!;
  databaseUrl(value);
  // When pinned, reject a new/incorrect database before applying any migrations.
  await checkStorage(client, env.EXPECTED_DATABASE_ID, true);
  const [history] = await client.$queryRaw<{ present: boolean }[]>`
    SELECT to_regclass('"_prisma_migrations"') IS NOT NULL AS present
  `;
  if (history?.present) {
    const [ledger] = await client.$queryRaw<{ unfinished: boolean }[]>`
      SELECT EXISTS (SELECT FROM "_prisma_migrations"
        WHERE finished_at IS NULL AND rolled_back_at IS NULL) AS unfinished
    `;
    if (ledger.unfinished)
      throw new StorageError("Unfinished migration. Reconcile ledger and schema on an isolated copy before retrying.");
  }
  const applied = history?.present
    ? await client.$queryRaw<{ migration_name: string }[]>`
        SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
      `
    : [];
  const pending = (
    await readdir(path.join(process.cwd(), "prisma/migrations"), { withFileTypes: true })
  )
    .filter((entry) => entry.isDirectory())
    .some((entry) => !applied.some((row) => row.migration_name === entry.name));
  const fixture = value === env.TEST_DATABASE_URL && databaseUrl(value).pathname.endsWith("_test");
  if (pending && !fixture && !applied.some((row) => row.migration_name === "202612160002_remove_rental_billing")) {
    const [legacy] = await client.$queryRaw<{ present: boolean }[]>`
      SELECT to_regclass('"RentalPayment"') IS NOT NULL OR to_regclass('"RentalCharge"') IS NOT NULL
        OR to_regclass('"BayRentalAgreement"') IS NOT NULL AS present
    `;
    if (legacy.present)
      throw new StorageError("Pending migration drops legacy rental tables. Stop for preservation review.");
  }
  if (pending && env.DATA_BACKUP_DIR) {
    await backupDatabase(value, env);
    console.log("Private database backup completed before migration.");
  }
  await run(
    process.execPath,
    [require.resolve("prisma/build/index.js"), "migrate", "deploy"],
    env,
    "Migration failed. Check database connectivity and migration status; do not reset the database.",
  );
  await checkStorage(client, env.EXPECTED_DATABASE_ID);
  console.log("Persistent storage verified.");
  // Only the isolated upgrade fixture simulates the historical automatic assignment.
  // A normal dev restart may report unresolved rows but must not change their owners.
  const { backfillBusinessWorkspaces, summarizeBackfill } = await import("./tenancy/backfill");
  console.log(summarizeBackfill(await backfillBusinessWorkspaces(client, env, { assignLegacy: fixture })));
}

export async function restoreDatabase(file: string, env: NodeJS.ProcessEnv) {
  requireDevelopment(env);
  const source = databaseUrl(env.DATABASE_URL);
  const target = databaseUrl(env.RESTORE_DATABASE_URL);
  if (
    source.hostname === target.hostname &&
    (source.port || "5432") === (target.port || "5432") &&
    source.pathname === target.pathname
  )
    throw new StorageError(
      "Restore must use a separate empty database, never the current database.",
    );
  // Only an isolated loopback server with a plain database name. No host overrides,
  // multi-host fallback, service names or connection strings in pg_restore --dbname.
  if (
    target.hostname !== "127.0.0.1" ||
    target.search ||
    !/^\/[a-z0-9_]+_(recovery|test)$/.test(target.pathname)
  )
    throw new StorageError("Use a separate empty local _recovery or _test database on 127.0.0.1.");
  const archive = path.resolve(file);
  const header = await open(archive, "r");
  try {
    const signature = Buffer.alloc(5);
    await header.read(signature, 0, 5, 0);
    if (signature.toString() !== "PGDMP")
      throw new StorageError("Select a PostgreSQL custom-format backup.");
    if (env.RESTORE_ARCHIVE_SHA256) {
      const hash = createHash("sha256");
      for await (const chunk of header.createReadStream({ start: 0, autoClose: false }))
        hash.update(chunk);
      if (hash.digest("hex") !== env.RESTORE_ARCHIVE_SHA256)
        throw new StorageError("Backup checksum mismatch. Restore was not started.");
    }
  } finally {
    await header.close();
  }
  const targetUrl = target.toString();
  const client = new PrismaClient({ datasources: { db: { url: targetUrl } } });
  try {
    const [objects] = await client.$queryRaw<{ count: bigint }[]>`
      SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema'
        AND c.relkind IN ('r', 'p', 'S', 'v', 'm', 'f')
    `;
    if (objects.count !== 0n)
      throw new StorageError("Restore target is not empty. Existing data was not changed.");
    const [server] = await client.$queryRaw<{ major: number }[]>`
      SELECT current_setting('server_version_num')::int / 10000 AS major
    `;
    await inspectArchive(tool("pg_restore", env), archive, env, server.major);
    await run(
      tool("pg_restore", env),
      [
        "--exit-on-error",
        "--single-transaction",
        "--no-owner",
        "--no-privileges",
        "--dbname",
        decodeURIComponent(target.pathname.slice(1)),
        archive,
      ],
      postgresEnvironment(targetUrl, env),
      "Restore failed and its transaction was rolled back. Check the backup and PostgreSQL client tools.",
    );
    if (env.EXPECTED_DATABASE_ID) await checkStorage(client, env.EXPECTED_DATABASE_ID);
  } finally {
    await client.$disconnect();
  }
}
