import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";
import { test, expect, type Page, type Locator } from "@playwright/test";
import { login } from "./workflow-helpers";
function form(page: Page, button: string) {
  return page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: button, exact: true }) });
}

async function save(f: Locator, button: string, disappears = false) {
  const response = f
    .page()
    .waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        !!r.request().headers()["next-action"],
    );
  await f.getByRole("button", { name: button, exact: true }).click();
  await response;
  if (disappears) await expect(f).toHaveCount(0);
  else await expect(f.getByRole("status")).toHaveText("Saved successfully.");
}
test("dealer billing, reviewed terms and invoice, receipts, reversals, aging and finance exports", async ({
  page,
  browser,
}) => {
  await page
    .context()
    .setExtraHTTPHeaders({ "x-forwarded-for": "198.51.100.41" });
  const bookContext = await browser.newContext({
      extraHTTPHeaders: { "x-forwarded-for": "198.51.100.42" },
    }),
    book = await bookContext.newPage();
  const employeeContext = await browser.newContext({
      extraHTTPHeaders: { "x-forwarded-for": "198.51.100.43" },
    }),
    employee = await employeeContext.newPage();
  await employeeContext.clearCookies();
  await login(page, "owner@example.test");
  await login(book, "preparer@example.test");
  await book.goto("/dealerships");
  await book
    .getByRole("button", { name: "Add dealership", exact: true })
    .click();
  await expect(
    book.getByRole("dialog", { name: "Add dealership" }),
  ).toBeVisible();
  let f = form(book, "Add dealership");
  await f.getByLabel("Dealership name").fill("E2E Dealership");
  await f
    .getByLabel("Street address", { exact: true })
    .fill("Illustrative E2E billing desk");
  await save(f, "Add dealership", true);
  await book.getByRole("link", { name: "E2E Dealership", exact: true }).click();
  await expect(
    book.getByRole("heading", { name: "E2E Dealership", exact: true }),
  ).toBeVisible();
  const dealerUrl = book.url();
  await expect(
    book.getByRole("button", { name: "Authorize dealership terms" }),
  ).toHaveCount(0);
  await page.goto(dealerUrl);
  await page
    .getByRole("link", { name: "Billing settings", exact: true })
    .first()
    .click();
  await page.getByText("Authorize billing terms", { exact: true }).click();
  f = form(page, "Authorize dealership terms");
  await f.getByLabel("Payment terms · days after issue").fill("30");
  await f.getByLabel("Default service rate · integer USD cents").fill("1000");
  await f.getByLabel("Authorized tax", { exact: false }).fill("750");
  await f
    .getByLabel("Verified contract / tax authorization source")
    .fill("E2E hypothetical contract and tax setting");
  await expect(f.locator("textarea[name=termsReference]")).toHaveValue(
    "E2E hypothetical contract and tax setting",
  );
  await save(f, "Authorize dealership terms");
  await page
    .getByRole("navigation", { name: "Dealership sections" })
    .getByRole("link", { name: "Contacts" })
    .click();
  await page.getByRole("button", { name: "Add contact", exact: true }).click();
  f = page.getByRole("dialog", { name: "Add contact" }).locator("form");
  await f.getByLabel("Contact person").fill("E2E Billing Contact");
  await f.getByLabel("Contact email").fill("billing@example.test");
  await f.getByLabel("Contact responsibility").fill("Accounts payable");
  await f
    .getByLabel("Contact source / checked reference")
    .fill("E2E fixture contact source");
  await save(f, "Add contact", true);
  await expect(
    page.getByRole("heading", { name: "E2E Billing Contact" }),
  ).toBeVisible();
  await book.reload();
  await book
    .getByRole("navigation", { name: "Dealership sections" })
    .getByRole("link", { name: "Unbilled services" })
    .click();
  await book
    .getByText("Record a completed service manually", { exact: true })
    .click();
  f = form(book, "Record service");
  await f.getByLabel("Service date").fill("2026-02-01");
  await f.getByLabel("Service description").fill("E2E completed emissions");
  await f.getByLabel("Quantity").fill("10");
  await f
    .getByLabel("Reference (stock, VIN or test ID)")
    .fill("e2e-dealer-services");
  await f
    .getByLabel("Evidence / how it was verified")
    .fill("E2E manual completed service evidence");
  await save(f, "Record service");
  await book
    .getByRole("link", { name: "Create invoice", exact: true })
    .first()
    .click();
  const wizard = book.locator("#create-invoice");
  await wizard.getByRole("checkbox").first().check();
  await wizard
    .getByRole("button", { name: "Review invoice", exact: true })
    .click();
  await wizard.getByLabel("Invoice issue date").fill("2026-02-02");
  await expect(wizard).toContainText("$107.50");
  await wizard.getByRole("button", { name: "Continue to save draft" }).click();
  await wizard.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(book).toHaveURL(/\/invoices\/(?!new)[^?]+\?from=/);
  await expect(
    book.getByRole("heading", { name: /Invoice QP-2026-\d{4,}/ }),
  ).toBeVisible();
  const invoiceUrl = book.url();
  const id = new URL(invoiceUrl).pathname.split("/").pop()!;

  // The old /finance forms now redirect. Exercise their authorization and
  // amounts through the actual ledger services on the browser-created draft.
  assertOwnedDatabase(process.env);
  const { runInBusiness } = await import("../../src/lib/tenancy/scope");
  const { db } = await import("../../src/lib/db");
  const finance = await import("../../src/modules/finance/service");
  const date = "2026-02-03";
  const evidence = "Synthetic evidence for independent review";
  await runInBusiness("quick-pass", async () => {
    const invoice = await db.dealerInvoice.findUniqueOrThrow({ where: { id } });
    expect(invoice.totalCents).toBe(10750);
    const preparer = (
      await db.user.findFirstOrThrow({ where: { name: "Preparation Manager" } })
    ).id;
    const owner = (
      await db.user.findFirstOrThrow({ where: { name: "Regression Owner" } })
    ).id;
    const approval = {
      id,
      version: invoice.version,
      date,
      decision: "APPROVE",
      reason: evidence,
    };
    await expect(finance.reviewInvoice(preparer, approval)).rejects.toThrow(
      /different owner or manager/i,
    );
    await finance.reviewInvoice(owner, approval);
    await finance.reviewInvoice(owner, {
      ...approval,
      version: invoice.version + 1,
      decision: "SENT",
      reference: "Synthetic delivery",
    });
    const payment = await finance.recordDealerPayment(preparer, {
      invoiceId: id,
      date,
      amountCents: 4000,
      reference: "e2e-dealer-receipt",
      evidence,
    });
    const aging = async () =>
      (await finance.financeReport(owner, { start: date, end: "2026-10-10" }))
        .aging;
    expect(await aging()).toContainEqual(
      expect.objectContaining({ remainingCents: 6750 }),
    );
    await finance.reverseDealerPayment(owner, {
      id: payment.id,
      date,
      reference: "e2e-dealer-reversal",
      evidence,
    });
    expect(await aging()).toContainEqual(
      expect.objectContaining({ remainingCents: 10750, bucket: "91+ days" }),
    );
    const expense = await finance.recordEntry(preparer, {
      direction: "EXPENSE",
      basis: "MANUAL",
      category: "UTILITIES",
      amountCents: 2500,
      date,
      reference: "e2e-utility-expense",
      description: "E2E utility bill paid",
      evidence,
      separateRecord: true,
    });
    await finance.reviewEntry(owner, {
      id: expense.id,
      version: expense.version,
      decision: "VERIFY",
      reason: evidence,
    });
    expect(
      (await db.financeEntry.findUniqueOrThrow({ where: { id: expense.id } }))
        .verifiedBy,
    ).toBe(owner);
  });
  const response = await page.request.get(
    "/api/finance/export?dataset=dealer-payments&start=2026-02-01&end=2026-10-10",
  );
  expect(response.status()).toBe(200);
  const csv = await response.text();
  expect(csv).toContain('"-4000"');
  expect(csv).toContain('"e2e-dealer-reversal"');
  for (const path of ["/finance", "/finance/reports"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/dashboard$/);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(invoiceUrl);
  await expect(
    page.getByRole("heading", { name: /Invoice QP-/ }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    )
    .toBe(true);
  for (const path of [
    "/dealerships",
    dealerUrl,
    invoiceUrl,
    "/finance",
    "/finance/reports",
  ]) {
    await employee.goto(path);
    await expect(employee).toHaveURL(/\/login$/);
    await expect(
      employee.getByText("Private account notes", { exact: true }),
    ).toHaveCount(0);
  }
  const denied = await employee.request.get(
    "/api/finance/export?dataset=entries&start=2026-01-01&end=2026-10-10",
    { maxRedirects: 0 },
  );
  expect(denied.status()).toBe(307);
  expect(denied.headers().location).toBe("/login");
  expect(denied.headers()["content-disposition"]).toBeUndefined();
  await bookContext.close();
  await employeeContext.close();
});
