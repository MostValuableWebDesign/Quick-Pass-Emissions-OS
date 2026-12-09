import { expect, test } from "@playwright/test";
import { login } from "./workflow-helpers";

test("owner edits a precise weekly target and the manager keeps personal scheduling", async ({
  page,
}) => {
  await login(page, "owner@example.test");
  await page.goto("/automation");
  for (const name of ["Station operations", "Reports", "Billing & payroll"])
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();

  const brief = page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: "Georgia Weekly Brief", exact: true }) });
  await expect(brief.getByRole("button", { name: "Save schedule" })).toBeHidden();
  await brief.getByText("Edit schedule", { exact: true }).click();
  await brief.getByLabel("Weekday").selectOption("2");
  await brief.getByLabel("Run time (Eastern)").fill("10:37");
  await expect(brief.getByText(/Every Tuesday at 10:37 a.m. Eastern\./)).toBeVisible();
  await brief.getByRole("button", { name: "Save schedule" }).click();
  await expect(
    brief.getByText("Every Tuesday at 10:37 a.m. Eastern", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    brief.getByText("Every Tuesday at 10:37 a.m. Eastern", { exact: true }),
  ).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => localStorage.setItem("theme", "dark"));
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(brief.getByText("Edit schedule", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Configure daily owner email" }).click();
  await expect(page.getByText(/Delivery is on hold/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Current Replit deployment pricing" })).toBeVisible();

  await login(page, "manager@example.test");
  await page.goto("/automation");
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/notes?view=summaries");
  await expect(page.getByText("Automatic in-app summaries")).toBeVisible();
});
