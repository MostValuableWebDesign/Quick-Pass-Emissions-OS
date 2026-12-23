import { test, expect, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";

assertOwnedDatabase(process.env);
const db = new PrismaClient();
const privateDir = process.env.E2E_PRIVATE_DIR!;
const station = "GA102539 - QUICK PASS EMISSIONS INC";
const analyzer = "HT111411";
let fixture: { actorId: string; scope: string; today: string; earlier: string; tomorrow: string };
const output = path.resolve("../../generated-artifacts/dashboard-alerts");

test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(path.join(privateDir, "dashboard-alerts.json"), "utf8"));
  await mkdir(output, { recursive: true });
});
test.afterAll(async () => db.$disconnect());

async function cache(
  balance: number | null,
  state: "current" | "stale" | "failed" = "current",
  forecast = false,
) {
  const checkedAt = new Date(Date.now() - (state === "stale" ? 600_000 : 1_000)).toISOString();
  await db.auditLog.deleteMany({ where: { entityId: fixture.scope } });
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
          orders: forecast
            ? [
                {
                  transactionId: "81001",
                  analyzer,
                  quantity: 130,
                  saleDate: fixture.earlier,
                  saleTime: "08:00 AM",
                  analyzerFlag: "Yes",
                },
                {
                  transactionId: "81002",
                  analyzer,
                  quantity: 130,
                  saleDate: fixture.today,
                  saleTime: "08:00 AM",
                  analyzerFlag: "Yes",
                },
              ]
            : [],
        },
      },
      ...(balance === null
        ? []
        : [
            {
              actorId: fixture.actorId,
              entityId: fixture.scope,
              action: "CERTIFICATE_PORTAL_BALANCE",
              createdAt: new Date(Date.now() - 500),
              details: { balance, checkedAt, station, analyzer },
            },
          ]),
      ...(state === "failed"
        ? [
            {
              actorId: fixture.actorId,
              entityId: fixture.scope,
              action: "CERTIFICATE_PORTAL_LOOKUP_FAILED",
              details: { message: "Synthetic refresh failure; no provider request was made." },
            },
          ]
        : []),
    ],
  });
}

async function checkStock(page: Page, balance: number | null, title: string | null, stale = false) {
  await page.goto("/dashboard");
  const attention = page.locator(".business-attention");
  const stockLinks = attention.getByRole("link", {
    name: /^Review (Reorder now|May run out soon|Verify certificate stock)$/,
  });
  await expect(stockLinks).toHaveCount(title ? 1 : 0);
  if (title)
    await expect(attention.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(
    page.locator(".dashboard-certificate-panel > strong"),
  ).toHaveText(balance === null ? "Pending" : String(balance));
  if (stale && balance !== null)
    await expect(page.locator(".dashboard-certificate-stale")).toContainText("Last verified");
  await expect(page.locator("[data-testid=banner-payday]")).toHaveCount(0);
  await page.goto("/certificates");
  const stock = page.getByTestId("certificate-metric-stock");
  await expect(stock.locator("strong")).toHaveText(
    balance === null ? "Stock unavailable" : String(balance),
  );
  await expect(stock).toContainText(balance === null ? "never verified" : "ET");
  await page.goto("/operations");
  const inventory = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Certificates & station supplies", exact: true }),
  });
  await expect(inventory).toContainText(balance === null ? "Stock unavailable" : `${balance} ITEM`);
  await expect(inventory).toContainText(balance === null ? "No successful GCAF reading" : "ET");
  if (stale)
    await expect(inventory).toContainText(
      balance === null ? "Stock unavailable" : "Stale GCAF balance",
    );
}

