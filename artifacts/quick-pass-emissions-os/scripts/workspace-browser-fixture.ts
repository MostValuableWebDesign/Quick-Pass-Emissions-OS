// Explicit manual-browser fixture. Never imported by application runtime.
// Creates and removes only its own disposable database and private credentials.
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { isolatedDatabaseEnvironment } from "./e2e-safety.mjs";

async function main() {
  if (
    process.env.NODE_ENV === "production" ||
    !process.env.DATABASE_URL ||
    !process.env.REPLIT_DEV_DOMAIN
  )
    throw new Error("Manual browser verification requires the development workspace.");
  const name = `quick_pass_verify_${randomUUID().replaceAll("-", "")}_test`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  const privateDir = await mkdtemp(path.join(tmpdir(), "quick-pass-workspaces-"));
  const originalTypes = await readFile("next-env.d.ts", "utf8");
  const originalConfig = await readFile("tsconfig.json", "utf8");
  const cache = `.next-workspace-check-${randomUUID()}`;
  const env: NodeJS.ProcessEnv = {
    ...isolatedDatabaseEnvironment(process.env, url.href),
    NODE_ENV: "development",
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    BETTER_AUTH_URL: `https://${process.env.REPLIT_DEV_DOMAIN}`,
    GA_DASHBOARD_USERNAME: "",
    GA_DASHBOARD_PASSWORD: "",
    GA_STATION_ID: "WORKSPACE_SYNTHETIC",
    E2E_NEXT_DIST_DIR: cache,
    PORT: "24786",
    BASE_PATH: "/",
  };
  const admin = new PrismaClient();
  let db: PrismaClient | undefined;
  let server: ReturnType<typeof spawn> | undefined;
  let created = false;
  let stopped = false;
  const stop = () => {
    stopped = true;
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  try {
    await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
    created = true;
    const migrate = spawn("pnpm", ["run", "db:migrate"], { env, stdio: "ignore" });
    if ((await new Promise((resolve) => migrate.once("exit", resolve))) !== 0)
      throw new Error("Disposable migration failed.");
    db = new PrismaClient({ datasourceUrl: url.href });
    const password = randomBytes(32).toString("base64url");
    const hashed = await hashPassword(password);
    const users: Record<string, { email: string; id: string }> = {};
    for (const role of ["OWNER", "ADMIN", "EMPLOYEE", "BOOKKEEPER"] as const) {
      const user = await db.user.create({
        data: {
          name: `Synthetic workspace ${role}`,
          email: `${role.toLowerCase()}-${randomUUID()}@example.test`,
          role,
          emailVerified: true,
          employee: { create: { demo: true } },
        },
      });
      await db.account.create({
        data: {
          id: randomUUID(),
          accountId: user.id,
          userId: user.id,
          providerId: "credential",
          password: hashed,
        },
      });
      users[role] = { email: user.email, id: user.id };
    }
    for (let slot = 1; slot <= 6; slot++)
      await db.carwashBay.create({
        data: {
          slot,
          identifier: `Synthetic ${slot <= 3 ? "Wash" : "Detail"} ${slot}`,
          type: slot <= 3 ? "SELF_SERVICE" : "DETAILING",
        },
      });
    const bay = await db.carwashBay.findFirstOrThrow({ where: { slot: 1 } });
    const equipment = await db.equipment.create({
      data: {
        code: "WORKSPACE-PUMP",
        name: "Synthetic pressure pump",
        category: "PUMP",
        bayId: bay.id,
      },
    });
    const issue = await db.maintenanceTicket.create({
      data: {
        equipmentId: equipment.id,
        title: "Synthetic existing pump repair",
        description: "Existing report without customer-impact information.",
        priority: "HIGH",
        status: "IN_PROGRESS",
        targetDate: "2026-12-05",
        dueAt: new Date("2026-12-06T22:00:00Z"),
        reportedBy: users.OWNER.id,
      },
    });
    const analyzer = await db.equipment.create({
      data: {
        code: "EMISSIONS-ANALYZER",
        name: "Synthetic emissions analyzer",
        category: "ANALYZER",
      },
    });
    const analyzerIssue = await db.maintenanceTicket.create({
      data: {
        equipmentId: analyzer.id,
        title: "Synthetic analyzer service follow-up",
        description: "Shared emissions maintenance must remain available.",
        priority: "NORMAL",
        targetDate: "2026-12-05",
        dueAt: new Date("2026-12-05T05:00:00Z"),
        reportedBy: users.OWNER.id,
      },
    });
    for (const target of [issue, analyzerIssue])
      await db.notification.create({
        data: {
          key: `scope:${target.id}`,
          userId: users.OWNER.id,
          maintenanceId: target.id,
          title: target.title,
        },
      });
    const dealer = await db.dealership.create({
      data: {
        code: "WORKSPACE",
        name: "Synthetic workspace dealer",
        billingAddress: "Synthetic address",
      },
    });
    const invoice = await db.dealerInvoice.create({
      data: {
        number: "WORKSPACE-1",
        dealershipId: dealer.id,
        issueDate: "2026-12-01",
        dueDate: "2026-12-02",
        state: "SENT",
        sentDate: "2026-12-03",
        deliveryReference: "Synthetic recorded delivery only; no message sent",
        subtotalCents: 1000,
        taxBps: 0,
        taxCents: 0,
        totalCents: 1000,
        snapshot: {
          name: dealer.name,
          code: dealer.code,
          billingAddress: dealer.billingAddress,
          termsDays: 30,
          termsReference: "Disposable fixture only",
          contacts: [],
        },
        paymentAuthorizedBeforeSend: true,
        stripePaymentToken: randomUUID() + randomUUID(),
        notes: "Disposable workspace browser fixture only",
        createdBy: users.OWNER.id,
        approvedBy: users.ADMIN.id,
        approvedAt: new Date(),
      },
    });
    await writeFile(
      path.join(privateDir, "fixture.json"),
      JSON.stringify({
        baseURL: env.BETTER_AUTH_URL,
        password,
        users,
        issueId: issue.id,
        analyzerIssueId: analyzerIssue.id,
        invoiceId: invoice.id,
        bayId: bay.id,
        paymentPath: `/api/invoices/pay/${invoice.stripePaymentToken}`,
        databaseName: name,
        cache,
      }),
      { mode: 0o600 },
    );
    server = spawn(process.execPath, ["scripts/dev-server.mjs"], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    server.stdout?.on("data", (chunk) => process.stdout.write(chunk));
    server.stderr?.on("data", (chunk) => process.stderr.write(chunk));
    console.log(
      `Disposable workspace preview started. Private fixture: ${privateDir}/fixture.json`,
    );
    console.log(
      "Write a stop file beside the fixture after verification; no business data is used.",
    );
    while (!stopped && server.exitCode === null) {
      if (
        await access(path.join(privateDir, "stop")).then(
          () => true,
          () => false,
        )
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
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
    await admin.$disconnect();
    await writeFile("next-env.d.ts", originalTypes);
    await writeFile("tsconfig.json", originalConfig);
    await rm(cache, { recursive: true, force: true });
    await rm(privateDir, { recursive: true, force: true });
    console.log(
      "Removed only the disposable workspace database, server cache and private fixture.",
    );
  }
}
main().catch(() => {
  console.error("Disposable workspace fixture failed; no business records were modified.");
  process.exitCode = 1;
});
