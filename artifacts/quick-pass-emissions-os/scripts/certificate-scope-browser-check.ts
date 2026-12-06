// Explicit preview verification for station-scoped certificates. Never imported by the app.
// Creates and removes only its own disposable database, server cache and private credentials.
//
// One business with two stations: the certificate (portal) station and a second station.
// Manager A is assigned the certificate station, Manager B the second station; both have
// "Business-wide records" turned off. The Owner keeps access across the business.
//
// Usage (from the app directory, with the managed web workflow stopped so this run can serve
// the preview port): `pnpm exec tsx scripts/certificate-scope-browser-check.ts`
// Pass `--direct` to use a private local port instead of the preview port.
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import { chromium, type Page } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { isolatedDatabaseEnvironment } from "./e2e-safety.mjs";

const STATION_ID = "CERTSCOPE_SYNTHETIC";
const SECOND_STATION_ID = "CERTSCOPE_SECOND";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const SCREENSHOTS = path.resolve("../../generated-artifacts/certificate-scope");

type Check = { who: string; check: string; passed: boolean };
const results: Check[] = [];
function record(who: string, check: string, passed: boolean) {
  results.push({ who, check, passed });
  console.log(`${passed ? "PASS" : "FAIL"} · ${who} · ${check}`);
}

async function portFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "0.0.0.0", () => probe.close(() => resolve(true)));
  });
}

