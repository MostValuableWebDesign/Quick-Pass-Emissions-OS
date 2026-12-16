import { expect, test } from "@playwright/test";
import { businessDate } from "../../src/lib/time";
import { login } from "./workflow-helpers";

function mondayOf(today: string) {
  const date = new Date(`${today}T12:00:00Z`);
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 1 - weekday);
  return date.toISOString().slice(0, 10);
}

test("owner can select a pay day and range without a transaction history panel", async ({
  page,
}) => {
  const today = businessDate();
  const rangeStart = mondayOf(today);
  await login(page, "owner@example.test");
  await page.goto("/payroll");
  const overview = page.getByRole("region", { name: "Employee pay overview" });
  await expect(overview).toBeVisible();
  await expect(overview.getByRole("table", { name: "Employee pay summary" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pay transaction history" })).toHaveCount(0);
  await expect(overview.locator('input[name="start"]')).toHaveValue(today);
  await expect(overview.locator('input[name="end"]')).toHaveValue(today);
  await expect(overview.getByRole("button", { name: "Single day" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await overview.getByRole("button", { name: "Date range" }).click();
  await expect(overview.locator('input[name="start"]')).toHaveValue(rangeStart);
  await expect(overview.locator('input[name="end"]')).toHaveValue(today);
  await overview.getByRole("button", { name: "Apply dates" }).click();
  await expect(page).toHaveURL(/mode=range/);
  await expect(overview.getByRole("button", { name: "Date range" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  if (rangeStart !== today) {
    if (rangeStart.slice(0, 7) !== today.slice(0, 7))
      await overview.getByRole("button", { name: "Previous month" }).click();
    await overview.getByTestId(`pay-day-${rangeStart}`).click();
    await expect(overview.getByRole("button", { name: "Apply dates" })).toBeDisabled();
    if (rangeStart.slice(0, 7) !== today.slice(0, 7))
      await overview.getByRole("button", { name: "Next month" }).click();
    await overview.getByTestId(`pay-day-${today}`).click();
    await overview.getByRole("button", { name: "Apply dates" }).click();
    await expect(page).toHaveURL(new RegExp(`start=${rangeStart}.*end=${today}`));
    await expect(overview.locator('input[name="start"]')).toHaveValue(rangeStart);
    await expect(overview.locator('input[name="end"]')).toHaveValue(today);
  }

  await overview.getByRole("button", { name: "Single day" }).click();
  await expect(overview.locator('input[name="start"]')).toHaveValue(today);
  await expect(overview.locator('input[name="end"]')).toHaveValue(today);
  await overview.getByRole("button", { name: "Apply dates" }).click();
  await expect(page).toHaveURL(new RegExp(`start=${today}.*end=${today}.*mode=single`));
  await expect(overview.locator('input[name="start"]')).toHaveValue(today);
  await expect(overview.locator('input[name="end"]')).toHaveValue(today);
});
