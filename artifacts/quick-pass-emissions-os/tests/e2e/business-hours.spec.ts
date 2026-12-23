import { expect, test, type Page } from "@playwright/test";
import { login } from "./workflow-helpers";

async function verifyBusinessSettingsLayout(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/settings");

  const hoursGrid = page.locator(".settings-hours-grid");
  const hoursCards = hoursGrid.locator(":scope > .settings-panel");
  const featureGroups = page
    .getByTestId("business-feature-groups")
    .filter({ visible: true });
  const featureForm = page.locator("form").filter({
    has: page.getByRole("button", { name: "Save business features", exact: true }),
  });
  const saveFeatures = featureForm.getByRole("button", {
    name: "Save business features",
    exact: true,
  });
  const payroll = featureForm.getByRole("checkbox", { name: /Payroll tracking/ });
  const payday = featureForm.locator('[name="paydayWeekday"]');

  async function saveFeatureSettings() {
    await saveFeatures.click();
    await expect(featureForm.getByRole("status")).toHaveText("Business features saved.");
  }

  async function setTheme(dark: boolean) {
    const html = page.locator("html");
    const alreadyDark = await html.evaluate((node) => node.classList.contains("dark"));
    if (alreadyDark === dark) return;
    await page.goto("/settings/account");
    await page
      .getByRole("button", { name: dark ? "Switch to dark theme" : "Switch to light theme" })
      .click();
    await expect(page.locator("html")).toHaveClass(dark ? /dark/ : /light/);
    await page.goto("/settings");
  }

  await expect(page.getByRole("heading", { name: "Hours & closures" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Emissions & certificates" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "GCAF connection" })).toBeVisible();
  await expect(featureGroups.getByRole("heading")).toHaveText([
    "Team & payroll",
    "Station services",
    "App-wide",
    "Communications & marketing",
  ]);
  await expect(
    featureGroups.getByText(
      /Email and payment connections remain business-specific/,
    ),
  ).toBeVisible();
  await expect(hoursCards).toHaveCount(2);
  const desktopHours = await Promise.all(
    (await hoursCards.all()).map((card) => card.boundingBox()),
  );
  expect(desktopHours[0]!.x + desktopHours[0]!.width).toBeLessThan(desktopHours[1]!.x);
  expect(
    await featureGroups.evaluate(
      (node) => getComputedStyle(node).gridTemplateColumns.split(" ").length,
    ),
  ).toBe(2);

  const wasPayrollEnabled = await payroll.isChecked();
  const originalPayday = await payday.inputValue();
  if (!wasPayrollEnabled) await payroll.check();
  await expect(payday).toBeVisible();
  await payday.selectOption("5");
  await saveFeatureSettings();
  await page.reload();
  await expect(payroll).toBeChecked();
  await expect(payday).toHaveValue("5");

  await payroll.uncheck();
  await expect(payday).toBeHidden();
  await expect(payday).toHaveValue("5");
  await saveFeatureSettings();
  await page.reload();
  await expect(payroll).not.toBeChecked();
  await expect(payday).toHaveValue("5");

  await payroll.check();
  await expect(payday).toHaveValue("5");
  await payday.selectOption(originalPayday);
  await saveFeatureSettings();
  await page.reload();
  if (!wasPayrollEnabled) {
    await payroll.uncheck();
    await expect(payday).toHaveValue(originalPayday);
    await saveFeatureSettings();
  }
  await expect(payroll).toHaveJSProperty("checked", wasPayrollEnabled);
  await expect(payday).toHaveValue(originalPayday);

  await page.screenshot({
    path: "../../generated-artifacts/business-settings-desktop-light.png",
    fullPage: true,
  });
  await setTheme(true);
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.screenshot({
    path: "../../generated-artifacts/business-settings-desktop-dark.png",
    fullPage: true,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  const phoneHours = await Promise.all((await hoursCards.all()).map((card) => card.boundingBox()));
  expect(phoneHours[0]!.y + phoneHours[0]!.height).toBeLessThan(phoneHours[1]!.y);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    .toBe(true);
  expect(
    await featureGroups.evaluate(
      (node) => getComputedStyle(node).gridTemplateColumns.split(" ").length,
    ),
  ).toBe(1);
  await page.screenshot({
    path: "../../generated-artifacts/business-settings-phone-dark.png",
    fullPage: true,
  });

  await saveFeatureSettings();
  await page.screenshot({
    path: "../../generated-artifacts/business-settings-save-feedback-dark.png",
    fullPage: true,
  });
  await setTheme(false);
  await expect(page.locator("html")).toHaveClass(/light/);
  await page.screenshot({
    path: "../../generated-artifacts/business-settings-phone-light.png",
    fullPage: true,
  });
}

test("hours remain visible after saving, support whole-week setup and preserve daily exceptions", async ({
  page,
}) => {
  await login(page, "owner@example.test");
  await page.goto("/settings");
  const save = page.getByRole("button", { name: "Save business hours", exact: true });
  const form = page.locator("form").filter({ has: save });
  const setup = page.getByLabel("Hours setup", { exact: true });
  const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  for (const day of days) await page.getByRole("checkbox", { name: day, exact: true }).check();
  await page.getByRole("checkbox", { name: "Sunday", exact: true }).uncheck();
  await setup.selectOption("shared");

  async function setTime(label: string, hour: string, minute: string, period: string) {
    await page.getByLabel(`${label} hour`, { exact: true }).selectOption(hour);
    await page.getByLabel(`${label} minute`, { exact: true }).selectOption(minute);
    await page.getByLabel(`${label} AM or PM`, { exact: true }).selectOption(period);
  }
  async function submit(message = "Saved successfully.") {
    const response = page.waitForResponse(
      (result) =>
        result.request().method() === "POST" && new URL(result.url()).pathname === "/settings",
    );
    await save.click();
    await response;
    await expect(save).toBeEnabled();
    await expect(form.getByRole("status")).toHaveText(message);
  }
  async function checkDays() {
    for (const day of days)
      await expect(page.getByRole("checkbox", { name: day, exact: true })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Sunday", exact: true })).not.toBeChecked();
  }

  await setTime("All open days opening time", "9", "00", "AM");
  await setTime("All open days closing time", "8", "00", "AM");
  await submit("Closing time must be later than opening time.");
  await expect(page.getByLabel("All open days closing time hour", { exact: true })).toHaveValue(
    "8",
  );
  await checkDays();
  await setTime("All open days closing time", "6", "00", "PM");
  await submit();
  // Verify the actual displayed controls BEFORE a reload (native action-form
  // reset previously made saved hours appear blank, and could erase a second save).
  await expect(page.getByLabel("All open days opening time hour", { exact: true })).toHaveValue(
    "9",
  );
  await expect(page.getByLabel("All open days closing time hour", { exact: true })).toHaveValue(
    "6",
  );
  await expect(page.getByLabel("All open days closing time AM or PM", { exact: true })).toHaveValue(
    "PM",
  );
  await checkDays();
  await submit();
  await page.reload();
  await expect(setup).toHaveValue("shared");
  await expect(page.getByLabel("All open days opening time hour", { exact: true })).toHaveValue(
    "9",
  );
  await expect(page.getByLabel("All open days closing time AM or PM", { exact: true })).toHaveValue(
    "PM",
  );
  await checkDays();
  await page.screenshot({
    path: "../../generated-artifacts/business-hours-bulk.png",
    fullPage: true,
  });

  await setup.selectOption("individual");
  for (let day = 1; day <= 6; day++) {
    await expect(form.locator(`input[name="openTime${day}"]`)).toHaveValue("09:00");
    await expect(form.locator(`input[name="closeTime${day}"]`)).toHaveValue("18:00");
  }
  await setTime("Monday opening time", "7", "15", "AM");
  await setTime("Monday closing time", "5", "45", "PM");
  await setTime("Saturday closing time", "2", "00", "PM");
  await submit();
  await expect(page.getByLabel("Monday opening time hour", { exact: true })).toHaveValue("7");
  await expect(page.getByLabel("Monday opening time minute", { exact: true })).toHaveValue("15");
  await checkDays();
  await page.reload();
  await expect(setup).toHaveValue("individual");
  await expect(form.locator('input[name="openTime1"]')).toHaveValue("07:15");
  await expect(form.locator('input[name="closeTime1"]')).toHaveValue("17:45");
  await expect(form.locator('input[name="openTime2"]')).toHaveValue("09:00");
  await expect(form.locator('input[name="closeTime2"]')).toHaveValue("18:00");
  await expect(form.locator('input[name="closeTime6"]')).toHaveValue("14:00");
  await checkDays();
  await page.screenshot({
    path: "../../generated-artifacts/business-hours-verified.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const control of await form.locator("select").all()) {
    const bounds = await control.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  }
  await setup.selectOption("shared");
  await page.screenshot({
    path: "../../generated-artifacts/business-hours-mobile.png",
    fullPage: true,
  });
  await verifyBusinessSettingsLayout(page);
});
