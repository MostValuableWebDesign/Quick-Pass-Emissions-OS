import { expect, test } from "@playwright/test";
import { login } from "./workflow-helpers";

test("owners download a PDF for selected payroll dates from the payroll page", async ({ page }) => {
  await login(page, "owner@example.test");
  await page.goto("/payroll");

  await expect(page.getByRole("heading", { name: "Payroll & commissions" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Download payroll PDF for the selected dates" }),
  ).toBeVisible();
  await expect(page.getByText(/Any employee testing activity/)).toHaveCount(0);
  await expect(page.getByText(/\d+ employees? (?:are|is) excluded from payroll/)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open weekly reports" })).toHaveCount(0);

  const heading = page.getByRole("heading", { name: "Employee pay overview" });
  const downloadButton = page.getByRole("button", {
    name: "Download payroll PDF for the selected dates",
  });
  await expect(downloadButton.locator("xpath=..")).toHaveClass(/card-heading/);
  await expect(page.locator(".payroll-calendar-download")).toHaveCount(0);
  const [headingBox, buttonBox] = await Promise.all([
    heading.boundingBox(),
    downloadButton.boundingBox(),
  ]);
  expect(headingBox).not.toBeNull();
  expect(buttonBox).not.toBeNull();
  expect(buttonBox!.x).toBeGreaterThan(headingBox!.x + headingBox!.width);
  expect(
    Math.abs(buttonBox!.y + buttonBox!.height / 2 - (headingBox!.y + headingBox!.height / 2)),
  ).toBeLessThan(2);

  const calendar = page.locator(".payroll-calendar");
  const selection = page.locator(".payroll-calendar-selection");
  const dateForm = page.locator("#payroll-date-filter");
  const [calendarBox, selectionBox, formBox] = await Promise.all([
    calendar.boundingBox(),
    selection.boundingBox(),
    dateForm.boundingBox(),
  ]);
  expect(calendarBox).not.toBeNull();
  expect(selectionBox).not.toBeNull();
  expect(formBox).not.toBeNull();
  expect(selectionBox!.y).toBeGreaterThan(calendarBox!.y + calendarBox!.height);
  expect(calendarBox!.width).toBeGreaterThan(formBox!.width * 0.8);

  const downloadPromise = page.waitForEvent("download");
  await downloadButton.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /^Quick-Pass-Payroll-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.pdf$/,
  );

  await page.setViewportSize({ width: 390, height: 844 });
  const [mobileCalendar, mobileSelection, mobileForm, mobileHeading, mobileButton] =
    await Promise.all([
      calendar.boundingBox(),
      selection.boundingBox(),
      dateForm.boundingBox(),
      heading.boundingBox(),
      downloadButton.boundingBox(),
    ]);
  expect(mobileCalendar).not.toBeNull();
  expect(mobileSelection).not.toBeNull();
  expect(mobileForm).not.toBeNull();
  expect(mobileHeading).not.toBeNull();
  expect(mobileButton).not.toBeNull();
  expect(mobileSelection!.y).toBeGreaterThan(mobileCalendar!.y + mobileCalendar!.height);
  expect(mobileCalendar!.width).toBeGreaterThan(mobileForm!.width * 0.8);
  expect(mobileButton!.x).toBeGreaterThan(mobileHeading!.x + mobileHeading!.width);
  expect(
    Math.abs(
      mobileButton!.y + mobileButton!.height / 2 - (mobileHeading!.y + mobileHeading!.height / 2),
    ),
  ).toBeLessThan(2);

  await page.goto("/payroll/reports");
  await expect(page).toHaveURL(/\/payroll\/reports$/);
  await expect(
    page.getByRole("heading", { name: "Weekly payroll reports", exact: true }),
  ).toBeVisible();

  await login(page, "manager@example.test");
  await page.goto("/payroll/reports");
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(
    page.getByRole("heading", { name: "Weekly payroll reports", exact: true }),
  ).toHaveCount(0);
  await page.goto("/payroll");
  await expect(page.getByRole("button", { name: "Download PDF" })).toHaveCount(0);
});
