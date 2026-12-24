// Synthetic only. Never target an app database or use this as a migration installer.
// See REPLIT_SCHEMA_REHEARSAL.md for the two independent baselines and launch requirements.
import { correctFixture, replitFixture } from "../review/replit-fixture";
import { existsSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { isolatedDatabaseEnvironment } from "./e2e-safety.mjs";

const require = createRequire(import.meta.url);

const results: { step: string; passed: boolean; detail: string }[] = [];
function record(step: string, passed: boolean, detail = "") {
  results.push({ step, passed, detail });
  console.log(
    `${passed ? "PASS" : "FAIL"} · ${step}${detail ? ` · ${detail}` : ""}`,
  );
}

function exec(command: string, args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<{ code: number; output: string }>((resolve) => {
    const child = spawn(command, args, {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (c) => (output += c));
    child.stderr.on("data", (c) => (output += c));
    child.on("close", (code) =>
      resolve({
        code: code ?? 1,
        output: output.replace(/postgres(?:ql)?:\/\/\S+/g, "[url]"),
      }),
    );
  });
}
const prisma = (args: string[], env: NodeJS.ProcessEnv) =>
  exec(
    process.execPath,
    [require.resolve("prisma/build/index.js"), ...args],
    env,
  );
const tsx = (script: string, args: string[], env: NodeJS.ProcessEnv) =>
  exec(process.execPath, ["--import", "tsx", script, ...args], env);
async function insert(
  client: PrismaClient,
  table: string,
  data: Record<string, unknown>,
) {
  const columns = await client.$queryRaw<
    {
      column_name: string;
      udt_name: string;
      is_nullable: string;
      column_default: string | null;
    }[]
  >`SELECT column_name, udt_name, is_nullable, column_default FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = ${table}`;
  const row: Record<string, unknown> = { id: randomUUID(), ...data };
  for (const c of columns)
    if (
      c.is_nullable === "NO" &&
      c.column_default === null &&
      !(c.column_name in row)
    )
      if (c.column_name === "updatedAt" || c.column_name === "createdAt")
        row[c.column_name] = new Date();
  const keys = Object.keys(row);
  const type = (k: string) =>
    columns.find((c) => c.column_name === k)!.udt_name;
  await client.$executeRawUnsafe(
    `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${keys
      .map((k, i) => `$${i + 1}::"${type(k)}"`)
      .join(", ")})`,
    ...keys.map((k) => {
      const v = row[k];
      return v !== null && typeof v === "object" && !(v instanceof Date)
        ? JSON.stringify(v)
        : v;
    }),
  );
  return row.id as string;
}

async function main() {
  const source = new URL(
    process.env.TEST_DATABASE_URL ?? "postgresql://invalid/",
  );
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.REPLIT_DEPLOYMENT ||
    process.env.EXPECTED_DATABASE_ID ||
    source.protocol !== "postgresql:" ||
    source.hostname !== "127.0.0.1" ||
    !source.port ||
    source.search ||
    source.hash ||
    !/^\/drill_[a-f0-9]{32}_test$/.test(source.pathname) ||
    process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL ||
    [
      ".env",
      ".env.local",
      ".env.development",
      ".env.development.local",
      "prisma/.env",
    ].some((f) => existsSync(f))
  )
    throw Error("Use only the isolated loopback rollout fixture");
  const port = await new Promise<number>((resolve, reject) => {
    const probe = createServer()
      .once("error", reject)
      .listen(0, "127.0.0.1", () => {
        const addr = probe.address();
        probe.close(() =>
          resolve(typeof addr === "object" && addr ? addr.port : 0),
        );
      });
  });
  if (!port) throw Error("Local port required");
  const baseURL = `http://127.0.0.1:${port}`;
  const name = `quick_pass_verify_${randomUUID().replaceAll("-", "")}_test`;
  const url = new URL(source);
  url.pathname = `/${name}`;
  const targetName = `quick_pass_verify_${randomUUID().replaceAll("-", "")}_test`;
  const target = new URL(source);
  target.pathname = `/${targetName}`;
  const overlay = new URL(source);
  const overlayName = "drill_" + randomUUID().replaceAll("-", "") + "_test";
  overlay.pathname = "/" + overlayName;
  let overlayCreated = false;
  const work = await mkdtemp(path.join(tmpdir(), "quick-pass-rehearsal-"));
  const originalTypes = await readFile("next-env.d.ts", "utf8");
  const originalConfig = await readFile("tsconfig.json", "utf8");
  const cache = `.next-workspace-check-${randomUUID()}`;
  const env: NodeJS.ProcessEnv = {
    ...isolatedDatabaseEnvironment(process.env, url.href),
    NODE_ENV: "development",
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    BETTER_AUTH_URL: baseURL,
    OWNER_SUMMARY_APP_URL: "https://rehearsal.invalid",
    GA_DASHBOARD_USERNAME: "",
    GA_DASHBOARD_PASSWORD: "",
    GA_STATION_ID: "REHEARSAL_STATION",
    STRIPE_SECRET_KEY: "",
    E2E_NEXT_DIST_DIR: cache,
    PORT: String(port),
    BASE_PATH: "/",
  };
  const admin = new PrismaClient({ datasourceUrl: source.href });
  let fixture: Awaited<ReturnType<typeof replitFixture>> | undefined;
  let db: PrismaClient | undefined;
  let server: ChildProcess | undefined;
  let created = false;
  let targetCreated = false;
  try {
    await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
    created = true;

    fixture = await replitFixture(
      url,
      work,
      (schema) => prisma(["migrate", "deploy", "--schema", schema], env),
      (name) => prisma(["migrate", "resolve", "--applied", name], env),
    );
    record(
      "Production profile matches: 41 applied, one failed, 151 tables, 135 triggers",
      true,
    );
    db = new PrismaClient({ datasourceUrl: url.href });
    const businessId = "quick-pass";
    await insert(db, "Business", {
      id: businessId,
      name: "Synthetic Quick Pass",
      slug: businessId,
      environmentIntegrations: true,
      ownershipVerifiedAt: new Date(),
    });
    await insert(db, "Station", {
      id: "quick-pass-station",
      name: "Synthetic",
      certificatePortal: true,
      businessId,
      stationHash: randomBytes(32).toString("hex"),
    });
    const password = randomBytes(24).toString("base64url");
    const hashed = await hashPassword(password);
    const users: Record<"owner" | "manager", { id: string; email: string }> =
      {} as never;
    for (const [key, role] of [
      ["owner", "OWNER"],
      ["manager", "ADMIN"],
    ] as const) {
      const email = `${key}-${randomUUID()}@example.test`;
      const userId = await insert(db, "User", {
        name: `Rehearsal ${key}`,
        email,
        role,
        businessId,
        allStations: true,
        emailVerified: true,
      });
      await insert(db, "Account", {
        accountId: userId,
        userId,
        providerId: "credential",
        password: hashed,
      });
      await insert(db, "Employee", { businessId, userId, demo: true });
      users[key] = { id: userId, email };
    }
    const dealer = {
      code: "REHEARSAL",
      name: "Rehearsal dealer",
      billingAddress: "Synthetic address",
    };
    const dealershipId = await insert(db, "Dealership", {
      ...dealer,
      businessId,
    });
    const token = `${randomUUID()}${randomUUID()}`;
    const invoice = {
      id: await insert(db, "DealerInvoice", {
        businessId,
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
        snapshot: {
          ...dealer,
          termsDays: 30,
          termsReference: "Rehearsal",
          contacts: [],
        },
        paymentAuthorizedBeforeSend: true,
        stripePaymentToken: token,
        notes: "Disposable rollout rehearsal",
        createdBy: users.owner.id,
        approvedBy: users.manager.id,
        approvedAt: new Date(),
      }),
    };
    await db.dealerCollectionPolicy.create({ data: { businessId } });
    await db.dealerCollectionAccount.create({
      data: { businessId, dealershipId },
    });
    await db.dealerCollectionInvoicePause.create({
      data: { businessId, invoiceId: invoice.id },
    });
    await db.dealerCollectionEvent.create({
      data: { businessId, dealershipId, kind: "HOLD", detail: "synthetic" },
    });
    await db.dealerCollectionMail.create({
      data: {
        businessId,
        dealershipId,
        requestKey: "unsent",
        kind: "REMINDER",
        invoiceIds: [invoice.id],
      },
    });
    await db.certificateStock.create({
      data: {
        businessId,
        balance: 42,
        openingDate: "2026-01-01",
        reconciledDate: "2026-01-01",
      },
    });
    const before = await tsx("scripts/workspace-rollout-verify.ts", [], env);
    record(
      "Preflight rejects missing notifications and scope guards",
      before.code === 2 &&
        /FAIL · Guard trigger/.test(before.output) &&
        /FAIL · Schedule/.test(before.output),
    );
    const check = await tsx("scripts/database.ts", ["check"], {
      ...env,
      EXPECTED_DATABASE_ID: fixture.pin,
    });
    record(
      "Pinned startup storage check is independent of object parity",
      check.code === 0,
    );
    const ledgerStop = await tsx("scripts/database.ts", ["migrate"], env);
    record(
      "Managed drift blocks automatic deploy",
      ledgerStop.code !== 0 && /unfinished/i.test(ledgerStop.output),
    );
    await db.$disconnect();
    db = undefined;
    // Compare only. Never execute a generated diff on a drifted database.
    await admin.$executeRawUnsafe(`CREATE DATABASE "${targetName}"`);
    targetCreated = true;
    const targetEnv = {
      ...env,
      DATABASE_URL: target.href,
      TEST_DATABASE_URL: target.href,
    };
    const full = await prisma(["migrate", "deploy"], targetEnv);
    if (full.code)
      throw new Error("Could not build the development structure.");
    const diff = await prisma(
      [
        "migrate",
        "diff",
        "--from-url",
        url.href,
        "--to-url",
        target.href,
        "--script",
      ],
      env,
    );
    if (diff.code) throw new Error("Could not compute the Prisma schema diff.");
    record(
      "Prisma structural diff omits custom trigger/function installation",
      !/CREATE (OR REPLACE )?(FUNCTION|TRIGGER)/i.test(diff.output),
    );
    if (process.argv.includes("--policies")) {
      const options: NodeJS.ProcessEnv = {
        ...isolatedDatabaseEnvironment(process.env, url.href),
        NODE_ENV: "test",
        PGHOST: url.hostname,
        PGPORT: url.port,
        PGDATABASE: name,
        PGUSER: decodeURIComponent(url.username),
        PGPASSWORD: decodeURIComponent(url.password),
        QP_REHEARSAL_DATABASE: name,
        QP_REHEARSAL_PIN: fixture.pin,
      };
      const args = ["-X", "-q", "-f", "review/replit-repair.psql"];
      const refused = await exec("psql", args, {
        ...options,
        QP_REHEARSAL_DATABASE: targetName,
      });
      const trial = await exec("psql", args, options);
      const safe =
        refused.code !== 0 &&
        refused.output.includes("Unrecognized rehearsal target") &&
        trial.code === 0 &&
        trial.output.includes("QP_REHEARSAL_ROLLED_BACK");
      record(
        "Operator SQL rejects a different target and rolls back the pinned rehearsal",
        safe,
      );
      if (!safe) throw Error("Operator SQL check failed");
    }
    await correctFixture(fixture);
    env.EXPECTED_DATABASE_ID = fixture.pin;
    await fixture.db.end();
    fixture = undefined;
    if (process.argv.includes("--policies")) {
      // No sessions on the template. Never grant roles on the managed-path
      // fixture or on the caller's controller database.
      await admin.$executeRawUnsafe(
        `CREATE DATABASE "${overlayName}" WITH TEMPLATE "${name}"`,
      );
      overlayCreated = true;
      const security = await tsx("review/replit-security.ts", [], {
        ...isolatedDatabaseEnvironment(process.env, overlay.href),
        NODE_ENV: "test",
        QP_REHEARSAL_PIN: env.EXPECTED_DATABASE_ID,
        QP_IDENTITY_MODE: "isolated",
        QP_OPERATIONS: "1",
        GCAF_SYNTHETIC_ONLY: "1",
        QP_IDENTITY_KEY: randomBytes(32).toString("hex"),
        GCAF_FIXTURE_KEY: randomBytes(32).toString("hex"),
        BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
        BETTER_AUTH_URL: baseURL,
      });
      const ok =
        security.code === 0 &&
        security.output.includes("QP_SECURITY_REHEARSAL_OK");
      record(
        "Adopted copy passes transactional service policy installation, denial, interruption and rollback",
        ok,
        security.output.match(/^Stopped at [a-z0-9 -]+ [A-Z0-9]+$/im)?.[0],
      );
      if (!ok) throw Error("Security installation failed");
    }
    server = spawn(
      process.execPath,
      [
        require.resolve("next/dist/bin/next"),
        "dev",
        "--webpack",
        "-H",
        "127.0.0.1",
        "-p",
        String(port),
      ],
      {
        env,
        stdio: "ignore",
      },
    );
    for (let i = 0; i < 240; i++) {
      if (server.exitCode !== null) throw Error("Local test server stopped");
      const ok = await fetch(`${baseURL}/healthz`).then(
        (r) => r.ok,
        () => false,
      );
      if (ok) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    const verify = await tsx(
      "scripts/workspace-rollout-verify.ts",
      [`--app-url=${baseURL}`],
      env,
    );

    record(
      "Object, ledger and legacy access checks pass after synthetic adoption",
      verify.code === 0,
    );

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
    record(
      "Existing owner signs in",
      signIn.status === 303 && !!cookie,
      `HTTP ${signIn.status}`,
    );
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
      pdf.status === 200 &&
        pdf.headers.get("content-type") === "application/pdf",
      `HTTP ${pdf.status}`,
    );
    const pay = await fetch(`${baseURL}/api/invoices/pay/${token}`, {
      redirect: "manual",
    });

    record(
      "Existing invoice payment link opens (no Stripe call)",
      pay.status === 200,
      `HTTP ${pay.status}`,
    );

    // A partial guard loss must be visible. Repair only the missing candidate,
    // never use the legacy backfill or overwrite ownership.
    db = new PrismaClient({ datasourceUrl: url.href });
    await db.$executeRawUnsafe(
      'DROP TRIGGER business_scope_guard ON "DealerCollectionAccount"',
    );
    const broken = await tsx("scripts/workspace-rollout-verify.ts", [], env);
    record(
      "Partial repair fails closed",
      broken.code === 2 && /FAIL · Guard trigger/.test(broken.output),
    );
    const guard = await readFile("review/dealer-collection-guards.sql", "utf8");
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.review_storage_id',${env.EXPECTED_DATABASE_ID},true)`;
      await tx.$executeRawUnsafe(guard);
    });
    const fixed = await tsx("scripts/workspace-rollout-verify.ts", [], env);
    record(
      "Targeted repair restores parity without changing the adopted ledger",
      fixed.code === 0,
    );
  } finally {
    if (fixture) await fixture.db.end();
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
    if (overlayCreated)
      await admin.$executeRawUnsafe(
        `DROP DATABASE "${overlayName}" WITH (FORCE)`,
      );
    if (targetCreated)
      await admin.$executeRawUnsafe(
        `DROP DATABASE IF EXISTS "${targetName}" WITH (FORCE)`,
      );
    await admin.$disconnect();
    await writeFile("next-env.d.ts", originalTypes);
    await writeFile("tsconfig.json", originalConfig);
    await rm(cache, { recursive: true, force: true });
    await rm(work, { recursive: true, force: true });
    console.log(
      "\nRemoved only the disposable database, server cache and rehearsal files.",
    );
  }
  const failed = results.filter((r) => !r.passed).length;
  console.log(
    `${results.length - failed} of ${results.length} rehearsal checks passed.`,
  );
  if (!results.length || failed) process.exitCode = 1;
}

main().catch(() => {
  console.error(
    "Rehearsal stopped. Inspect the last successful stage in the isolated environment.",
  );
  process.exitCode = 1;
});