async function waitForServer(baseURL: string, server: ChildProcess) {
  for (let i = 0; i < 240; i++) {
    if (server.exitCode !== null) throw new Error("The disposable preview server stopped.");
    try {
      const res = await fetch(`${baseURL}/login`, { redirect: "manual" });
      if (res.status < 500) return;
    } catch {
      /* Not ready yet. */
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("The disposable preview server did not start in time.");
}

async function main() {
  if (process.env.NODE_ENV === "production" || !process.env.DATABASE_URL)
    throw new Error("Preview verification requires the development workspace.");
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
  const domain = process.env.REPLIT_DEV_DOMAIN;
  if (!port || (!direct && !domain)) throw new Error("A Replit preview domain is required.");
  if (!(await portFree(port)))
    throw new Error("Stop the managed web workflow first so this run can serve the preview.");
  const baseURL = direct ? `http://127.0.0.1:${port}` : `https://${domain}`;
  const name = `quick_pass_verify_${randomUUID().replaceAll("-", "")}_test`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${name}`;
  const originalTypes = await readFile("next-env.d.ts", "utf8");
  const originalConfig = await readFile("tsconfig.json", "utf8");
  const cache = `.next-workspace-check-${randomUUID()}`;
  const env: NodeJS.ProcessEnv = {
    ...isolatedDatabaseEnvironment(process.env, url.href),
    NODE_ENV: "development",
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    BETTER_AUTH_URL: baseURL,
    // No portal sign-in: the saved balance below is current, and credentials are blank.
    GA_DASHBOARD_USERNAME: "",
    GA_DASHBOARD_PASSWORD: "",
    GA_STATION_ID: STATION_ID,
    E2E_NEXT_DIST_DIR: cache,
    PORT: String(port),
    BASE_PATH: "/",
  };
  const admin = new PrismaClient();
  let db: PrismaClient | undefined;
  let server: ChildProcess | undefined;
  let created = false;
  try {
    await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
    created = true;
    // Same migrate + workspace setup the app runs: creates the Quick Pass business and its
    // portal-connected station from GA_STATION_ID.
    const migrate = spawn("pnpm", ["run", "db:migrate"], { env, stdio: "ignore" });
    if ((await new Promise((resolve) => migrate.once("exit", resolve))) !== 0)
      throw new Error("Disposable migration failed.");
    db = new PrismaClient({ datasourceUrl: url.href });
    const business = await db.business.findUniqueOrThrow({ where: { id: "quick-pass" } });
    const certStation = await db.station.findUniqueOrThrow({
      where: { stationHash: sha(STATION_ID) },
    });
    const second = await db.station.create({
      data: {
        businessId: business.id,
        name: "Second station",
        stationHash: sha(SECOND_STATION_ID),
      },
    });
    const password = randomBytes(32).toString("base64url");
    const hashed = await hashPassword(password);
    const people = {
      owner: { role: "OWNER" as const, stationId: null },
      managerA: { role: "ADMIN" as const, stationId: certStation.id },
      managerB: { role: "ADMIN" as const, stationId: second.id },
    };
    const emails: Record<keyof typeof people, string> = {} as never;
    for (const [key, person] of Object.entries(people) as [
      keyof typeof people,
      (typeof people)[keyof typeof people],
    ][]) {
      const user = await db.user.create({
        data: {
          businessId: business.id,
          name: `Synthetic ${key}`,
          email: `${key.toLowerCase()}-${randomUUID()}@example.test`,
          role: person.role,
          emailVerified: true,
          allStations: person.role === "OWNER",
          businessWideAccess: person.role === "OWNER",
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
      if (person.stationId)
        await db.userStationAccess.create({
          data: { userId: user.id, stationId: person.stationId },
        });
      emails[key] = user.email;
    }
    // A current, low portal balance and one saved order, as the portal job stores them
    // (same audit entity the app derives from the configured station and analyzer).
    const CERTIFICATE_PORTAL_SCOPE = sha("GA102539 - QUICK PASS EMISSIONS INC:HT111411");
    await db.auditLog.createMany({
      data: [
        {
          businessId: business.id,
          action: "CERTIFICATE_PORTAL_BALANCE",
          entityId: CERTIFICATE_PORTAL_SCOPE,
          details: {
            balance: 12,
            checkedAt: new Date().toISOString(),
            station: "GA102539 - QUICK PASS EMISSIONS INC",
            analyzer: "HT111411",
          },
        },
        {
          businessId: business.id,
          action: "CERTIFICATE_ORDER_HISTORY_CACHED",
          entityId: CERTIFICATE_PORTAL_SCOPE,
          details: {
            checkedAt: new Date().toISOString(),
            orders: [
              {
                transactionId: "SYNTH-1",
                analyzer: "HT111411",
                quantity: 300,
                saleDate: "2026-11-02",
                saleTime: "10:00",
                analyzerFlag: "",
              },
            ],
          },
        },
      ],
    });

    server = spawn(process.execPath, ["scripts/dev-server.mjs"], {
      env,
      stdio: ["ignore", "ignore", "ignore"],
    });
    await waitForServer(baseURL, server);
    await mkdir(SCREENSHOTS, { recursive: true });

    const chromiumPath = await access("/repl/tools/bin/chromium").then(
      () => "/repl/tools/bin/chromium",
      () => undefined,
    );
    const browser = await chromium.launch({ executablePath: chromiumPath });
    try {
      const visit = async (key: keyof typeof people, work: (page: Page) => Promise<void>) => {
        const context = await browser.newContext({
          baseURL,
          viewport: { width: 1440, height: 1000 },
          extraHTTPHeaders: {
            "x-forwarded-for": `198.18.${randomBytes(1)[0]}.${randomBytes(1)[0]}`,
          },
        });
        const page = await context.newPage();
        const res = await page.request.post("/api/sign-in", {
          form: { email: emails[key], password },
          headers: { Origin: baseURL },
          maxRedirects: 0,
        });
        record(key, "signs in", res.status() === 303);
        try {
          await work(page);
        } finally {
          await context.close();
        }
      };
      const text = async (page: Page, route: string) => {
        await page.goto(route, { waitUntil: "networkidle", timeout: 120000 });
        return page.locator("body").innerText();
      };
      const nav = async (page: Page) =>
        page.locator("nav a").evaluateAll((links) => links.map((a) => a.getAttribute("href")));

      await visit("managerA", async (page) => {
        const body = await text(page, "/dashboard");
        await page.screenshot({
          path: path.join(SCREENSHOTS, "manager-cert-station-dashboard.png"),
        });
        record(
          "managerA",
          "Dashboard shows certificate balance",
          body.includes("Certificates remaining"),
        );
        record("managerA", "Needs Attention shows certificate alert", /Reorder now/.test(body));
        record(
          "managerA",
          "Business-wide panels stay hidden",
          !(await nav(page)).includes("/invoices"),
        );
        record(
          "managerA",
          "Certificates menu entry shown",
          (await nav(page)).includes("/certificates"),
        );
        const certs = await text(page, "/certificates");
        record(
          "managerA",
          "Certificates page shows order history",
          !certs.includes("Certificate records are not available") && certs.includes("300"),
        );
      });

      await visit("managerB", async (page) => {
        const body = await text(page, "/dashboard");
        await page.screenshot({
          path: path.join(SCREENSHOTS, "manager-second-station-dashboard.png"),
        });
        record(
          "managerB",
          "Dashboard hides certificate balance",
          !body.includes("Certificates remaining"),
        );
        record(
          "managerB",
          "Needs Attention has no certificate alert",
          !/Reorder now|Verify certificate stock|May run out soon/.test(body),
        );
        record(
          "managerB",
          "Certificates menu entry hidden",
          !(await nav(page)).includes("/certificates"),
        );
        const certs = await text(page, "/certificates");
        await page.screenshot({
          path: path.join(SCREENSHOTS, "manager-second-station-certificates.png"),
        });
        record(
          "managerB",
          "Certificates page explains the restriction",
          certs.includes("Certificate records are not available"),
        );
        const ops = await text(page, "/operations");
        record("managerB", "Operations hides certificate stock", !ops.includes("GCAF"));
        const emissions = await text(page, "/emissions");
        record(
          "managerB",
          "Emissions overview hides certificate history",
          !emissions.includes("Order history"),
        );
      });

      await visit("owner", async (page) => {
        const body = await text(page, "/dashboard");
        await page.screenshot({ path: path.join(SCREENSHOTS, "owner-dashboard.png") });
        record(
          "owner",
          "Dashboard shows certificate balance",
          body.includes("Certificates remaining"),
        );
        record("owner", "Needs Attention shows certificate alert", /Reorder now/.test(body));
        record("owner", "Invoices menu entry shown", (await nav(page)).includes("/invoices"));
      });
    } finally {
      await browser.close();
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
    console.log("Removed only the disposable database and server cache.");
  }
  const failed = results.filter((r) => !r.passed);
  console.log(`${results.length - failed.length} of ${results.length} checks passed.`);
  if (!results.length || failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(
    "Certificate scope check failed:",
    error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/\S+/g, "[url]") : error,
  );
  process.exitCode = 1;
});
