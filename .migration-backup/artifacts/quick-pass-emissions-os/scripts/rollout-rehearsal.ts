// Preview-only rehearsal of the production rollout: Publish → workspace setup → verification.
// Never imported by the app. Creates and removes only its own disposable database; production
// and the development database are never connected to.
//
//   pnpm exec tsx scripts/rollout-rehearsal.ts            (serves on the preview port; stop the
//                                                          managed web workflow first)
//   pnpm exec tsx scripts/rollout-rehearsal.ts --direct   (private local port instead)
//
// 1. Production-like start: apply only the migrations production has (through
//    PRODUCTION_LAST_MIGRATION) and add sentinel records (owner, manager, sent invoice).
// 2. Publish: apply the schema diff to the current Prisma schema the way Publish does — tables
//    and columns only, no functions or triggers, and no Prisma migration ledger entries.
// 3. Published startup check (`db:check`, the same step `start` runs).
// 4. Workspace setup: `db:tenancy-backfill`.
// 5. Verification: `workspace-rollout-verify.ts`, plus signed-in Dashboard and invoice PDF and the
//    public payment link of the existing invoice.
// 6. Failure drill: remove one guard trigger, show verification fails, rerun setup, show it passes.
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { isolatedDatabaseEnvironment } from "./e2e-safety.mjs";

const require = createRequire(import.meta.url);

/** Latest migration recorded in production (read-only check on 2026-12-06). */
const PRODUCTION_LAST_MIGRATION = "202611250001_presend_payment_authorization";

const results: { step: string; passed: boolean; detail: string }[] = [];
function record(step: string, passed: boolean, detail = "") {
  results.push({ step, passed, detail });
  console.log(`${passed ? "PASS" : "FAIL"} · ${step}${detail ? ` · ${detail}` : ""}`);
}

function exec(command: string, args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<{ code: number; output: string }>((resolve) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (c) => (output += c));
    child.stderr.on("data", (c) => (output += c));
    child.on("close", (code) =>
      resolve({ code: code ?? 1, output: output.replace(/postgres(?:ql)?:\/\/\S+/g, "[url]") }),
    );
  });
}
const prisma = (args: string[], env: NodeJS.ProcessEnv) =>
  exec(process.execPath, [require.resolve("prisma/build/index.js"), ...args], env);
const tsx = (script: string, args: string[], env: NodeJS.ProcessEnv) =>
  exec(process.execPath, ["--import", "tsx", script, ...args], env);
const lines = (output: string, pattern: RegExp) =>
  output
    .split("\n")
    .filter((l) => pattern.test(l))
    .map((l) => `    ${l.trim()}`)
    .join("\n");

/** Insert using only the columns that exist before Publish (the Prisma client knows newer ones). */
async function insert(client: PrismaClient, table: string, data: Record<string, unknown>) {
  const columns = await client.$queryRaw<
    { column_name: string; udt_name: string; is_nullable: string; column_default: string | null }[]
  >`SELECT column_name, udt_name, is_nullable, column_default FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = ${table}`;
  const row: Record<string, unknown> = { id: randomUUID(), ...data };
  for (const c of columns)
    if (c.is_nullable === "NO" && c.column_default === null && !(c.column_name in row))
      if (c.column_name === "updatedAt" || c.column_name === "createdAt")
        row[c.column_name] = new Date();
  const keys = Object.keys(row);
  const type = (k: string) => columns.find((c) => c.column_name === k)!.udt_name;
  await client.$executeRawUnsafe(
    `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${keys
      .map((k, i) => `$${i + 1}::"${type(k)}"`)
      .join(", ")})`,
    ...keys.map((k) => {
      const v = row[k];
      return v !== null && typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v;
    }),
  );
  return row.id as string;
}

async function portFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "0.0.0.0", () => probe.close(() => resolve(true)));
  });
}

