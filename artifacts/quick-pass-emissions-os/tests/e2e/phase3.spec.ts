import { test, expect, type Page, type Locator } from "@playwright/test";
import { login } from "./workflow-helpers";
function form(page: Page, button: string) {
  return page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: button, exact: true }) });
}

async function save(
  f: Locator,
  button: string,
  disappears = false,
  expected: string | RegExp = "Saved successfully.",
) {
  const response = f
    .page()
    .waitForResponse(
      (r) => r.request().method() === "POST" && !!r.request().headers()["next-action"],
    );
  await f.getByRole("button", { name: button, exact: true }).click();
  await response;
  if (disappears) await expect(f).toHaveCount(0);
  else await expect(f.getByRole("status")).toHaveText(expected);
}
test("emissions equipment, management-recorded issue and reviewed repair", async ({
  page,
  browser,
}) => {
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": "198.51.100.31" });
  const employeeContext = await browser.newContext({
      extraHTTPHeaders: { "x-forwarded-for": "198.51.100.32" },
    }),
    employee = await employeeContext.newPage();
  await login(page, "owner@example.test");
  await login(employee, "manager@example.test");
  await page.goto("/vendors");
  await page.getByRole("button", { name: "Add vendor", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Add vendor" })).toBeVisible();
  let f = form(page, "Add vendor");
  await f.getByLabel("Vendor name").fill("E2E Verified Vendor");
  await f.getByLabel("Phone number").fill("555-555-0123");
  await f.getByLabel("Services provided").fill("Fixture analyzer service");
  await save(f, "Add vendor", true);
  const vendorCard = page.locator("section.card").filter({ hasText: "E2E Verified Vendor" });
  await expect(vendorCard.locator(".badge").filter({ hasText: "Unconfirmed" })).toHaveCount(0);
  await page.getByRole("link", { name: "E2E Verified Vendor", exact: true }).click();
  f = form(page, "Update verified contact");
  await f.getByLabel("Verified contact person / department").fill("Fixture support desk");
  await f.getByLabel("Verified phone", { exact: false }).fill("555-555-0123");
  await f
    .getByLabel("Business reference / contact verification evidence")
    .fill("e2e-contact-reference");
  await f.getByLabel("Contact verification date").fill("2026-10-01");
  await f.getByLabel("Change reason").fill("E2E checked contact");
  await save(f, "Update verified contact");
  await page.goto("/equipment");
  f = form(page, "Register equipment");
  await f.getByLabel("Equipment name").fill("E2E Analyzer");
  await f.getByLabel("Equipment category").selectOption("ANALYZER");
  await f.getByLabel("Service vendor").selectOption({ label: "E2E Verified Vendor" });
  await save(f, "Register equipment");
  await employee.goto("/maintenance");
  await expect(employee).toHaveURL(/\/maintenance$/);
  await expect(
    employee.getByRole("heading", {
      name: "Report a maintenance issue",
      exact: true,
    }),
  ).toBeVisible();
  f = form(employee, "Report maintenance issue");
  const target = f.locator('select[name="equipmentId"]');
  const option = target.locator("option").filter({ hasText: "E2E Analyzer" });
  await expect(option).toHaveCount(1);
  await target.selectOption((await option.getAttribute("value")) as string);
  await f.getByLabel("Issue title").fill("E2E analyzer fault");
  await f.getByLabel("Issue details").fill("E2E leak reported from assigned work area");
  await save(f, "Report maintenance issue");
  await employee.getByRole("link", { name: "E2E analyzer fault", exact: true }).click();
  await expect(employee).toHaveURL(/\/maintenance\/[^/]+$/);
  const ticketUrl = employee.url();
  await expect(
    employee.getByRole("heading", { name: "E2E analyzer fault", exact: true }),
  ).toBeVisible();
  await expect(employee.getByRole("heading", { name: "Assignment & deadline" })).toBeVisible();
  await page.goto(ticketUrl);
  f = form(page, "Update maintenance assignment");
  await f.getByLabel("Assigned employee").selectOption({ label: "Demo Al" });
  await f.getByLabel("Assigned vendor").selectOption({ label: "E2E Verified Vendor" });
  await f.getByLabel("Change reason").fill("E2E assigned repair");
  await save(f, "Update maintenance assignment");
  await employee.reload();
  f = form(employee, "Save maintenance progress");
  await f.getByLabel("Maintenance work status").selectOption("AWAITING_REVIEW");
  await f.getByLabel("Work performed / findings").fill("E2E serviced analyzer");
  await f.getByLabel("Work update / review reason").fill("E2E work ready for inspection");
  await save(f, "Save maintenance progress");
  await page.reload();
  f = form(page, "Save maintenance progress");
  await f.getByLabel("Maintenance work status").selectOption("COMPLETED");
  await f.getByLabel("Actual repair cost", { exact: false }).fill("2500");
  await f.getByLabel("Work update / review reason").fill("E2E verified hose replacement");
  await save(f, "Save maintenance progress", true);
  await expect(page.getByText("Recorded repair cost: $25.00 USD", { exact: true })).toBeVisible();
  await employee.reload();
  await expect(employee.getByText("E2E serviced analyzer", { exact: true })).toBeVisible();
  await expect(employee.getByText("Recorded repair cost", { exact: false })).toBeVisible();
  await expect(employee.getByRole("heading", { name: "Maintenance history" })).toBeVisible();
  await page.goto("/maintenance/plans");
  await expect(page).toHaveURL(/\/maintenance$/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Maintenance", exact: true })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  await employee.goto(ticketUrl);
  await employee.setViewportSize({ width: 390, height: 844 });
  await expect(
    employee.getByRole("heading", { name: "E2E analyzer fault", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => employee.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  await employeeContext.close();
});
