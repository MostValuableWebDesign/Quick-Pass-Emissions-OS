import { test, expect } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";
import { save } from "./workflow-helpers";

assertOwnedDatabase(process.env);
const db = new PrismaClient();
const directory = process.env.E2E_PRIVATE_DIR!;
let fixture: { actorId: string; scope: string; today: string; earlier: string };
async function sink() {
  return JSON.parse(
    await readFile(path.join(directory, "certificate-email-sink.json"), "utf8"),
  ) as {
    messages: { to: string[]; text: string; subject: string; key: string }[];
  };
}
async function cache(value: number, stale = false) {
  await db.auditLog.create({
    data: {
      actorId: fixture.actorId,
      entityId: fixture.scope,
      action: "CERTIFICATE_PORTAL_BALANCE",
      details: {
        balance: value,
        checkedAt: new Date(Date.now() - (stale ? 11 * 60_000 : 1000)).toISOString(),
        station: "GA102539 - QUICK PASS EMISSIONS INC",
        analyzer: "HT111411",
      },
    },
  });
}
async function run() {
  // Separate worker process on every check: no open page or in-memory incident
  // state drives delivery, and the synthetic provider sink survives restarts.
  const result = await promisify(execFile)("pnpm", ["exec", "tsx", "scripts/jobs.ts"], {
    cwd: process.cwd(),
    env: process.env,
    timeout: 60000,
    maxBuffer: 100000,
  });
  expect(result.stdout).toContain("certificateEmails");
}
test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(path.join(directory, "certificate-emails.json"), "utf8"));
  await db.businessSetting.upsert({
    where: { id: "business" },
    create: {
      configured: true,
      operatingDays: [1, 2, 3, 4, 5, 6, 7],
      operatingHours: Object.fromEntries(
        [1, 2, 3, 4, 5, 6, 7].map((day) => [String(day), { open: "00:00", close: "23:59" }]),
      ),
    },
    update: {
      configured: true,
      operatingDays: [1, 2, 3, 4, 5, 6, 7],
      operatingHours: Object.fromEntries(
        [1, 2, 3, 4, 5, 6, 7].map((day) => [String(day), { open: "00:00", close: "23:59" }]),
      ),
    },
  });
  await db.auditLog.createMany({
    data: [
      {
        actorId: fixture.actorId,
        entityId: fixture.scope,
        action: "CERTIFICATE_ALERT_THRESHOLD_V2",
        details: { threshold: 86 },
      },
      {
        actorId: fixture.actorId,
        entityId: fixture.scope,
        action: "CERTIFICATE_ORDER_HISTORY_CACHED",
        details: {
          checkedAt: new Date().toISOString(),
          orders: [fixture.earlier, fixture.today].map((saleDate, i) => ({
            transactionId: `8100${i}`,
            analyzer: "HT111411",
            quantity: 124,
            saleDate,
            saleTime: "08:00 AM",
            analyzerFlag: "Yes",
          })),
        },
      },
    ],
  });
  await cache(124);
});
test.afterAll(async () => db.$disconnect());

test("owner opts in, background jobs deliver only to a test sink, and incident retries and opt-out persist", async ({
  page,
  browser,
}) => {
  test.setTimeout(240000);
  await page.goto("/automation/reminders");
  const schedulePanel = page
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name: "Background certificate checks", exact: true }),
    });
  await expect(schedulePanel).toContainText("Low-stock email uses the existing reorder threshold");
  const scheduleForm = schedulePanel.locator("form").filter({
    has: page.getByRole("button", { name: "Save background schedule", exact: true }),
  });
  await scheduleForm.getByLabel("Background checks").selectOption("true");
  await scheduleForm.getByLabel("How often to check GCAF").selectOption("4");
  await save(scheduleForm, "Save background schedule");
  await page.reload();
  await expect(schedulePanel).toContainText("every 4 hours");
  const panel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Certificate alert emails", exact: true }) });
  await expect(panel).toContainText("Standalone certificate emails disabled");
  const form = panel.locator("form").filter({
    has: page.getByRole("button", { name: "Save certificate email policy", exact: true }),
  });
  await form.getByLabel("Standalone certificate emails", { exact: true }).selectOption("true");
  await expect(panel).toContainText("up to date for five minutes");
  await expect(panel.getByLabel("Minutes to trust a stock count")).toHaveCount(0);
  await form.getByRole("checkbox", { name: "Regression Owner (Owner)", exact: true }).check();
  await save(form, "Save certificate email policy");
  await page.reload();
  await expect(form.getByLabel("Standalone certificate emails", { exact: true })).toHaveValue(
    "true",
  );
  await expect(panel).toContainText("up to date for five minutes");
  await page.goto("/automation/daily-email");
  await page.getByText("Preview today’s owner report", { exact: true }).click();
  await expect(page.getByText(/Verified balance: 124 certificates/).first()).toBeVisible();
  await expect(page.getByText(/historical GCAF orders/).first()).toBeVisible();
  expect((await sink()).messages).toHaveLength(0);
  await cache(86);
  await run();
  await run();
  expect((await sink()).messages).toHaveLength(1);
  expect((await sink()).messages[0].subject).toContain("Reorder now");
  expect((await sink()).messages[0].text).toContain("Verified balance: 86");
  await cache(0);
  await run();
  expect((await sink()).messages).toHaveLength(1); // Same incident, not a second copy.
  await cache(124);
  await run();
  await cache(86);
  await run();
  expect((await sink()).messages).toHaveLength(2); // A new incident after recovery.
  await cache(124);
  await db.auditLog.create({
    data: {
      actorId: fixture.actorId,
      entityId: fixture.scope,
      action: "CERTIFICATE_PORTAL_LOOKUP_FAILED",
      details: { message: "Synthetic failure within freshness window." },
    },
  });
  await run();
  expect((await sink()).messages).toHaveLength(2);
  await cache(124, true);
  await run();
  await run();
  expect((await sink()).messages).toHaveLength(3);
  expect((await sink()).messages[2].subject).toContain("Verify certificate stock");
  await cache(124);
  await run();
  expect(
    await db.certificateEmailIncident.count({ where: { kind: "STALE", closedAt: null } }),
  ).toBe(0);
  await page.goto("/automation/reminders");
  await expect(panel).toContainText("ACCEPTED");
  await form.getByLabel("Standalone certificate emails", { exact: true }).selectOption("false");
  await save(form, "Save certificate email policy");
  await cache(0);
  await run();
  expect((await sink()).messages).toHaveLength(3);
  const owner = await db.user.findUniqueOrThrow({ where: { id: fixture.actorId } });
  expect(
    (await sink()).messages.every(
      (message) => message.to.length === 1 && message.to[0] === owner.email,
    ),
  ).toBe(true);
  const manager = await browser.newContext({ storageState: path.join(directory, "ADMIN.json") });
  const restricted = await manager.newPage();
  await restricted.goto("/automation/reminders");
  await expect(restricted).toHaveURL(/\/dashboard$/);
  await manager.close();
  await page.goto("/automation/reminders");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(form).toBeVisible();
  const output = path.resolve("../../generated-artifacts/certificate-emails");
  await mkdir(output, { recursive: true });
  await page.screenshot({ path: path.join(output, "policy-mobile.jpg"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