test("one certificate action uses the same GCAF balance through failure, staleness and recovery", async ({
  page,
  context,
}) => {
  test.setTimeout(240000);
  await context.route("https://gadashboard.com/**", (route) => route.abort());
  await cache(130);
  await checkStock(page, 130, null);
  await cache(130, "current", true);
  await checkStock(page, 130, "May run out soon");
  await page.goto("/dashboard");
  await expect(page.locator(".business-attention")).toContainText(
    "historical GCAF orders: 130 certificates over 2 days",
  );
  await cache(86);
  await checkStock(page, 86, "Reorder now");
  await cache(0);
  await checkStock(page, 0, "Reorder now");
  await cache(130, "failed", true);
  await checkStock(page, 130, null);
  await cache(86, "stale", true);
  await checkStock(page, 86, "Verify certificate stock", true);
  await cache(null);
  await checkStock(page, null, "Verify certificate stock", true);
  await cache(130);
  await checkStock(page, 130, null);
  await page.goto("/dashboard");
  await page.screenshot({ path: path.join(output, "dashboard-desktop.jpg"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(output, "dashboard-mobile.jpg"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("overdue invoices, the old exceptions link, responsive navigation and role restrictions stay correct", async ({
  page,
  browser,
}) => {
  test.setTimeout(180000);
  const dealer = await db.dealership.create({
    data: {
      code: "ALERT-SYNTH",
      name: "Synthetic alert dealer",
      billingAddress: "Synthetic fixture only",
    },
  });
  const invoices = [];
  const approver = await db.user.findFirstOrThrow({ where: { role: "ADMIN", active: true } });
  for (const [label, dueDate] of [
    ["OVERDUE", fixture.earlier],
    ["WITHIN-TERMS", fixture.tomorrow],
  ]) {
    invoices.push(
      await db.dealerInvoice.create({
        data: {
          number: `QP-${fixture.today.slice(0, 4)}-${label === "OVERDUE" ? "9801" : "9802"}`,
          dealershipId: dealer.id,
          issueDate: fixture.earlier,
          dueDate,
          state: "SENT",
          sentDate: fixture.earlier,
          deliveryReference: "Synthetic fixture; nothing sent",
          notes: "Disposable alert verification only.",
          subtotalCents: 1000,
          taxBps: 0,
          taxCents: 0,
          totalCents: 1000,
          snapshot: {
            name: dealer.name,
            code: dealer.code,
            billingAddress: dealer.billingAddress,
            termsDays: 30,
            termsReference: "Synthetic only",
            contacts: [],
          },
          createdBy: fixture.actorId,
          approvedBy: approver.id,
          approvedAt: new Date(),
        },
      }),
    );
  }
  await cache(130);
  await page.goto("/overview");
  await expect(page).toHaveURL(/\/dashboard#attention-heading$/);
  await expect(
    page.locator(".business-attention").locator(`a[href^="/invoices/${invoices[0].id}"]`),
  ).toHaveCount(1);
  await expect(
    page.locator(".business-attention").locator(`a[href^="/invoices/${invoices[1].id}"]`),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", {
      name: "Archived operations reports",
      exact: true,
    }),
  ).toHaveAttribute("href", "/summaries");
  await expect(
    page.getByRole("navigation", { name: "Main navigation" }).locator('a[href="/overview"]'),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open navigation menu", exact: true }).click();
  await expect(
    page.getByRole("navigation", { name: "Main navigation" }).locator('a[href="/overview"]'),
  ).toHaveCount(0);
  await page.goto("/invoices");
  const groups = page.locator(
    "details.invoice-dealership-group:not([open]) > summary",
  );
  for (const summary of await groups.all().then((items) => items.reverse()))
    await summary.click();
  await expect(
    page.getByText(`QP-${fixture.today.slice(0, 4)}-9802`, { exact: true }),
  ).toBeVisible();
  for (const role of ["ADMIN", "EMPLOYEE", "BOOKKEEPER"]) {
    const context = await browser.newContext({
      storageState: path.join(privateDir, `${role}.json`),
    });
    const restricted = await context.newPage();
    await restricted.goto("/overview");
    await expect(restricted).toHaveURL(role === "ADMIN" ? /\/dashboard$/ : /\/login$/);
    await expect(
      restricted.getByRole("link", {
        name: "Archived operations reports",
        exact: true,
      }),
    ).toHaveCount(0);
    if (role !== "ADMIN") {
      await restricted.goto("/certificates");
      await expect(restricted).toHaveURL(/\/login$/);
    }
    await context.close();
  }
});
