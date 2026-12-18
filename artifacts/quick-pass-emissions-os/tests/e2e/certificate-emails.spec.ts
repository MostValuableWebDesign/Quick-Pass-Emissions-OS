import { test, expect } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";
import { save } from "./workflow-helpers";

assertOwnedDatabase(process.env);
const db = new PrismaClient();
const directory = process.env.E2E_PRIVATE_DIR!;
let fixture: { actorId: string; scope: string; today: string; earlier: string };
async function sink() {
  return JSON.parse(
    await readFile(path.join(directory, "certificate-email-sink.json"), "utf8"),
  ) as {
    messages: { to: string[]; text: string; subject: string; key: string }[];
  };
}
async function cache(value: number, stale = false) {
  await db.auditLog.create({
    data: {
      actorId: fixture.actorId,
      entityId: fixture.scope,
      action: "CERTIFICATE_PORTAL_BALANCE",
      details: {
        balance: value,
        checkedAt: new Date(Date.now() - (stale ? 11 * 60_000 : 1000)).toISOString(),
        station: "GA102539 - QUICK PASS EMISSIONS INC",
        analyzer: "HT111411",
      },
    },
  });
}
async function run() {
  // Separate worker process on every check: no open page or in-memory incident
  // state drives delivery, and the synthetic provider sink survives restarts.
  let output = "";
  try {
    const result = await promisify(execFile)("pnpm", ["exec", "tsx", "scripts/jobs.ts"], {
      cwd: process.cwd(),
      env: process.env,
      timeout: 60000,
      maxBuffer: 100000,
    });
    output = result.stdout;
  } catch (error) {
    if (error && typeof error === "object" && "stdout" in error)
      output = String(error.stdout);
  }
  return output;
}
test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(path.join(directory, "certificate-emails.json"), "utf8"));
  await db.business.update({
    where: { id: "quick-pass" },
    data: { environmentIntegrations: true },
  });
  await db.certificateAlertSchedule.upsert({
    where: { id: "certificate-alerts" },
    create: {
      id: "certificate-alerts",
      enabled: false,
      intervalHours: 1,
      updatedBy: fixture.actorId,
    },
    update: {
      enabled: false,
      nextDueAt: null,
      leaseToken: null,
      leaseUntil: null,
    },
  });
  const settingData = {
    configured: true,
    operatingDays: [1, 2, 3, 4, 5, 6, 7],
    operatingHours: Object.fromEntries(
      [1, 2, 3, 4, 5, 6, 7].map((day) => [String(day), { open: "00:00", close: "23:59" }]),
    ),
  };
  const namedSetting = await db.businessSetting.findUnique({ where: { id: "business" } });
  if (namedSetting) {
    await db.businessSetting.update({ where: { id: "business" }, data: settingData });
  } else {
    const existingSetting = await db.businessSetting.findFirst({ select: { id: true } });
    if (existingSetting) {
      await db.businessSetting.update({
        where: { id: existingSetting.id },
        data: { ...settingData, id: "business" },
      });
    } else {
      await db.businessSetting.create({ data: { ...settingData, id: "business" } });
    }
  }
  await db.auditLog.createMany({
    data: [
      {
        actorId: fixture.actorId,
        entityId: fixture.scope,
        action: "CERTIFICATE_ALERT_THRESHOLD_V2",
        details: { threshold: 86 },
      },
      {
        actorId: fixture.actorId,
        entityId: fixture.scope,
        action: "CERTIFICATE_ORDER_HISTORY_CACHED",
        details: {
          checkedAt: new Date().toISOString(),
          orders: [fixture.earlier, fixture.today].map((saleDate, i) => ({
            transactionId: `8100${i}`,
            analyzer: "HT111411",
            quantity: 124,
            saleDate,
            saleTime: "08:00 AM",
            analyzerFlag: "Yes",
          })),
        },
      },
    ],
  });
  await cache(124);
});
test.afterAll(async () => db.$disconnect());
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) return;
  const output = path.resolve("../../generated-artifacts/certificate-emails");
  await mkdir(output, { recursive: true });
  await page.screenshot({ path: path.join(output, "ui-failure.jpg"), fullPage: true });
});

