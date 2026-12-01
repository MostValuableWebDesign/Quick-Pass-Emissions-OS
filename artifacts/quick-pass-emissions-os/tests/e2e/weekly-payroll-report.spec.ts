import { expect, test } from "@playwright/test";
import { login } from "./workflow-helpers";

test("weekly payroll reports are owner-only and provide a manual PDF action", async ({ page }) => {
  await login(page, "owner@example.test");
  await page.goto("/payroll/reports");
  await expect(page.getByRole("heading", { name: "Weekly payroll reports" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Latest completed week" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate latest weekly PDF" })).toBeVisible();
  await expect(
    page.getByText(/Optional email goes only to the signed-in owner account:/),
  ).toBeVisible();
  await expect(page.getByText(/will not email it automatically/)).toBeVisible();

  await login(page, "manager@example.test");
  await page.goto("/payroll/reports");
  await expect(page).toHaveURL(/\/dashboard$/);
});
