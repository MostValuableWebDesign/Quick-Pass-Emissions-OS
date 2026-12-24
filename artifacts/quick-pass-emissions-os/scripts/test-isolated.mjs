import { PrismaClient } from "@prisma/client";
import { randomUUID, randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isolatedDatabaseEnvironment } from "./e2e-safety.mjs";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const original = process.env.DATABASE_URL;
const name = `quick_pass_verify_${randomUUID().replaceAll("-", "")}_test`;
let testUrl = "";
let created = false;
let admin;
let child;
let isolatedEnv;
let upgradeDir;
let fixture;
let interrupted = false;
let unitArgs = [];
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    interrupted = true;
    child?.kill("SIGTERM");
  });
}
async function run(script, env) {
  return await new Promise((resolve, reject) => {
    child =
      script === "test:e2e:owned"
        ? spawn(
            process.execPath,
            ["--import", "tsx", "scripts/browser-regression.ts"],
            {
              cwd: app,
              env,
              stdio: ["ignore", "pipe", "pipe"],
            },
          )
        : spawn(
            "pnpm",
            [
              "run",
              script,
              ...(script === "test"
                ? [...unitArgs, "--no-file-parallelism", "--maxWorkers=1"]
                : []),
            ],
            {
              cwd: app,
              env,
              stdio: ["ignore", "pipe", "pipe"],
            },
          );
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, output }));
  });
}
function redact(value) {
  let text = String(value);
  if (original) text = text.replaceAll(original, "[database URL redacted]");
  if (testUrl) text = text.replaceAll(testUrl, "[database URL redacted]");
  return text.replace(
    /postgres(?:ql)?:\/\/[^\s"'`]+/g,
    "[database URL redacted]",
  );
}
try {
  const args = process.argv.slice(2);
  if (
    args.length > 1 ||
    args.some((arg) => arg !== "--browser" && !arg.startsWith("--tests="))
  ) {
    throw new Error(
      "Use test:isolated with optional --browser or --tests=comma-separated test filenames.",
    );
  }
  if (args[0]?.startsWith("--tests=")) {
    const names = args[0].slice(8).split(",");
    if (
      !names.length ||
      names.some((name) => !/^[a-zA-Z0-9-]+\.test\.ts$/.test(name))
    )
      throw new Error("Choose explicit test filenames.");
    for (const name of names) await fs.access(path.join(app, "tests", name));
    unitArgs = names.map((name) => `tests/${name}`);
  }
  const browser = args.includes("--browser");
  if (
    process.env.NODE_ENV === "production" ||
    (!process.env.REPLIT_DEV_DOMAIN && process.env.E2E_DIRECT !== "1") ||
    !original
  ) {
    throw new Error(
      "Isolated verification is restricted to this development workspace.",
    );
  }
  const url = new URL(original);
  url.pathname = `/${name}`;
  testUrl = url.toString();
  isolatedEnv = {
    ...isolatedDatabaseEnvironment(process.env, testUrl),
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  };
  if (browser && process.env.E2E_CERTIFICATE_EMAIL_ONLY === "1") {
    isolatedEnv.GA_STATION_ID = "SYNTHETIC";
    isolatedEnv.GA_DASHBOARD_USERNAME = "";
    isolatedEnv.GA_DASHBOARD_PASSWORD = "";
  }
  admin = new PrismaClient({ datasources: { db: { url: original } } });
  // The identifier is generated here, never accepted from user input.
  await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
  created = true;
  console.log(
    "Created a separate temporary test database. Business data is not used.",
  );
  if (!browser) {
    // Apply all migrations except this change, retain genuine-shaped sentinel snapshots,
    // then verify this additive migration. Never move/remove workspace migrations.
    upgradeDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "quick-pass-upgrade-"),
    );
    await fs.copyFile(
      path.join(app, "prisma/schema.prisma"),
      path.join(upgradeDir, "schema.prisma"),
    );
    await fs.mkdir(path.join(upgradeDir, "migrations"));
    for (const entry of await fs.readdir(path.join(app, "prisma/migrations"))) {
      if (
        /^\d{12}_.+$/.test(entry) &&
        entry >= "202611180003_dealer_service_vins"
      )
        continue;
      await fs.cp(
        path.join(app, "prisma/migrations", entry),
        path.join(upgradeDir, "migrations", entry),
        { recursive: true },
      );
    }
    const baseline = spawnSync(
      "pnpm",
      [
        "exec",
        "prisma",
        "migrate",
        "deploy",
        "--schema",
        path.join(upgradeDir, "schema.prisma"),
      ],
      {
        cwd: app,
        encoding: "utf8",
        env: isolatedEnv,
        maxBuffer: 2000000,
      },
    );
    if (baseline.status !== 0)
      throw new Error("Isolated baseline migration failed.");
    fixture = new PrismaClient({ datasources: { db: { url: testUrl } } });
    // Seed only baseline columns: the current client also supplies newer contact defaults.
    const user = { id: randomUUID() };
    await fixture.$executeRaw`INSERT INTO "User" ("id", "name", "email", "role", "updatedAt")
      VALUES (${user.id}, 'Migration sentinel owner', 'migration-sentinel@example.test', 'OWNER', CURRENT_TIMESTAMP)`;
    const employee = { id: randomUUID() };
    await fixture.$executeRaw`INSERT INTO "Employee" ("id", "userId") VALUES (${employee.id}, ${user.id})`;
    // Raw baseline inserts: the current client would also return the newer businessId column.
    const period = { id: randomUUID() };
    await fixture.$executeRaw`INSERT INTO "PayrollPeriod" ("id", "startDate", "endDate", "label", "createdBy")
      VALUES (${period.id}, '2026-01-01', '2026-01-07', 'Migration sentinel', ${user.id})`;
    const payroll = { id: randomUUID() };
    await fixture.$executeRaw`INSERT INTO "PayrollDraft"
      ("id", "periodId", "revision", "status", "preparedBy", "totalCents", "reviewedBy", "reviewedAt")
      VALUES (${payroll.id}, ${period.id}, 1, 'APPROVED', ${user.id}, 1234, 'independent-sentinel', '2026-01-08T12:00Z')`;
    await fixture.$executeRaw`INSERT INTO "PayrollLine"
      ("id", "draftId", "employeeId", "employeeName", "baseCents", "commissionCents", "totalCents", "snapshot")
      VALUES (${randomUUID()}, ${payroll.id}, ${employee.id}, 'Migration sentinel', 1234, 0, 1234,
       '{"sentinel":"approved payroll evidence"}'::jsonb)`;
    const dealership = { id: randomUUID() };
    await fixture.$executeRaw`INSERT INTO "Dealership" ("id", "code", "name", "billingAddress", "updatedAt")
      VALUES (${dealership.id}, 'SENTINEL', 'Migration sentinel', 'Fixture only', CURRENT_TIMESTAMP)`;
    const invoice = { id: randomUUID() };
    // Use baseline columns rather than the current Prisma client's newer defaults/RETURNING.
    await fixture.$executeRaw`INSERT INTO "DealerInvoice"
      ("id", "number", "dealershipId", "issueDate", "dueDate", "state",
       "subtotalCents", "taxBps", "taxCents", "totalCents", "snapshot", "notes",
       "createdBy", "approvedBy", "approvedAt")
      VALUES (${invoice.id}, 'SENTINEL', ${dealership.id}, '2026-01-01', '2026-01-31',
       'APPROVED', 1000, 0, 0, 1000, '{"sentinel":"immutable approved invoice"}'::jsonb,
       'Fixture only', ${user.id}, 'independent-sentinel', '2026-01-02T12:00Z')`;
    const invoiceSnapshot = () => fixture.$queryRaw`
       SELECT to_jsonb(i) - 'paymentAuthorizedBeforeSend' - 'autoApproveOnIssueDate' - 'billingMonth' - 'businessId' AS invoice,
        (SELECT jsonb_agg(to_jsonb(p) - 'businessId' - 'method' - 'payerReference' ORDER BY p.reference)
         FROM "DealerPayment" p WHERE p."invoiceId" = i.id) AS payments
      FROM "DealerInvoice" i WHERE i.id = ${invoice.id}`;
    const payment = { id: randomUUID() };
    await fixture.$executeRaw`INSERT INTO "DealerPayment"
      ("id", "invoiceId", "date", "amountCents", "reference", "evidence", "createdBy")
      VALUES (${payment.id}, ${invoice.id}, '2026-01-03', 1000, 'sentinel-receipt', 'Fixture only', ${user.id})`;
    await fixture.$executeRaw`INSERT INTO "DealerPayment"
      ("id", "invoiceId", "date", "amountCents", "reference", "evidence", "createdBy", "reversesId")
      VALUES (${randomUUID()}, ${invoice.id}, '2026-01-04', -1000, 'sentinel-reversal', 'Fixture only', ${user.id}, ${payment.id})`;
    // Workspace ownership (businessId) is added by a later migration; compare everything else.
    const withoutBusiness = (value) =>
      JSON.parse(JSON.stringify(value), (key, v) =>
        key === "businessId" ? undefined : v,
      );
    const payrollSnapshot = () => fixture.$queryRaw`
      SELECT to_jsonb(d) AS draft,
        (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM "PayrollLine" l WHERE l."draftId" = d.id) AS lines
      FROM "PayrollDraft" d WHERE d.id = ${payroll.id}`;
    const before = JSON.stringify({
      payroll: withoutBusiness(await payrollSnapshot()),
      invoice: await invoiceSnapshot(),
      employee: employee.id,
    });
    const upgrade = spawnSync("npm", ["run", "db:migrate"], {
      cwd: app,
      encoding: "utf8",
      env: isolatedEnv,
      maxBuffer: 2000000,
    });
    if (upgrade.status !== 0) {
      console.error(redact(`${upgrade.stdout}\n${upgrade.stderr}`));
      throw new Error("Isolated Phase 5 upgrade failed.");
    }
    const after = JSON.stringify({
      payroll: withoutBusiness(await payrollSnapshot()),
      invoice: await invoiceSnapshot(),
      employee: employee.id,
    });
    if (before !== after)
      throw new Error("Upgrade changed a sentinel snapshot.");
    const unowned = await fixture.$queryRaw`
      SELECT (SELECT count(*) FROM "DealerInvoice" WHERE "businessId" IS DISTINCT FROM 'quick-pass')::int
           + (SELECT count(*) FROM "PayrollDraft" WHERE "businessId" IS DISTINCT FROM 'quick-pass')::int AS count`;
    if (unowned[0].count !== 0)
      throw new Error(
        "Upgrade left existing records outside the Quick Pass workspace.",
      );
    const migratedInvoice = await fixture.dealerInvoice.findUniqueOrThrow({
      where: { id: invoice.id },
      select: {
        paymentAuthorizedBeforeSend: true,
        autoApproveOnIssueDate: true,
        billingMonth: true,
      },
    });
    if (migratedInvoice.paymentAuthorizedBeforeSend !== false)
      throw new Error("Upgrade unexpectedly enabled payment before sending.");
    if (migratedInvoice.autoApproveOnIssueDate !== false)
      throw new Error(
        "Upgrade unexpectedly enabled automatic issue-date approval.",
      );
    if (migratedInvoice.billingMonth !== null)
      throw new Error(
        "Upgrade unexpectedly assigned an existing invoice to a billing month.",
      );
    const migratedPayments = await fixture.dealerPayment.findMany({
      where: { invoiceId: invoice.id },
      select: { method: true, payerReference: true },
    });
    if (
      migratedPayments.some(
        ({ method, payerReference }) =>
          method !== null || payerReference !== null,
      )
    )
      throw new Error(
        "Upgrade unexpectedly assigned a payment method or payer reference to a legacy receipt.",
      );
    const service = await fixture.dealerService.create({
      data: {
        businessId: "quick-pass",
        dealershipId: dealership.id,
        date: "2026-01-01",
        description: "Migration fixture service",
        quantity: 1,
        unitCents: 1500,
        reference: "migration-sentinel-service",
        evidence: "Fixture only",
        createdBy: user.id,
      },
    });
    if (!Array.isArray(service.vehicleVins) || service.vehicleVins.length !== 0)
      throw new Error(
        "The migrated service VIN list did not receive its empty default.",
      );
    console.log(
      "The additive service VIN migration preserved existing payroll and invoice snapshots and initialized legacy services with empty VIN lists.",
    );
    await fixture.$disconnect();
  }
  for (const script of ["db:migrate", browser ? "test:e2e:owned" : "test"]) {
    if (interrupted) throw new Error("Isolated verification interrupted.");
    const result = await run(script, {
      ...isolatedEnv,
      // This generated, disposable database receives its own identity during migration.
      // Never inherit the business database's pin into an empty owned test database.
      EXPECTED_DATABASE_ID: "",
      E2E_OWNED_DATABASE: browser ? name : "",
      DANGEROUSLY_ALLOW_GIT: "1",
    });
    console.log(redact(result.output));
    if (result.status !== 0) throw new Error(`Isolated ${script} failed.`);
  }
} catch (error) {
  console.error(redact(error.message));
  process.exitCode = 1;
} finally {
  await fixture?.$disconnect();
  if (upgradeDir) await fs.rm(upgradeDir, { recursive: true, force: true });
  if (created && admin) {
    try {
      await admin.$queryRaw`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ${name} AND pid <> pg_backend_pid()`;
      await admin.$executeRawUnsafe(`DROP DATABASE "${name}"`);
      console.log("Removed only the temporary test database.");
    } catch {
      console.error(
        "Temporary test database cleanup failed; business data was not touched.",
      );
      process.exitCode = 1;
    }
  }
  await admin?.$disconnect();
}