test("owner opts in, background jobs deliver only to a test sink, and incident retries and opt-out persist", async ({
  page,
  browser,
}) => {
  test.setTimeout(240000);
  const output = path.resolve("../../generated-artifacts/certificate-emails");
  await mkdir(output, { recursive: true });
  const savedState = async () => ({
    schedule: await db.certificateAlertSchedule.findMany(),
    policies: await db.reminderPolicy.findMany({ orderBy: { id: "asc" } }),
    changes: await db.auditLog.count({
      where: {
        action: {
          in: [
            "LOW_VOLUME_ALERT_SETTINGS",
            "CERTIFICATE_MONITOR_SCHEDULE_REVISED",
            "CERTIFICATE_EMAIL_POLICY_REVISED",
            "REMINDER_POLICY_REVISED",
          ],
        },
      },
    }),
    deliveries: await db.certificateAlertEmail.count(),
  });
  const beforeEditing = await savedState();
  await page.goto(
    "/automation/reminders?deliveryPage=2#certificate-delivery-history",
  );
  await expect(page).toHaveURL(
    /\/automation\/reminders\?deliveryPage=2#certificate-delivery-history$/,
  );
  await expect(page.locator(".reminder-history-disclosure")).toHaveAttribute(
    "open",
    "",
  );
  await page.goto("/automation");
  const certificateCard = page.getByRole("region", { name: "Certificate monitoring", exact: true });
  await expect(certificateCard).toContainText("86 certificates");
  await expect(page.getByText("Background job setup", { exact: true })).toHaveCount(0);
  const thresholdLink = certificateCard.getByRole("link", {
    name: "Settings → Low certificate alert",
  });
  await expect(thresholdLink).toHaveAttribute("href", "/settings");
  await expect(thresholdLink.locator("xpath=..")).toContainText("Reorder at");
  const schedulePanel = page
    .locator(".schedule-row")
    .filter({
      has: page.getByRole("heading", {
        name: "Certificate stock and email alerts",
        exact: true,
      }),
    });
  await expect(
    schedulePanel.getByRole("switch", {
      name: "Certificate stock and email alerts schedule",
      exact: true,
    }),
  ).toHaveAttribute("aria-checked", "false");
  const openScheduleEditor = async () => {
    const editButton = schedulePanel.getByRole("button", {
      name: "Edit schedule",
      exact: true,
    });
    if ((await editButton.getAttribute("aria-expanded")) !== "true") {
      await editButton.click();
    }
  };
  await openScheduleEditor();
  const scheduleForm = schedulePanel.locator(".schedule-editor form").filter({
    has: page.getByRole("button", {
      name: "Save certificate schedule",
      exact: true,
    }),
  });
  const maintenance = page
    .locator("details.reminder-policy-row:visible")
    .filter({ has: page.locator(".reminder-policy-name", { hasText: /^Maintenance$/ }) });
  await expect(maintenance).not.toHaveAttribute("open", "");
  await maintenance.locator("summary").click();
  await maintenance.getByLabel("Advance notice days before due").fill("12");
  await maintenance.getByLabel("Escalate after days overdue").fill("3");
  const staffing = page.getByRole("region", { name: "Low-volume staffing alert", exact: true });
  const editStaffingAlert = staffing.getByText("Edit alert", { exact: true });
  const staffingEnabled = (await editStaffingAlert.count()) > 0;
  if (staffingEnabled) {
    await editStaffingAlert.click();
    await staffing.getByLabel("Send alert email to").fill("invalid");
    await staffing.getByRole("button", { name: "Save staffing alert", exact: true }).click();
    await expect(staffing.getByText("Enter a valid email address.", { exact: true })).toBeVisible();
  } else {
    await expect(staffing).toContainText("Enable Staffing alerts in Business Features");
  }
  await scheduleForm.getByLabel("Schedule status").selectOption("true");
  await scheduleForm.getByLabel("Check frequency").selectOption("4");
  expect(await savedState()).toEqual(beforeEditing);
  expect((await sink()).messages).toHaveLength(0);
  await page.reload();
  await openScheduleEditor();
  await expect(scheduleForm.getByLabel("Schedule status")).toHaveValue("false");
  if (staffingEnabled) {
    await expect(staffing.getByLabel("Send alert email to")).not.toHaveValue("invalid");
  } else {
    await expect(staffing).toContainText("Enable Staffing alerts in Business Features");
  }
  await scheduleForm.getByLabel("Schedule status").selectOption("true");
  await scheduleForm.getByLabel("Check frequency").selectOption("4");
  await save(scheduleForm, "Save certificate schedule");
  await page.reload();
  await openScheduleEditor();
  await expect(
    scheduleForm.getByRole("combobox", { name: "Check frequency", exact: true }),
  ).toHaveValue("4");
  await expect(schedulePanel).toContainText("No automatic check recorded yet");
  await expect(page.getByText("Background job setup", { exact: true })).toHaveCount(0);
  const panel = page.getByRole("region", { name: "Send certificate emails", exact: true });
  await expect(panel).toContainText("Email alerts are off");
  const form = panel.locator("form").filter({
    has: page.getByRole("button", { name: "Save email settings", exact: true }),
  });
  await form.getByLabel("Certificate email alerts", { exact: true }).selectOption("true");
  await form.getByRole("button", { name: "Save email settings", exact: true }).click();
  await expect(
    form.getByText("Select at least one recipient before enabling email alerts."),
  ).toBeVisible();
  await expect(panel.getByLabel("Minutes to trust a stock count")).toHaveCount(0);
  await form.getByRole("checkbox", { name: /Regression Owner/ }).check();
  await save(form, "Save email settings");
  await page.reload();
  await expect(form.getByLabel("Certificate email alerts", { exact: true })).toHaveValue("true");
  await page.screenshot({ path: path.join(output, "policy-desktop.jpg"), fullPage: true });
  await page.goto("/automation/daily-email");
  await page.getByText("Preview today’s owner report", { exact: true }).click();
  await expect(page.getByText(/Verified balance: 124 certificates/).first()).toBeVisible();
  await expect(page.getByText(/historical GCAF orders/).first()).toBeVisible();
  expect((await sink()).messages).toHaveLength(0);
  await db.certificateAlertSchedule.update({
    where: { id: "certificate-alerts" },
    data: { nextDueAt: new Date(Date.now() - 60_000) },
  });
  await cache(86);
  await run();
  await run();
  expect((await sink()).messages).toHaveLength(1);
  expect((await sink()).messages[0].subject).toContain("Reorder now");
  expect((await sink()).messages[0].text).toContain("Verified balance: 86");
  await cache(0);
  await run();
  expect((await sink()).messages).toHaveLength(1); // Same incident, not a second copy.
  await cache(124);
  await run();
  await cache(86);
  await run();
  expect((await sink()).messages).toHaveLength(2); // A new incident after recovery.
  await cache(124);
  await db.auditLog.create({
    data: {
      actorId: fixture.actorId,
      entityId: fixture.scope,
      action: "CERTIFICATE_PORTAL_LOOKUP_FAILED",
      details: { message: "Synthetic failure within freshness window." },
    },
  });
  await run();
  expect((await sink()).messages).toHaveLength(2);
  await cache(124, true);
  await run();
  await run();
  expect((await sink()).messages).toHaveLength(3);
  expect((await sink()).messages[2].subject).toContain("Verify certificate stock");
  await cache(124);
  await run();
  expect(
    await db.certificateEmailIncident.count({ where: { kind: "STALE", closedAt: null } }),
  ).toBe(0);
  await page.goto("/automation");
  await expect(panel).toContainText("ACCEPTED");
  await form.getByLabel("Certificate email alerts", { exact: true }).selectOption("false");
  await save(form, "Save email settings");
  await cache(0);
  await run();
  expect((await sink()).messages).toHaveLength(3);
  const owner = await db.user.findUniqueOrThrow({ where: { id: fixture.actorId } });
  expect(
    (await sink()).messages.every(
      (message) => message.to.length === 1 && message.to[0] === owner.email,
    ),
  ).toBe(true);
  const manager = await browser.newContext({ storageState: path.join(directory, "ADMIN.json") });
  const restricted = await manager.newPage();
  await restricted.goto("/automation/reminders");
  await expect(restricted).toHaveURL(/\/dashboard$/);
  await manager.close();
  await page.goto("/automation");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(form).toBeVisible();
  await maintenance.locator("summary").click();
  const advance = maintenance.getByLabel("Advance notice days before due");
  await advance.fill("");
  await maintenance.getByRole("button", { name: "Save maintenance policy" }).click();
  await expect(maintenance.getByText("Enter a whole number from 0 to 365.").first()).toBeVisible();
  await maintenance.getByLabel("Policy status").selectOption("false");
  await advance.fill("12");
  await maintenance.getByLabel("Escalate after days overdue").fill("3");
  await save(maintenance.locator("form"), "Save maintenance policy");
  await page.reload();
  await maintenance.locator("summary").click();
  await expect(advance).toHaveValue("12");
  await expect(maintenance.getByLabel("Escalate after days overdue")).toHaveValue("3");
  expect((await sink()).messages).toHaveLength(3);
  await page.screenshot({ path: path.join(output, "policy-mobile.jpg"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.evaluate(() => window.scrollTo(0, 0));
  const marker = await page.evaluate(() => {
    const value = crypto.randomUUID();
    (window as Window & { pullRefreshTestMarker?: string }).pullRefreshTestMarker = value;
    return value;
  });
  const dispatchPull = (distance: number) =>
    page.evaluate((delta) => {
      const main = document.getElementById("main");
      if (!main) throw new Error("Main page area is missing.");
      const touchAt = (clientY: number) =>
        new Touch({ identifier: 1, target: main, clientX: 120, clientY });
      const start = touchAt(100);
      const end = touchAt(100 + delta);
      main.dispatchEvent(
        new TouchEvent("touchstart", {
          bubbles: true,
          cancelable: true,
          touches: [start],
          targetTouches: [start],
          changedTouches: [start],
        }),
      );
      main.dispatchEvent(
        new TouchEvent("touchmove", {
          bubbles: true,
          cancelable: true,
          touches: [end],
          targetTouches: [end],
          changedTouches: [end],
        }),
      );
      main.dispatchEvent(
        new TouchEvent("touchend", {
          bubbles: true,
          cancelable: true,
          touches: [],
          targetTouches: [],
          changedTouches: [end],
        }),
      );
    }, distance);
  await page.evaluate(() => window.scrollTo(0, 100));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await dispatchPull(150);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as Window & { pullRefreshTestMarker?: string }).pullRefreshTestMarker,
      ),
    )
    .toBe(marker);
  await page.evaluate(() => window.scrollTo(0, 0));
  await dispatchPull(50);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as Window & { pullRefreshTestMarker?: string }).pullRefreshTestMarker,
      ),
    )
    .toBe(marker);
  const refreshed = page.waitForEvent("load");
  await dispatchPull(150);
  await refreshed;
  await expect(
    page.getByRole("heading", { name: "Automated Schedules" }),
  ).toBeVisible();

  await page.setViewportSize({ width: 820, height: 1024 });
  await page.evaluate(() => window.scrollTo(0, 0));
  const tabletReload = page.waitForEvent("load");
  await dispatchPull(150);
  await tabletReload;
  await expect(
    page.getByRole("heading", { name: "Automated Schedules" }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("reminder policy fields hydrate on repeated protected page loads", async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  page.on("console", (message) => {
    if (message.type() === "error" && message.text().includes("Element type is invalid"))
      errors.push("Invalid rendered element");
  });
  for (let visit = 0; visit < 12; visit++) {
    await page.goto("/automation");
    await expect(
      page.getByRole("heading", { name: "Automated Schedules" }),
    ).toBeVisible();
    const certificateRow = page.locator(".schedule-row").filter({
      has: page.getByRole("heading", {
        name: "Certificate stock and email alerts",
        exact: true,
      }),
    });
    await certificateRow
      .getByRole("button", { name: "Edit schedule", exact: true })
      .click();
    await expect(
      certificateRow.getByRole("button", {
        name: "Save certificate schedule",
        exact: true,
      }),
    ).toBeEnabled();
  }
  expect(errors).toEqual([]);
});
