import { test, expect } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
const directory = process.env.E2E_PRIVATE_DIR!;
const screenshots = path.resolve("../../generated-artifacts/billing");
mkdirSync(screenshots, { recursive: true });
const fixture = JSON.parse(
  readFileSync(path.join(directory, "billing.json"), "utf8"),
) as {
  dealerId: string;
  emptyId: string;
  missingTermsId: string;
  archivedId: string;
  date: string;
};

test("shared billing builder saves actual drafts from both entry points and preserves list context", async ({
  page,
}) => {
  test.setTimeout(240000);
  const listPath = "/invoices?q=Billing&status=DRAFT&page=2";
  await page.goto(listPath);
  await expect(page.getByText("Page 2 of", { exact: false })).toBeVisible();
  await page.getByRole("link", { name: "New invoice", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Search active dealerships" })
    .fill("Billing fixture Account");
  await page
    .getByRole("button", { name: "Find dealership", exact: true })
    .click();
  await page
    .getByRole("link", { name: "Billing fixture Account → Create invoice" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Billing fixture Account", exact: true }),
  ).toBeVisible();
  const wizard = page.locator("#create-invoice");
  await expect(
    wizard.getByRole("heading", { name: "Add services", exact: true }),
  ).toBeVisible();
  await expect(
    wizard.getByText("Filter saved services (optional)"),
  ).toHaveCount(0);
  await expect(wizard.getByLabel("Service date from")).toHaveCount(0);
  await expect(wizard.getByLabel("Service date through")).toHaveCount(0);
  await expect(
    wizard.getByRole("button", { name: "Upload VIR PDFs", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .locator("body")
      .getByRole("button", { name: "Upload VIR PDFs", exact: true }),
  ).toHaveCount(1);
  await wizard.getByRole("checkbox").first().check();
  await wizard.getByRole("button", { name: "Next services" }).click();
  await expect(wizard).toContainText("Page 2 of");
  await wizard.getByRole("checkbox").first().check();
  await expect(wizard.getByRole("status")).toContainText("2 selected");
  await expect(wizard.getByRole("status")).toContainText("$30.00");
  await wizard
    .getByRole("button", { name: "Review invoice", exact: true })
    .click();
  await expect(
    wizard.getByRole("heading", { name: "Bill to Billing fixture Account" }),
  ).toBeVisible();
  await expect(wizard).toContainText("Due date:");
  await page.screenshot({
    path: path.join(screenshots, "desktop-invoice-review.png"),
    fullPage: true,
  });
  await wizard
    .getByRole("textbox", { name: "Invoice notes" })
    .fill("Synthetic saved draft");
  await wizard.getByRole("button", { name: "Back to services" }).click();
  await expect(wizard.getByRole("status")).toContainText("2 selected");
  await wizard
    .getByRole("button", { name: "Review invoice", exact: true })
    .click();
  await wizard.getByRole("button", { name: "Continue to save draft" }).click();
  await wizard.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page).toHaveURL(/\/invoices\/(?!new)[^?]+\?from=/);
  await expect(
    page.getByRole("heading", { name: /Invoice QP-/ }),
  ).toBeVisible();
  const invoiceHeading = page.locator(".invoice-page-heading");
  const archiveButton = invoiceHeading.getByRole("button", {
    name: "Archive invoice",
  });
  const deleteDraftButton = invoiceHeading.getByRole("button", {
    name: "Delete draft invoice",
  });
  await expect(archiveButton).toBeVisible();
  await expect(archiveButton).toHaveAttribute(
    "data-tooltip",
    "Archive invoice",
  );
  await expect(deleteDraftButton).toBeVisible();
  await expect(deleteDraftButton).toHaveAttribute(
    "data-tooltip",
    "Delete draft invoice",
  );
  await expect(
    invoiceHeading.locator(".invoice-header-actions").locator("form"),
  ).toHaveCount(3);
  await expect(invoiceHeading).toContainText("Invoice QP-");
  await expect(page.locator(".bw-next")).toHaveCount(0);
  const sendPane = page.getByRole("region", {
    name: "Send invoice",
    exact: true,
  });
  await expect(sendPane.getByLabel("Invoice issue date")).toBeVisible();
  await expect(
    sendPane.getByRole("button", { name: "Save issue date" }),
  ).toHaveCount(0);
  await expect(page.locator(".bw-figures")).toContainText("$30.00");
  await page
    .getByRole("link", { name: "Back to invoice list", exact: true })
    .click();
  await expect(page).toHaveURL(/q=Billing/);
  await expect(page).toHaveURL(/page=2/);
  await expect(page).toHaveURL(/status=DRAFT/);

  await page.goto(`/invoices?dealershipId=${fixture.dealerId}`);
  const dealershipInvoices = page.locator("details.invoice-dealership-group");
  await expect(dealershipInvoices).toHaveCount(1);
  await expect(dealershipInvoices.locator("summary")).toContainText(
    "Billing fixture Account",
  );
  await expect(dealershipInvoices.getByRole("table")).toBeHidden();
  await dealershipInvoices.locator("summary").click();
  await expect(dealershipInvoices.getByRole("table")).toBeVisible();

  await page.goto("/dealerships?q=Billing&partners=active");
  await page
    .locator(`a[href^="/invoices/new?dealershipId=${fixture.dealerId}"]`)
    .click();
  await expect(page).toHaveURL(new RegExp(`dealershipId=${fixture.dealerId}`));
  await expect(wizard).toHaveAttribute("aria-busy", "false");
  // Previous selections were allocated by the first draft. Refresh/remove stale tab input safely.
  const remove = wizard.getByRole("button", {
    name: "Remove unavailable selections",
  });
  if (await remove.count()) await remove.click();
  await wizard.getByRole("checkbox").first().check();
  await wizard
    .getByRole("button", { name: "Review invoice", exact: true })
    .click();
  await wizard.getByRole("button", { name: "Continue to save draft" }).click();
  await wizard.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page).toHaveURL(/\/invoices\/(?!new)[^?]+/);
  await expect(page.locator(".bw-figures")).toContainText("$15.00");
  await page.reload();
  await expect(page.locator(".bw-figures")).toContainText("$15.00");
});

test("billing handles empty, missing terms, stale selection, archives, phone and role restrictions", async ({
  page,
  browser,
}) => {
  test.setTimeout(240000);
  await page.goto(`/invoices/new?dealershipId=${fixture.emptyId}`);
  await expect(
    page.getByRole("heading", { name: "No eligible unbilled services" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Record completed service", exact: true }),
  ).toBeVisible();
  await page.goto(`/invoices/new?dealershipId=${fixture.missingTermsId}`);
  await expect(page.getByRole("alert")).toContainText("Only an owner");
  await page.locator("#create-invoice").getByRole("checkbox").first().check();
  await page
    .getByRole("button", { name: "Review invoice", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Continue to save draft" }),
  ).toBeDisabled();
  await page.goto(`/invoices/new?dealershipId=${fixture.dealerId}`);
  const wizard = page.locator("#create-invoice");
  await expect(wizard).toHaveAttribute("aria-busy", "false");
  const remove = wizard.getByRole("button", {
    name: "Remove unavailable selections",
  });
  if (await remove.count()) await remove.click();
  await wizard
    .getByRole("button", { name: "Clear selection" })
    .click()
    .catch(() => {});
  await wizard.getByRole("checkbox").first().check();
  await wizard
    .getByRole("button", { name: "Review invoice", exact: true })
    .click();
  await wizard
    .getByRole("textbox", { name: "Invoice notes" })
    .fill("Keep this note after stale save");
  await wizard.getByRole("button", { name: "Continue to save draft" }).click();
  const db = new PrismaClient();
  try {
    const service = await db.dealerService.findFirstOrThrow({
      where: {
        dealershipId: fixture.dealerId,
        invoiceId: null,
        voidDate: null,
      },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    });
    await db.dealerService.update({
      where: { id: service.id },
      data: {
        voidDate: fixture.date,
        voidReason: "Synthetic concurrency fixture",
      },
    });
    await wizard
      .getByRole("button", { name: "Save draft", exact: true })
      .click();
    await expect(wizard.getByRole("status")).toContainText("A service changed");
    await expect(wizard).toContainText("Keep this note after stale save");
    await wizard
      .getByRole("button", { name: "Refresh service eligibility" })
      .click();
    await expect(wizard.getByRole("alert")).toContainText("no longer eligible");
  } finally {
    await db.$disconnect();
  }
  await page.goto(`/invoices?view=archived&dealershipId=${fixture.dealerId}`);
  await page
    .locator("details.invoice-dealership-group > summary")
    .filter({ hasText: "Billing fixture Account" })
    .click();
  await expect(page.getByRole("link", { name: /QP-.*0111/ })).toBeVisible();
  await page.getByRole("link", { name: /QP-.*0111/ }).click();
  await expect(page).toHaveURL(new RegExp(fixture.archivedId));
  await expect(
    page.getByRole("button", { name: "Restore invoice" }),
    await page.locator("main").innerText(),
  ).toBeVisible();
  await page.goto(`/invoices?dealershipId=${fixture.dealerId}&page=5`);
  await expect(page.getByText(/of 5/)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dealerships?q=Billing");
  const openAccount = page.getByRole("link", {
    name: "Open Billing fixture Account account",
    exact: true,
  });
  await expect(openAccount).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await openAccount.focus();
  await expect(openAccount).toBeFocused();
  await page.keyboard.press("Enter");
  // This is the first cold compilation of the existing account route in this private Next server.
  await expect(page).toHaveURL(/\/dealerships\/[^?]+/, { timeout: 45000 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: path.join(screenshots, "mobile-dealership-account.png"),
    fullPage: true,
  });
  await page.goto(`/invoices/new?dealershipId=${fixture.dealerId}`);
  await expect(wizard).toHaveAttribute("aria-busy", "false");
  await wizard
    .getByRole("button", { name: "Remove unavailable selections" })
    .click();
  await wizard.getByRole("checkbox").first().focus();
  await page.keyboard.press("Space");
  await wizard
    .getByRole("button", { name: "Review invoice", exact: true })
    .click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const managerContext = await browser.newContext({
    storageState: path.join(directory, "ADMIN.json"),
  });
  const manager = await managerContext.newPage();
  await manager.goto(
    `${process.env.E2E_BASE_URL}/invoices/new?dealershipId=${fixture.missingTermsId}`,
  );
  await expect(manager.getByRole("alert")).toContainText("Only an owner");
  await manager.goto(
    `${process.env.E2E_BASE_URL}/dealerships/${fixture.missingTermsId}?section=billing`,
  );
  await expect(
    manager.getByRole("button", { name: "Authorize dealership terms" }),
  ).toHaveCount(0);
  await managerContext.close();
  const anonymousContext = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const anonymous = await anonymousContext.newPage();
  await anonymous.goto(`${process.env.E2E_BASE_URL}/invoices/new`);
  await expect(anonymous).toHaveURL(/\/login/);
  await anonymousContext.close();
});