async function main() {
  if (process.env.NODE_ENV === "production" || !process.env.DATABASE_URL)
    throw new Error("The rehearsal runs only in the development workspace.");
  const direct = process.argv.includes("--direct");
  const definition = await readFile(".replit-artifact/artifact.toml", "utf8");
  const port = direct
    ? await new Promise<number>((resolve) => {
        const probe = createServer().listen(0, "127.0.0.1", () => {
          const address = probe.address();
          probe.close(() => resolve(typeof address === "object" && address ? address.port : 0));
        });
      })
    : Number(definition.match(/localPort\s*=\s*(\d+)/)?.[1]);
  if (!port || (!direct && !process.env.REPLIT_DEV_DOMAIN))
    throw new Error("A Replit preview domain is required.");
  if (!(await portFree(port)))
    throw new Error("Stop the managed web workflow first so the rehearsal can serve the preview.");
  const baseURL = direct ? `http://127.0.0.1:${port}` : `https://${process.env.REPLIT_DEV_DOMAIN}`;

  const name = `quick_pass_verify_${randomUUID().replaceAll("-", "")}_test`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  const targetName = `quick_pass_verify_${randomUUID().replaceAll("-", "")}_test`;
  const target = new URL(process.env.DATABASE_URL);
  target.pathname = `/${targetName}`;
  const work = await mkdtemp(path.join(tmpdir(), "quick-pass-rehearsal-"));
  const originalTypes = await readFile("next-env.d.ts", "utf8");
  const originalConfig = await readFile("tsconfig.json", "utf8");
  const cache = `.next-workspace-check-${randomUUID()}`;
  const env: NodeJS.ProcessEnv = {
    ...isolatedDatabaseEnvironment(process.env, url.href),
    NODE_ENV: "development",
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    BETTER_AUTH_URL: baseURL,
    GA_DASHBOARD_USERNAME: "",
    GA_DASHBOARD_PASSWORD: "",
    // Same station identity the published app uses; only its hash is stored.
    GA_STATION_ID: process.env.GA_STATION_ID || "REHEARSAL_STATION",
    STRIPE_SECRET_KEY: "",
    E2E_NEXT_DIST_DIR: cache,
    PORT: String(port),
    BASE_PATH: "/",
  };
  const admin = new PrismaClient();
  let db: PrismaClient | undefined;
  let server: ChildProcess | undefined;
  let created = false;
  let targetCreated = false;
  try {
    await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
    created = true;

    // ── 1. Production-like starting point ────────────────────────────────────────────────
    console.log("\n1. Production-like database (migrations through production's latest)");
    const pre = path.join(work, "prisma");
    await mkdir(path.join(pre, "migrations"), { recursive: true });
    await cp("prisma/schema.prisma", path.join(pre, "schema.prisma"));
    await cp(
      "prisma/migrations/migration_lock.toml",
      path.join(pre, "migrations/migration_lock.toml"),
    );
    const names = (await readdir("prisma/migrations", { withFileTypes: true }))
      .filter((e) => e.isDirectory() && e.name <= PRODUCTION_LAST_MIGRATION)
      .map((e) => e.name);
    for (const m of names)
      await cp(`prisma/migrations/${m}`, path.join(pre, "migrations", m), { recursive: true });
    const deploy = await prisma(
      ["migrate", "deploy", "--schema", path.join(pre, "schema.prisma")],
      env,
    );
    record("Applied production's migrations", deploy.code === 0, `${names.length} migrations`);
    if (deploy.code) throw new Error("Could not build the production-like schema.");

    db = new PrismaClient({ datasourceUrl: url.href });
    const [noWorkspace] = await db.$queryRaw<{ missing: boolean }[]>`
      SELECT to_regclass('"Business"') IS NULL AS missing`;
    record("Starts without business workspaces, like production", noWorkspace.missing);

    // Sentinel records written with only pre-workspace columns.
    const password = randomBytes(24).toString("base64url");
    const hashed = await hashPassword(password);
    const users: Record<"owner" | "manager", { id: string; email: string }> = {} as never;
    for (const [key, role] of [
      ["owner", "OWNER"],
      ["manager", "ADMIN"],
    ] as const) {
      const email = `${key}-${randomUUID()}@example.test`;
      const userId = await insert(db, "User", {
        name: `Rehearsal ${key}`,
        email,
        role,
        emailVerified: true,
      });
      await insert(db, "Account", {
        accountId: userId,
        userId,
        providerId: "credential",
        password: hashed,
      });
      await insert(db, "Employee", { userId, demo: true });
      users[key] = { id: userId, email };
    }
    const dealer = {
      code: "REHEARSAL",
      name: "Rehearsal dealer",
      billingAddress: "Synthetic address",
    };
    const dealershipId = await insert(db, "Dealership", dealer);
    const token = `${randomUUID()}${randomUUID()}`;
    const invoice = {
      id: await insert(db, "DealerInvoice", {
        number: "QP-REHEARSAL-1",
        dealershipId,
        issueDate: "2026-11-20",
        dueDate: "2026-12-20",
        state: "SENT",
        sentDate: "2026-11-21",
        deliveryReference: "Rehearsal record only; no message sent",
        subtotalCents: 2500,
        taxBps: 0,
        taxCents: 0,
        totalCents: 2500,
        snapshot: { ...dealer, termsDays: 30, termsReference: "Rehearsal", contacts: [] },
        paymentAuthorizedBeforeSend: true,
        stripePaymentToken: token,
        notes: "Disposable rollout rehearsal",
        createdBy: users.owner.id,
        approvedBy: users.manager.id,
        approvedAt: new Date(),
      }),
    };
    record("Sentinel owner, manager and sent invoice created", true);
    await db.$disconnect();
    db = undefined;

    // ── 2. Publish ────────────────────────────────────────────────────────────────────────
    console.log("\n2. Publish (schema diff only: no functions, triggers or migration ledger)");
    // Publish compares the development database's structure with production's. Rebuild that
    // comparison: a second disposable database with every current migration (the development
    // structure), diffed against the production-like one. Functions and triggers are not part
    // of the structural diff, exactly as with Publish.
    await admin.$executeRawUnsafe(`CREATE DATABASE "${targetName}"`);
    targetCreated = true;
    const targetEnv = { ...env, DATABASE_URL: target.href, TEST_DATABASE_URL: target.href };
    const full = await prisma(["migrate", "deploy"], targetEnv);
    if (full.code) throw new Error("Could not build the development structure.");
    const diff = await prisma(
      ["migrate", "diff", "--from-url", url.href, "--to-url", target.href, "--script"],
      env,
    );
    if (diff.code) throw new Error("Could not compute the Publish schema diff.");
    const sqlFile = path.join(work, "publish.sql");
    // Prisma writes DROP INDEX even when the index backs a unique constraint; Publish removes
    // the constraint. Apply the same intent.
    const publishSql = diff.output.replace(
      /^DROP INDEX (?:"[^"]+"\.)?"([^"]+)";$/gm,
      (_, index: string) =>
        `DO $$ DECLARE t regclass; BEGIN SELECT conrelid::regclass INTO t FROM pg_constraint WHERE conname = '${index}'; IF t IS NOT NULL THEN EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', t, '${index}'); ELSE DROP INDEX IF EXISTS "${index}"; END IF; END $$;`,
    );
    await writeFile(sqlFile, publishSql, { mode: 0o600 });
    record(
      "Publish diff contains no functions or triggers",
      !/CREATE (OR REPLACE )?(FUNCTION|TRIGGER)/i.test(diff.output),
      `${(diff.output.match(/^-- /gm) ?? []).length} structural changes`,
    );
    const applied = await prisma(["db", "execute", "--url", url.href, "--file", sqlFile], env);
    record("Publish schema applied", applied.code === 0);
    if (applied.code) throw new Error(`Publish simulation failed:\n${applied.output}`);

    // Between Publish and setup: the guard is not active and no workspace exists.
    const before = await tsx("scripts/workspace-rollout-verify.ts", [], env);
    record(
      "Before setup, verification reports the guard missing",
      before.code === 2 && /FAIL · Database guard function installed/.test(before.output),
    );

    // ── 3. Published startup check ───────────────────────────────────────────────────────
    console.log(
      "\n3. Published startup check (db:check, run by `start`; never replays migrations)",
    );
    const check = await tsx("scripts/database.ts", ["check"], env);
    record("Startup storage check passes", check.code === 0, check.output.trim().split("\n").pop());

    // ── 4. Workspace setup ───────────────────────────────────────────────────────────────
    console.log("\n4. Workspace setup (db:tenancy-backfill)");
    const setup = await tsx("scripts/tenancy-backfill.ts", [], env);
    console.log(
      lines(setup.output, /workspace|station|Assigned|Records|references|guard|ownership/i),
    );
    record("Workspace setup exits cleanly", setup.code === 0, `exit ${setup.code}`);

    // ── 5. Verification ──────────────────────────────────────────────────────────────────
    console.log("\n5. Verification");
    server = spawn(process.execPath, ["scripts/dev-server.mjs"], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    server.stdout?.on("data", (c) => process.env.REHEARSAL_DEBUG && process.stderr.write(c));
    server.stderr?.on("data", (c) => process.env.REHEARSAL_DEBUG && process.stderr.write(c));
    for (let i = 0; i < 240; i++) {
      const ok = await fetch(`${baseURL}/healthz`).then(
        (r) => r.ok,
        () => false,
      );
      if (ok) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    const verify = await tsx("scripts/workspace-rollout-verify.ts", [`--app-url=${baseURL}`], env);
    console.log(lines(verify.output, /^(PASS|FAIL)/));
    record("Read-only rollout verification passes", verify.code === 0);

    const signIn = await fetch(`${baseURL}/api/sign-in`, {
      method: "POST",
      redirect: "manual",
      headers: {
        Origin: baseURL,
        "Content-Type": "application/x-www-form-urlencoded",
        "x-forwarded-for": "198.18.7.7",
      },
      body: new URLSearchParams({ email: users.owner.email, password }),
    });
    const cookie = signIn.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    record("Existing owner signs in", signIn.status === 303 && !!cookie, `HTTP ${signIn.status}`);
    const dashboard = await fetch(`${baseURL}/dashboard`, {
      headers: { cookie },
      redirect: "manual",
    });
    const page = await dashboard.text();
    record(
      "Quick Pass dashboard loads",
      dashboard.status === 200 && /Needs Attention/i.test(page),
      `HTTP ${dashboard.status}`,
    );
    const pdf = await fetch(`${baseURL}/api/invoices/${invoice.id}/pdf`, {
      headers: { cookie },
      redirect: "manual",
    });
    record(
      "Existing invoice PDF opens",
      pdf.status === 200 && pdf.headers.get("content-type") === "application/pdf",
      `HTTP ${pdf.status}`,
    );
    const pay = await fetch(`${baseURL}/api/invoices/pay/${token}`, { redirect: "manual" });
    if (pay.status !== 200) console.log((await pay.clone().text()).slice(0, 600));
    record(
      "Existing invoice payment link opens (no Stripe call)",
      pay.status === 200,
      `HTTP ${pay.status}`,
    );

    // ── 6. Failure drill ─────────────────────────────────────────────────────────────────
    console.log("\n6. Failure drill (partial setup → stop → rerun setup)");
    db = new PrismaClient({ datasourceUrl: url.href });
    await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS business_scope_guard ON "DealerInvoice"`);
    await db.$disconnect();
    db = undefined;
    const broken = await tsx("scripts/workspace-rollout-verify.ts", [], env);
    record(
      "Verification stops on a missing guard trigger",
      broken.code === 2 && /FAIL · Guard trigger on every business table/.test(broken.output),
    );
    const rerun = await tsx("scripts/tenancy-backfill.ts", [], env);
    record(
      "Rerunning setup is safe and repairs the guard",
      rerun.code === 0 && /Assigned 0 existing records/.test(rerun.output),
    );
    const fixed = await tsx("scripts/workspace-rollout-verify.ts", [], env);
    record("Verification passes after the rerun", fixed.code === 0);
  } finally {
    server?.kill("SIGTERM");
    if (server && server.exitCode === null)
      await new Promise((resolve) => {
        server!.once("exit", resolve);
        setTimeout(resolve, 10000);
      });
    await db?.$disconnect();
    if (created) {
      await admin.$executeRawUnsafe(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${name}' AND pid <> pg_backend_pid()`,
      );
      await admin.$executeRawUnsafe(`DROP DATABASE "${name}"`);
    }
    if (targetCreated)
      await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${targetName}" WITH (FORCE)`);
    await admin.$disconnect();
    await writeFile("next-env.d.ts", originalTypes);
    await writeFile("tsconfig.json", originalConfig);
    await rm(cache, { recursive: true, force: true });
    await rm(work, { recursive: true, force: true });
    console.log("\nRemoved only the disposable database, server cache and rehearsal files.");
  }
  const failed = results.filter((r) => !r.passed).length;
  console.log(`${results.length - failed} of ${results.length} rehearsal checks passed.`);
  if (!results.length || failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error("Rehearsal stopped:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
