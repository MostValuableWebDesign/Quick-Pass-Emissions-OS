// Explicit preview verification for invite-only business setup. Never imported by the app.
// Creates and removes only its own disposable database, server cache and generated PDF.
// Live email, payments and portal connections stay off: provider credentials are blank and
// every invited business starts without environment integrations.
//
// Three flows, each from an operator invitation:
//   1. Solo owner: one station, branding only.
//   2. Owner with staff and dealership billing: invites a Manager (business-wide off), adds an
//      inspector, then goes from a sample VIR PDF to a branded draft invoice.
//   3. Multi-location owner: three stations, one GCAF certificate station, a station-limited
//      Manager.
// Plus: an existing Quick Pass owner still lands on the dashboard.
//
// Usage (from the app directory, with the managed web workflow stopped so this run can serve
// the preview port): `pnpm exec tsx scripts/onboarding-browser-check.ts`
// Pass `--direct` to use a private local port instead of the preview port.
// Add `--smoke` to run only the invitation → branded draft invoice and Manager heading checks.
// Add `--provisioning-only` to run only the new-workspace Owner invitation flow.
// Add `--public-signup-only` to test creating an account and business without signing in.
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import { chromium, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { isolatedDatabaseEnvironment } from "./e2e-safety.mjs";
import { inviteBusinessOwner } from "../src/modules/setup/business-invitation";

const SCREENSHOTS = path.resolve("../../generated-artifacts/onboarding");
const PASSWORD = `Preview-${randomBytes(12).toString("base64url")}`;

type Check = { flow: string; check: string; passed: boolean };
const results: Check[] = [];
const smoke = process.argv.includes("--smoke");
const provisioningOnly = process.argv.includes("--provisioning-only");
const publicSignupOnly = process.argv.includes("--public-signup-only");
function record(flow: string, check: string, passed: boolean) {
  results.push({ flow, check, passed });
  console.log(`${passed ? "PASS" : "FAIL"} · ${flow} · ${check}`);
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

/** One-page synthetic Georgia VIR in the text format the VIR reader parses. */
async function sampleVir(file: string, date: string) {
  const [year, month, day] = date.split("-");
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const lines = [
    "GEORGIA VEHICLE EMISSIONS INSPECTION REPORT",
    "SYNTHETIC SAMPLE FOR PREVIEW VERIFICATION ONLY",
    "OVERALL TEST RESULT: PASS",
    `CERTIFICATE NUMBER: ZS${String(100000 + Math.floor(Math.random() * 800000))}`,
    `Test Date/Time: ${month}/${day}/${year} @ 09:15`,
    "Test Type: Initial",
    "Test Fee: $25.00",
    "VIN: 1HGCM82633A004352",
    `Test ID: ${91107000000 + Math.floor(Math.random() * 900000)}`,
  ];
  const page = pdf.addPage([612, 792]);
  lines.forEach((line, i) => page.drawText(line, { x: 40, y: 720 - i * 38, size: 13, font }));
  await writeFile(file, await pdf.save());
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
    // Live providers off: no portal sign-in, no email, no payments.
    GA_DASHBOARD_USERNAME: "",
    GA_DASHBOARD_PASSWORD: "",
    GA_STATION_ID: "ONBOARDING_SYNTHETIC",
    RESEND_API_KEY: "",
    E2E_NEXT_DIST_DIR: cache,
    PORT: String(port),
    BASE_PATH: "/",
  };
  const admin = new PrismaClient();
  let db: PrismaClient | undefined;
  let server: ChildProcess | undefined;
  let created = false;
  const virFile = path.join(SCREENSHOTS, `sample-vir-${randomUUID()}.pdf`);
  try {
    await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
    created = true;
    const migrate = spawn("pnpm", ["run", "db:migrate"], { env, stdio: "ignore" });
    if ((await new Promise((resolve) => migrate.once("exit", resolve))) !== 0)
      throw new Error("Disposable migration failed.");
    db = new PrismaClient({ datasourceUrl: url.href });

    // Existing Quick Pass owner (setup never required).
    const quickPassEmail = `qp-owner-${randomUUID()}@example.test`;
    const qp = await db.user.create({
      data: {
        businessId: "quick-pass",
        name: "Synthetic Quick Pass owner",
        email: quickPassEmail,
        role: "OWNER",
        emailVerified: true,
        allStations: true,
        employee: { create: { businessId: "quick-pass", demo: true } },
      },
    });
    await db.account.create({
      data: {
        id: randomUUID(),
        accountId: qp.id,
        userId: qp.id,
        providerId: "credential",
        password: await hashPassword(PASSWORD),
      },
    });

    const invites = {
      solo: await inviteBusinessOwner(db, {
        businessName: "Solo Lane Emissions",
        ownerName: "Sam Solo",
        ownerEmail: `solo-${randomUUID()}@example.test`,
      }),
      billing: await inviteBusinessOwner(db, {
        businessName: "Peach State Emissions",
        ownerName: "Dana Peach",
        ownerEmail: `billing-${randomUUID()}@example.test`,
      }),
      multi: await inviteBusinessOwner(db, {
        businessName: "Metro Tag & Test",
        ownerName: "Morgan Metro",
        ownerEmail: `multi-${randomUUID()}@example.test`,
      }),
    };
    const emailOf = async (userId: string) =>
      (await db!.user.findUniqueOrThrow({ where: { id: userId } })).email;

    // Optional private server log for diagnosing failures (synthetic data only).
    const serverLog = process.env.ONBOARDING_SERVER_LOG;
    server = spawn(process.execPath, ["scripts/dev-server.mjs"], {
      env,
      detached: true,
      stdio: serverLog ? ["ignore", "pipe", "pipe"] : ["ignore", "ignore", "ignore"],
    });
    if (serverLog) {
      const { createWriteStream } = await import("node:fs");
      const out = createWriteStream(serverLog, { mode: 0o600 });
      server.stdout?.pipe(out);
      server.stderr?.pipe(out);
    }
    await waitForServer(baseURL, server);
    await mkdir(SCREENSHOTS, { recursive: true });
    const viDate = new Date(Date.now() - 2 * 86400000).toLocaleDateString("en-CA", {
      timeZone: "America/New_York",
    });
    await sampleVir(virFile, viDate);

    const chromiumPath = await access("/repl/tools/bin/chromium").then(
      () => "/repl/tools/bin/chromium",
      () => undefined,
    );
    const browser = await chromium.launch({ executablePath: chromiumPath });
    try {
      await runFlows(
        browser,
        baseURL,
        db,
        invites,
        emailOf,
        quickPassEmail,
        virFile,
        provisioningOnly,
        publicSignupOnly,
      );
    } finally {
      await browser.close();
    }
  } finally {
    if (server?.pid) {
      try {
        process.kill(-server.pid, "SIGTERM");
      } catch {
        server.kill("SIGTERM");
      }
    }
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
    await rm(virFile, { force: true });
    console.log("Removed only the disposable database, server cache and sample VIR.");
  }
  const failed = results.filter((r) => !r.passed);
  console.log(`${results.length - failed.length} of ${results.length} checks passed.`);
  if (!results.length || failed.length) process.exitCode = 1;
}

type Invites = Record<
  "solo" | "billing" | "multi",
  { businessId: string; userId: string; invitePath: string }
>;

async function runFlows(
  browser: Browser,
  baseURL: string,
  db: PrismaClient,
  invites: Invites,
  emailOf: (id: string) => Promise<string>,
  quickPassEmail: string,
  virFile: string,
  provisioningOnly: boolean,
  publicSignupOnly: boolean,
) {
  const contexts: BrowserContext[] = [];
  const fresh = async (
    options: { phone?: boolean; theme?: "light" | "dark" } = {},
  ): Promise<Page> => {
    const context = await browser.newContext({
      baseURL,
      viewport: options.phone ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
      isMobile: options.phone,
      hasTouch: options.phone,
      colorScheme: options.theme ?? "light",
      extraHTTPHeaders: {
        "x-forwarded-for": `198.18.${randomBytes(1)[0]}.${randomBytes(1)[0]}`,
      },
    });
    if (options.theme)
      await context.addInitScript((t) => {
        try {
          window.localStorage.setItem("theme", t);
        } catch {
          /* about:blank has no storage. */
        }
      }, options.theme);
    contexts.push(context);
    const page = await context.newPage();
    if (process.env.ONBOARDING_SERVER_LOG) {
      page.on("console", (m) => m.type() === "error" && console.log("console:", m.text()));
      page.on("pageerror", (e) => console.log("pageerror:", e.message));
      page.on(
        "response",
        (r) =>
          r.request().method() === "POST" &&
          console.log("POST", r.status(), new URL(r.url()).pathname),
      );
    }
    return page;
  };
  const at = (page: Page) => new URL(page.url()).pathname;
  const go = (page: Page, route: string) =>
    page.goto(route, { waitUntil: "networkidle", timeout: 120000 });
  const shot = (page: Page, file: string, fullPage = true) =>
    page.screenshot({ path: path.join(SCREENSHOTS, file), fullPage });
  const signIn = async (page: Page, email: string) => {
    // One retry: the first request after a cold start can return the sign-in page.
    for (let attempt = 1; ; attempt++) {
      await go(page, "/login");
      await page.getByLabel("Email address").fill(email);
      await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
      await page.getByRole("button", { name: "Sign in" }).click({ timeout: 120000 });
      await page
        .waitForURL((u) => !u.pathname.startsWith("/login") || u.search.includes("error"), {
          timeout: 120000,
        })
        .catch(() => undefined);
      await page.waitForLoadState("networkidle");
      if (!at(page).startsWith("/login")) return;
      if (attempt >= 2)
        throw new Error(`Sign-in failed (${new URL(page.url()).search || "no error code"}).`);
      console.log(`Retrying sign-in after ${new URL(page.url()).search || "no navigation"}.`);
    }
  };
  const acceptInvite = async (page: Page, invitePath: string) => {
    for (let attempt = 1; ; attempt++) {
      // A fresh document each attempt; the page removes the token from the URL once hydrated.
      await page.goto("about:blank");
      await go(page, invitePath);
      await page.waitForURL((u) => u.pathname === "/invite" && !u.hash, { timeout: 120000 });
      await page.getByLabel("New password").fill(PASSWORD);
      await page.getByRole("button", { name: "Activate account" }).click();
      const status = page.locator("main [role=status], main [role=alert]").first();
      await status.waitFor({ timeout: 120000 }).catch(() => undefined);
      const text = (await status.textContent().catch(() => "")) ?? "";
      if (text.includes("Account activated")) return;
      if (attempt >= 2) {
        await shot(page, "debug-activation.png");
        throw new Error(`Activation failed: ${text || "no response"} at ${page.url()}`);
      }
      console.log(`Retrying activation after: ${text || "no response"}`);
    }
  };
  const save = async (page: Page, label = "Save and continue") => {
    const before = page.url();
    await page.getByRole("button", { name: label, exact: true }).click();
    await page.waitForURL((u) => u.href !== before, { timeout: 60000 });
    await page.waitForLoadState("networkidle");
  };
  const navLinks = (page: Page) =>
    page.locator("nav a").evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  const testPublicSignup = async () => {
    const flow = "public-signup";
    const page = await fresh();
    await go(page, "/login");
    const loginBrand = await page.locator(".login-brand").innerText();
    record(
      flow,
      "sign-in page uses neutral Emissions OS branding",
      (await page.title()) === "Sign in | Emissions OS" &&
        loginBrand.includes("Emissions OS") &&
        !/Quick Pass|Wash Rack/i.test(loginBrand) &&
        (await page.locator(".login-brand img").count()) === 0,
    );
    const signupLink = page.getByRole("link", { name: "Create an account and business" });
    record(
      flow,
      "login offers preview signup without an existing session",
      (await signupLink.count()) === 1,
    );
    await signupLink.click();
    await page.waitForURL("**/signup", { timeout: 60000 });
    const signupBrand = await page.locator(".login-brand").innerText();
    record(
      flow,
      "signup page uses neutral Emissions OS branding",
      (await page.title()) === "Create your business | Emissions OS" &&
        signupBrand.includes("Emissions OS") &&
        !/Quick Pass|Wash Rack/i.test(signupBrand) &&
        (await page.locator(".login-brand img").count()) === 0,
    );
    await shot(page, "new-owner-signup-desktop.png");
    const businessName = `Self Signup ${randomUUID().slice(0, 8)}`;
    const email = `self-signup-${randomUUID()}@example.test`;
    await page.getByLabel("Business name").fill(businessName);
    await page.getByLabel("Your name").fill("New Preview Owner");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Create password").fill(PASSWORD);
    await page.getByLabel("Confirm password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account and business" }).click();
    await page.waitForURL("**/setup/business", { timeout: 120000 });
    const business = await db.business.findFirstOrThrow({ where: { name: businessName } });
    const owner = await db.user.findUniqueOrThrow({ where: { email } });
    record(flow, "new owner is signed in at the setup wizard", at(page) === "/setup/business");
    record(
      flow,
      "new business is private and requires setup",
      owner.businessId === business.id &&
        owner.role === "OWNER" &&
        business.setupRequired &&
        !business.environmentIntegrations,
    );
    record(
      flow,
      "password is saved without claiming email verification",
      owner.emailVerified === false &&
        (await db.account.count({
          where: { userId: owner.id, providerId: "credential", password: { not: null } },
        })) === 1,
    );
    record(
      flow,
      "self signup creates no email invitation",
      (await db.invite.count({ where: { businessId: business.id } })) === 0,
    );
    record(
      flow,
      "signup is audited to the new Owner",
      (await db.auditLog.count({
        where: {
          businessId: business.id,
          actorId: owner.id,
          action: "BUSINESS_SELF_REGISTERED",
        },
      })) === 1,
    );
    // The isolated fixture stands in for a completed business setup. It has a registered
    // station but no provider integrations, so protected workspace pages must remain neutral.
    const stationId = `self-signup-station-${randomUUID()}`;
    await db.station.create({
      data: {
        id: stationId,
        businessId: business.id,
        name: "Cedar Lane",
        stationHash: createHash("sha256").update(stationId).digest("hex"),
        certificatePortal: true,
      },
    });
    await db.business.update({ where: { id: business.id }, data: { setupRequired: false } });
    await go(page, "/dashboard");
    record(
      flow,
      "new workspace keeps its own brand after setup",
      (await page.getByTestId("brand-wordmark").textContent())?.trim() === businessName,
    );
    const dashboardBody = await page.locator("body").innerText();
    const snapshot = await page.locator(".business-snapshot").innerText();
    record(
      flow,
      "disconnected station dashboard shows one owner setup message and unavailable counts",
      (dashboardBody.match(/Connect GCAF to see station performance/g) ?? []).length === 1 &&
        snapshot.includes("Unavailable") &&
        snapshot.includes("—") &&
        !dashboardBody.includes("Today’s Performance count or VIN history is incomplete") &&
        !(await page.getByRole("button", { name: "Refresh panels", exact: true }).count()),
    );
    record(
      flow,
      "dashboard setup link opens business settings",
      (await page
        .getByRole("link", { name: "Open business settings", exact: true })
        .getAttribute("href")) === "/settings",
    );
    await go(page, "/performance");
    const performanceBody = await page.locator("body").innerText();
    record(
      flow,
      "disconnected Performance hides empty charts and refresh status",
      (await page.getByTestId("performance-gcaf-connection-guidance").count()) === 1 &&
        (await page
          .getByRole("link", { name: "Open business settings", exact: true })
          .getAttribute("href")) === "/settings" &&
        !(await page.getByRole("button", { name: "Refresh panels", exact: true }).count()) &&
        !(await page.locator("#performance-headline").isVisible()) &&
        !(await page.locator("#performance-panels").isVisible()) &&
        !performanceBody.includes("Source check deferred") &&
        !performanceBody.includes("cached data"),
    );
    for (const [route, check, forbidden, title, heading] of [
      [
        "/certificates",
        "certificate inventory stays unconnected",
        /GA102539|HT111411|Quick Pass/i,
        "Certificate inventory",
        "Certificate inventory",
      ],
      [
        "/emissions",
        "emissions overview stays unconnected",
        /GA102539|HT111411|Quick Pass/i,
        "Emissions",
        "Emissions",
      ],
      [
        "/operations",
        "operations manager omits Quick Pass defaults",
        /GA102539|HT111411|Quick Pass|Clinton|Sabino|OPUS analyzer support|quickpassemissions\.com|grass cutting|wash chemicals/i,
        "Operations manager",
        "Operations manager",
      ],
      [
        "/automation/reminders",
        "automated reminders use local staffing defaults",
        /Clinton|qpemissions@gmail\.com|GA102539|HT111411/i,
        "Automated reminders",
        "Automated reminders",
      ],
      [
        "/security",
        "camera viewing has no provider guidance",
        /Reolink|Quick Pass/i,
        "Camera viewing",
        "Camera viewing",
      ],
      [
        "/security/doors",
        "door access has no provider guidance",
        /Schlage|Seam|Quick Pass/i,
        "Door access",
        "Door access",
      ],
    ] as const) {
      await go(page, route);
      const body = (await page.locator("body").innerText()) ?? "";
      const connectedState =
        route === "/automation/reminders"
          ? body.includes("GCAF not connected") && body.includes("Staffing alert not configured")
          : route === "/security"
            ? body.includes("No camera provider connected")
            : route === "/security/doors"
              ? body.includes("No door access provider is connected")
              : body.includes("GCAF not connected");
      record(flow, check, connectedState && !forbidden.test(body));
      const headingText = (await page.locator("main h1").first().textContent())?.trim();
      const navLabel = (await page.locator('nav[aria-label="Main navigation"]').count()) === 1;
      record(
        flow,
        `${check}: title, heading and navigation are business-neutral`,
        (await page.title()) === `${title} | Emissions OS` &&
          headingText === heading &&
          navLabel &&
          (await page.getByTestId("brand-wordmark").textContent())?.trim() === businessName &&
          !/Quick Pass/i.test(
            (await page.locator('nav[aria-label="Main navigation"]').getAttribute("aria-label")) ??
              "",
          ),
      );
      const imageAltValues = await page
        .locator("img")
        .evaluateAll((images) => images.map((image) => image.getAttribute("alt")));
      record(
        flow,
        `${check}: all images declare alternative text`,
        imageAltValues.every((alt) => alt !== null),
      );
    }
    await db.user.create({
      data: {
        businessId: "quick-pass",
        name: "Clinton",
        email: `qp-clinton-${randomUUID()}@example.test`,
        role: "EMPLOYEE",
        emailVerified: true,
        allStations: false,
        employee: { create: { businessId: "quick-pass", demo: true } },
      },
    });
    await db.business.update({
      where: { id: "quick-pass" },
      data: { setupRequired: false, setupCompletedAt: new Date() },
    });
    const quickPassPage = await fresh();
    await signIn(quickPassPage, quickPassEmail);
    record(
      flow,
      "Quick Pass owner lands in the existing workspace",
      at(quickPassPage) === "/dashboard",
    );
    record(
      flow,
      "Quick Pass retains its in-app business brand",
      (await quickPassPage
        .getByRole("link", { name: "Quick Pass Emissions dashboard" })
        .count()) === 1,
    );
    for (const [route, check, expected] of [
      [
        "/certificates",
        "Quick Pass certificate view retains its selected connection",
        /HT111411|QUICK PASS EMISSIONS INC/,
      ],
      [
        "/emissions",
        "Quick Pass emissions view retains its selected connection",
        /HT111411|QUICK PASS EMISSIONS INC/,
      ],
      [
        "/operations",
        "Quick Pass keeps its internal manager references",
        /Clinton|OPUS analyzer support/,
      ],
      [
        "/automation/reminders",
        "Quick Pass keeps its existing staffing rule",
        /50 or fewer paid tests|Clinton/,
      ],
      [
        "/security",
        "camera viewing remains neutral without a camera provider",
        /No camera provider connected/,
      ],
      [
        "/security/doors",
        "door access remains neutral without a door provider",
        /No door access provider is connected/,
      ],
    ] as const) {
      await go(quickPassPage, route);
      if (route === "/operations")
        await quickPassPage.getByText("Pay guide · unverified reference", { exact: true }).click();
      const body = (await quickPassPage.locator("body").innerText()) ?? "";
      const brand =
        (await quickPassPage
          .getByRole("link", { name: "Quick Pass Emissions dashboard" })
          .count()) === 1;
      record(flow, check, expected.test(body) && brand);
    }
  };
  const testInAppProvisioning = async () => {
    const flow = "provisioning";
    const page = await fresh();
    await signIn(page, quickPassEmail);
    await go(page, "/settings/account");
    const provisionLink = page.getByRole("link", { name: "Create a business workspace" });
    record(
      flow,
      "Quick Pass Owner sees the in-app entry point",
      (await provisionLink.count()) === 1,
    );
    await provisionLink.click();
    await page.waitForURL("**/settings/workspaces/new", { timeout: 60000 });
    record(flow, "provisioning screen opens in app", at(page) === "/settings/workspaces/new");
    await shot(page, "workspace-provisioning-desktop.png");
    const createdName = `Smoke Workspace ${randomUUID().slice(0, 8)}`;
    const createdEmail = `workspace-${randomUUID()}@example.test`;
    await page.getByLabel("Business name").fill(createdName);
    await page.getByLabel("Owner name").fill("Preview Owner");
    await page.getByLabel("Owner email").fill(createdEmail);
    await page.getByRole("button", { name: "Create workspace and invitation" }).click();
    const link = page.getByLabel("Private invitation link");
    await link.waitFor({ timeout: 60000 });
    const inviteURL = new URL(await link.inputValue());
    const target = await db.business.findFirstOrThrow({
      where: { name: createdName },
    });
    record(
      flow,
      "new workspace is marked for setup and unconnected",
      target.setupRequired && !target.environmentIntegrations,
    );
    record(
      flow,
      "invitation link remains on preview origin",
      inviteURL.origin === new URL(baseURL).origin,
    );
    record(
      flow,
      "workspace creation is audited to the Quick Pass Owner",
      (await db.auditLog.count({
        where: {
          businessId: "quick-pass",
          actorId: (await db.user.findUniqueOrThrow({ where: { email: quickPassEmail } })).id,
          action: "BUSINESS_WORKSPACE_CREATED",
          entityId: target.id,
        },
      })) === 1,
    );
    await acceptInvite(page, `${inviteURL.pathname}${inviteURL.hash}`);
    await signIn(page, createdEmail);
    record(flow, "invited Owner starts at business setup", at(page) === "/setup/business");
  };

  try {
    if (publicSignupOnly) {
      await testPublicSignup();
      return;
    }
    if (provisioningOnly) {
      await testInAppProvisioning();
      return;
    }

    // ---------- Existing Quick Pass owner ----------
    if (!smoke) {
      const page = await fresh();
      await signIn(page, quickPassEmail);
      record("quick-pass", "existing owner lands on the dashboard", at(page) === "/dashboard");
      record(
        "quick-pass",
        "keeps the Quick Pass logo",
        (await page.locator("[data-testid=brand-wordmark]").count()) === 0,
      );
    }

    // ---------- Flow 1: solo owner ----------
    if (!smoke) {
      const flow = "solo";
      const page = await fresh();
      await acceptInvite(page, invites.solo.invitePath);
      await signIn(page, await emailOf(invites.solo.userId));
      record(flow, "invited owner lands on setup", at(page) === "/setup/business");
      await shot(page, "solo-1-business-desktop-light.png");
      await page.getByLabel("Phone").fill("(404) 555-0110");
      await page.getByLabel("Business email").fill("hello@sololane.example");
      await page.getByLabel("Business address").fill("12 Lane Rd, Decatur, GA 30030");
      await save(page);
      record(flow, "business step moves to stations", at(page) === "/setup/stations");
      record(
        flow,
        "single station hides the certificate limitation",
        (await page.getByTestId("certificate-limitation").count()) === 0,
      );
      await page.getByLabel("Station name").fill("Lane Road");
      await save(page);
      await save(page); // hours: default open days
      await page.getByLabel("Price of one emissions test ($)").fill("25");
      await save(page);
      // Resume after reload: the first unsaved step, and later steps cannot be skipped.
      await go(page, "/setup");
      record(flow, "reload resumes at the next unsaved step", at(page) === "/setup/extras");
      await go(page, "/setup/review");
      record(flow, "typed URL cannot skip unsaved steps", at(page) === "/setup/extras");
      await go(page, "/setup/business");
      record(
        flow,
        "saved answers reload into the form",
        (await page.getByLabel("Business email").inputValue()) === "hello@sololane.example",
      );
      await go(page, "/setup/extras");
      await page
        .locator(".setup-area-card", { has: page.getByText("Branding & theme", { exact: true }) })
        .click();
      await save(page);
      record(flow, "only chosen follow-up steps appear", at(page) === "/setup/branding");
      record(
        flow,
        "unchosen steps are not listed",
        (await page.locator(".setup-rail").innerText()).includes("Dealership billing") === false,
      );
      await page.getByText("Forest green").click();
      await page.locator("label", { hasText: /^Dark$/ }).click();
      await save(page);
      const review = await page.locator(".setup-review").innerText();
      record(flow, "review shows test price", review.includes("$25"));
      await shot(page, "solo-2-review-desktop-light.png");
      await save(page, "Finish setup");
      record(flow, "finish lands on the dashboard", at(page) === "/dashboard");
      record(
        flow,
        "dashboard uses the business wordmark",
        ((await page.getByTestId("brand-wordmark").textContent()) ?? "").includes("Solo Lane"),
      );
      record(
        flow,
        "revenue estimate uses the business price",
        (await page.locator("body").innerText()).includes("Estimated at $25 per paid"),
      );
      record(
        flow,
        "forest preset applied",
        (await page.locator("style[data-business-theme=forest]").count()) === 1,
      );
      await shot(page, "solo-3-dashboard-desktop.png", false);
      await go(page, "/setup/business");
      record(flow, "setup closes after finishing", at(page) === "/dashboard");
    }

    // ---------- Flow 2: owner with staff and dealership billing ----------
    let managerInvite = "";
    {
      const flow = "billing";
      const page = await fresh({ theme: "dark" });
      await acceptInvite(page, invites.billing.invitePath);
      await signIn(page, await emailOf(invites.billing.userId));
      await page.getByLabel("Phone").fill("(678) 555-0142");
      await page.getByLabel("Business email").fill("billing@peachstate.example");
      await page.getByLabel("Business address").fill("400 Peachtree St, Atlanta, GA 30308");
      await save(page);
      await page.getByLabel("Station name").fill("Peachtree");
      await save(page);
      await save(page);
      await page.getByLabel("Price of one emissions test ($)").fill("25");
      await save(page);
      for (const area of [
        "Payments",
        "Dealership billing",
        "Staff",
        "Renewals & reminders",
        "Branding & theme",
      ])
        await page
          .locator(".setup-area-card", { has: page.getByText(area, { exact: true }) })
          .click();
      await save(page);
      record(flow, "payments step follows the chosen areas", at(page) === "/setup/payments");
      record(
        flow,
        "check payee is hidden until checks are chosen",
        (await page.getByLabel("Checks are payable to").count()) === 0,
      );
      await page.locator(".setup-check-card", { hasText: "Check" }).click();
      record(
        flow,
        "check payee appears for checks",
        (await page.getByLabel("Checks are payable to").count()) === 1,
      );
      await page.getByLabel("Checks are payable to").fill("Peach State Emissions LLC");
      await shot(page, "billing-1-payments-desktop-dark.png");
      await save(page);
      await page.getByLabel("Invoice number prefix").fill("PSE");
      await page.getByLabel("Price per dealership car ($)").fill("18");
      await page.getByLabel("Payment terms (days)").fill("15");
      await page.getByLabel("Dealership name").fill("Sample Motors");
      await page.getByLabel("Billing address").fill("1 Dealer Way, Marietta, GA 30060");
      await page.getByLabel("Billing email").fill("ap@samplemotors.example");
      await save(page);
      record(flow, "billing moves to staff", at(page) === "/setup/staff");
      const invite = page.locator("form", {
        has: page.getByRole("button", { name: "Create invitation" }),
      });
      await invite.getByLabel("Full name").fill("Riley Manager");
      await invite.getByLabel("Sign-in email").fill(`manager-${randomUUID()}@example.test`);
      await invite.getByRole("button", { name: "Create invitation" }).click();
      const link = page.getByLabel("Private invitation link");
      await link.waitFor({ timeout: 60000 });
      managerInvite = new URL(await link.inputValue()).hash;
      record(flow, "manager invitation link created", managerInvite.length > 10);
      const inspector = page.locator("form", {
        has: page.getByRole("button", { name: "Add inspector" }),
      });
      await inspector.getByLabel("Full name").fill("Ivy Inspector");
      await inspector.getByLabel("Inspector certification expires").fill("2027-03-31");
      await inspector.getByRole("button", { name: "Add inspector" }).click();
      await page.getByText("Ivy Inspector was added").waitFor({ timeout: 60000 });
      await go(page, "/setup/staff");
      const team = await page.locator(".setup-people").innerText();
      record(
        flow,
        "manager starts with business-wide records off",
        team.includes("business-wide records off"),
      );
      record(flow, "inspector certification saved", team.includes("2027-03-31"));
      await shot(page, "billing-2-staff-desktop-dark.png");
      await save(page, "Continue");
      await page.getByLabel("Peachtree").fill("2027-06-30");
      await save(page);
      await page.getByText("Garnet red").click();
      await save(page);
      const review = await page.locator(".setup-review").innerText();
      record(flow, "review lists dealership billing", review.includes("PSE invoices"));
      await save(page, "Finish setup");
      record(flow, "finish lands on the dashboard", at(page) === "/dashboard");

      const business = await db.business.findUniqueOrThrow({
        where: { id: invites.billing.businessId },
      });
      record(
        flow,
        "billing answers saved on the business",
        business.dealerRateCents === 1800 &&
          business.dealerTermsDays === 15 &&
          business.invoicePrefix === "PSE",
      );
      const license = await db.stationAuthorization.findFirst({
        where: { businessId: business.id },
      });
      record(flow, "station license date saved for renewals", license?.expiresOn === "2027-06-30");
      const policy = await db.reminderPolicy.findFirst({
        where: { businessId: business.id, kind: "CERTIFICATION", active: true },
      });
      record(flow, "certification reminder turned on", !!policy);

      // Invitation → sample VIR → branded draft invoice.
      const dealer = await db.dealership.findFirstOrThrow({
        where: { businessId: business.id, name: "Sample Motors" },
      });
      record(
        flow,
        "first dealership uses the setup rate",
        dealer.defaultRateCents === 1800 && dealer.termsDays === 15,
      );
      await go(page, `/dealerships/${dealer.id}`);
      await page.getByTestId("button-open-vir-upload").first().click();
      await page.getByTestId("input-vir-files").setInputFiles(virFile);
      await page.getByTestId("button-vir-preview").click();
      await page.getByTestId("checkbox-vir-all-reviewed").waitFor({ timeout: 180000 });
      await page.getByTestId("checkbox-vir-all-reviewed").check();
      await page.getByTestId("checkbox-vir-create-draft").check();
      await page.getByTestId("button-vir-commit").click();
      const result = page.getByTestId("status-vir-result");
      await result.waitFor({ timeout: 120000 });
      await result.locator("a[href^='/invoices/']").first().click();
      await page.waitForURL(/\/invoices\/[^/?]+/, { timeout: 60000 });
      await page.waitForLoadState("networkidle");
      const body = await page.locator("body").innerText();
      record(flow, "draft invoice uses the business prefix", /Invoice PSE-/.test(body));
      record(
        flow,
        "invoice shows the business as issuer",
        /issued by peach state emissions/i.test(body),
      );
      record(flow, "invoice priced at the setup rate", body.includes("$18.00"));
      record(
        flow,
        "email sending shown as not set up",
        body.includes("Invoice email is not set up for this business yet") &&
          !/quick pass/i.test(body.split("Billing snapshot")[1] ?? body),
      );
      await shot(page, "billing-3-draft-invoice-desktop-dark.png");
      const invoiceId = new URL(page.url()).pathname.split("/").pop();
      const pdf = await page.request.get(`/api/invoices/${invoiceId}/pdf`);
      const disposition = pdf.headers()["content-disposition"] ?? "";
      record(flow, "invoice PDF downloads", pdf.ok());
      record(
        flow,
        "PDF file name uses the business name",
        disposition.includes("Peach-State-Emissions-PSE-"),
      );
      const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const doc = await getDocument({ data: new Uint8Array(await pdf.body()), verbosity: 0 })
        .promise;
      let text = "";
      for (let n = 1; n <= doc.numPages; n++) {
        const content = await (await doc.getPage(n)).getTextContent();
        text += content.items.map((i) => ("str" in i ? i.str : "")).join(" ");
      }
      record(flow, "PDF masthead names the business", text.includes("PEACH STATE EMISSIONS"));
      record(
        flow,
        "PDF prints the check payee",
        text.includes("Make checks payable to Peach State Emissions LLC"),
      );
      record(flow, "PDF has no Quick Pass branding", !/QUICK PASS/i.test(text));
      const sent = await db.dealerInvoice.findFirst({
        where: { businessId: business.id, state: { not: "DRAFT" } },
      });
      record(flow, "nothing was sent (invoice stays a draft)", !sent);
    }

    // ---------- In-app business provisioning ----------
    await testInAppProvisioning();

    // Manager from flow 2: lands in the workspace, business-wide records off.
    {
      const flow = "billing-manager";
      const page = await fresh({ phone: true, theme: "light" });
      await acceptInvite(page, `/invite${managerInvite}`);
      const manager = await db.user.findFirstOrThrow({
        where: { businessId: invites.billing.businessId, role: "ADMIN" },
      });
      await signIn(page, manager.email);
      record(flow, "manager lands on the dashboard, not setup", at(page) === "/dashboard");
      record(flow, "business-wide access stored off", manager.businessWideAccess === false);
      record(
        flow,
        "page heading names the business",
        ((await page.locator(".page-heading .eyebrow").first().textContent()) ?? "").includes(
          "PEACH STATE EMISSIONS OPERATIONS",
        ),
      );
      const links = await navLinks(page);
      record(flow, "invoices hidden from the manager", !links.includes("/invoices"));
      await shot(page, "billing-manager-dashboard-phone-light.png", false);
    }

    // ---------- Flow 3: multi-location owner ----------
    if (!smoke) {
      const flow = "multi";
      const page = await fresh({ theme: "light" });
      await acceptInvite(page, invites.multi.invitePath);
      await signIn(page, await emailOf(invites.multi.userId));
      await page.getByLabel("Phone").fill("(770) 555-0199");
      await save(page);
      await page.locator("label", { hasText: "More than one" }).click();
      await page.getByRole("button", { name: "Add another station" }).click();
      const names = ["Midtown", "Buckhead", "Airport"];
      for (const [i, n] of names.entries())
        await page.getByTestId(`station-${i}`).getByLabel("Station name").fill(n);
      await page.getByTestId("station-1").getByText("GCAF certificate station").click();
      const limitation = page.getByTestId("certificate-limitation");
      record(
        flow,
        "certificate limitation shown",
        (await limitation.innerText()).includes("one connected station per business"),
      );
      await shot(page, "multi-1-stations-desktop-light.png");
      await save(page);
      const stations = await db.station.findMany({
        where: { businessId: invites.multi.businessId, active: true },
        orderBy: { createdAt: "asc" },
      });
      record(flow, "three stations saved", stations.length === 3);
      record(
        flow,
        "only Buckhead is the certificate station",
        stations
          .filter((s) => s.certificatePortal)
          .map((s) => s.name)
          .join() === "Buckhead",
      );
      await save(page);
      await page.getByLabel("Price of one emissions test ($)").fill("22.50");
      await save(page);
      for (const area of ["Staff", "Integrations"])
        await page
          .locator(".setup-area-card", { has: page.getByText(area, { exact: true }) })
          .click();
      await save(page);
      const invite = page.locator("form", {
        has: page.getByRole("button", { name: "Create invitation" }),
      });
      await invite.getByLabel("Full name").fill("Avery Airport");
      await invite.getByLabel("Sign-in email").fill(`airport-${randomUUID()}@example.test`);
      await invite.getByLabel("All stations, including stations added later").uncheck();
      await invite.getByLabel("Airport").check();
      await invite.getByRole("button", { name: "Create invitation" }).click();
      const link = page.getByLabel("Private invitation link");
      await link.waitFor({ timeout: 60000 });
      const airportInvite = new URL(await link.inputValue()).hash;
      await go(page, "/setup/staff");
      await save(page, "Continue");
      record(flow, "integrations step shown", at(page) === "/setup/integrations");
      const integrations = await page.locator(".setup-card").innerText();
      record(
        flow,
        "integrations marked as needing setup",
        (integrations.match(/Needs setup/g) ?? []).length >= 5,
      );
      await page.getByText("GCAF certificate portal").click();
      await save(page);
      await save(page, "Finish setup");
      record(flow, "finish lands on the dashboard", at(page) === "/dashboard");
      const options = await page.locator("#workspace-station option").allInnerTexts();
      record(flow, "owner can switch between all three stations", options.length === 3);

      const mpage = await fresh({ phone: true, theme: "dark" });
      await acceptInvite(mpage, `/invite${airportInvite}`);
      const manager = await db.user.findFirstOrThrow({
        where: { businessId: invites.multi.businessId, role: "ADMIN" },
      });
      await signIn(mpage, manager.email);
      record(flow, "station manager lands on the dashboard", at(mpage) === "/dashboard");
      const station = await mpage.locator(".workspace-switcher").innerText();
      record(
        flow,
        "station manager sees only Airport",
        station.includes("Airport") && (await mpage.locator("#workspace-station").count()) === 0,
      );
      record(
        flow,
        "page headings name the business",
        ((await mpage.locator(".page-heading .eyebrow").first().textContent()) ?? "").includes(
          "METRO TAG & TEST OPERATIONS",
        ),
      );
      const links = await navLinks(mpage);
      record(
        flow,
        "certificates hidden for a non-certificate station",
        !links.includes("/certificates"),
      );
      record(flow, "business-wide records off by default", !links.includes("/invoices"));
      await shot(mpage, "multi-manager-dashboard-phone-dark.png", false);
    }

    // ---------- Layout screenshots: desktop and phone, light and dark ----------
    if (!smoke) {
      const extra = await inviteBusinessOwner(db, {
        businessName: "Layout Check Emissions",
        ownerName: "Lee Layout",
        ownerEmail: `layout-${randomUUID()}@example.test`,
      });
      const first = await fresh();
      await acceptInvite(first, extra.invitePath);
      for (const phone of [false, true])
        for (const theme of ["light", "dark"] as const) {
          const page = await fresh({ phone, theme });
          await signIn(page, await emailOf(extra.userId));
          const size = phone ? "phone" : "desktop";
          if (at(page) === "/setup/business") {
            await page.getByLabel("Phone").fill("(404) 555-0100");
            await save(page);
          }
          await go(page, "/setup/stations");
          await page.locator("label", { hasText: "More than one" }).click();
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth > window.innerWidth + 1,
          );
          record("layout", `${size} ${theme}: no horizontal overflow`, !overflow);
          await shot(page, `layout-stations-${size}-${theme}.png`);
          await go(page, "/setup/business");
          await shot(page, `layout-business-${size}-${theme}.png`);
        }
    }
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(
    "Onboarding check failed:",
    error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/\S+/g, "[url]") : error,
  );
  process.exitCode = 1;
});
