import { expect, test } from "@playwright/test";
import { login } from "./workflow-helpers";

test("owners download a PDF for selected payroll dates from the payroll page", async ({ page }) => {
  await login(page, "owner@example.test");
  await page.goto("/payroll");

  await expect(page.getByRole("heading", { name: "Payroll & commissions" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download PDF" })).toBeVisible();
  await expect(page.getByText(/Any employee testing activity/)).toHaveCount(0);
  await expect(page.getByText(/\d+ employees? (?:are|is) excluded from payroll/)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open weekly reports" })).toHaveCount(0);

  const calendar = page.locator(".payroll-calendar");
  const selection = page.locator(".payroll-calendar-selection");
  const downloadPanel = page.locator(".payroll-calendar-download");
  const [calendarBox, selectionBox, downloadBox] = await Promise.all([
    calendar.boundingBox(),
    selection.boundingBox(),
    downloadPanel.boundingBox(),
  ]);
  expect(calendarBox).not.toBeNull();
  expect(selectionBox).not.toBeNull();
  expect(downloadBox).not.toBeNull();
  expect(selectionBox!.y).toBeGreaterThan(calendarBox!.y + calendarBox!.height);
  expect(downloadBox!.x).toBeGreaterThan(calendarBox!.x + calendarBox!.width);

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /^Quick-Pass-Payroll-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.pdf$/,
  );

  await page.setViewportSize({ width: 390, height: 844 });
  const [mobileCalendar, mobileSelection, mobileDownload] = await Promise.all([
    calendar.boundingBox(),
    selection.boundingBox(),
    downloadPanel.boundingBox(),
  ]);
  expect(mobileCalendar).not.toBeNull();
  expect(mobileSelection).not.toBeNull();
  expect(mobileDownload).not.toBeNull();
  expect(mobileSelection!.y).toBeGreaterThan(mobileCalendar!.y + mobileCalendar!.height);
  expect(mobileDownload!.y).toBeGreaterThan(mobileSelection!.y + mobileSelection!.height);

  await page.goto("/payroll/reports");
  await expect(page).toHaveURL(/\/payroll$/);

  await login(page, "manager@example.test");
  await page.goto("/payroll");
  await expect(page.getByRole("button", { name: "Download PDF" })).toHaveCount(0);
});
