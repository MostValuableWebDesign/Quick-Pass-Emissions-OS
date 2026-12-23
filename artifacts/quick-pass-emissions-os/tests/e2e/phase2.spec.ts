import { test, expect } from "@playwright/test";
import { login } from "./workflow-helpers";

test("payroll hides retired panels and certificate inventory displays current station evidence", async ({
  page,
  browser,
}) => {
  await page
    .context()
    .setExtraHTTPHeaders({ "x-forwarded-for": "198.51.100.11" });
  const preparerContext = await browser.newContext({
    extraHTTPHeaders: { "x-forwarded-for": "198.51.100.12" },
  });
  const preparer = await preparerContext.newPage();
  await login(page, "owner@example.test");
  await login(preparer, "preparer@example.test");

  await page.goto("/payroll?start=2026-10-01&end=2026-10-04");
  await expect(
    page.getByRole("heading", { name: "Employee pay overview" }),
  ).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Employee pay summary" }),
  ).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Pay transactions" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Date range" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("pay-day-2026-10-05").click();
  await page.getByTestId("pay-day-2026-10-06").click();
  await page.getByRole("button", { name: "Apply dates" }).click();
  await expect(page).toHaveURL(/start=2026-10-05.*end=2026-10-06/);
  await expect(page.getByTestId("pay-date-selection")).toHaveText(
    "Oct 5, 2026 — Oct 6, 2026",
  );
  for (const retiredHeading of [
    "Payroll periods",
    "Record personal daily tests",
    "Authorize a pay arrangement",
    "Authorize commission policy",
    "Daily counts · review",
  ]) {
    await expect(
      page.getByRole("heading", { name: retiredHeading, exact: true }),
    ).toHaveCount(0);
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/certificates");
  // Manual ledger controls have been replaced by station insights. Exercise
  // both sides of the approval in the owned setup and its CSV in phase5.
  for (const view of [page, preparer]) {
    await view.goto("/certificates");
    await expect(
      view.getByRole("heading", { name: "Certificate inventory" }),
    ).toBeVisible();
    if (view === page)
      await expect(view.getByTestId("certificate-insights")).toBeVisible();
    else {
      await expect(
        view.getByText(/belong to a station that is not assigned to you/),
      ).toBeVisible();
      await expect(view.getByTestId("certificate-insights")).toHaveCount(0);
    }
    await expect(
      view.getByRole("button", { name: "Submit purchase review" }),
    ).toHaveCount(0);
  }
  await page.goto("/dashboard");
  await expect(
    page.getByRole("heading", { name: "Needs attention", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Certificate reorder needed",
      exact: true,
    }),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    )
    .toBe(true);
  await preparerContext.close();
});
