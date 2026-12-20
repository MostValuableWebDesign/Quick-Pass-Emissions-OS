import { expect, test } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";
import { login } from "./workflow-helpers";

test("owner controls hourly automation and sees server-backed status across layouts and themes", async ({
  page,
}) => {
  test.setTimeout(120_000);
  assertOwnedDatabase(process.env);
  const db = new PrismaClient();
  try {
    const fixture = JSON.parse(
      await readFile(
        path.join(process.env.E2E_PRIVATE_DIR!, "workflow.json"),
        "utf8",
      ),
    );
    const owner = await db.user.findUniqueOrThrow({
      where: { email: fixture.accounts["owner@example.test"] },
    });
    const businessId = owner.businessId ?? "quick-pass";
    const initialPersonal = await db.personalSummarySchedule.findUnique({
      where: { userId: owner.id },
      select: { enabled: true },
    });
    const initialBriefDelivery = await db.workspaceJobSchedule.findUnique({
      where: { businessId_kind: { businessId, kind: "BRIEF_DELIVERY" } },
      select: { enabled: true },
    });
    const personalEnabled = initialPersonal?.enabled ?? false;
    const briefDeliveryEnabled = initialBriefDelivery?.enabled ?? true;
    const tomorrow = new Date(Date.now() + 24 * 60 * 60_000)
      .toISOString()
      .slice(0, 10);
    await db.summarySchedule.create({
      data: {
        businessId,
        key: "daily",
        revision: 1,
        frequency: "DAILY",
        weekday: 1,
        openDaysOnly: false,
        time: "19:00",
        nextDate: tomorrow,
        createdBy: owner.id,
      },
    });
    // Seed a historical active rule with a newer inactive revision. Only the
    // latest active due-date rule may make the reminder row ready.
    const dueKinds = ["MAINTENANCE", "CERTIFICATION", "DEALER"];
    await db.reminderPolicy.updateMany({
      where: { businessId, kind: { in: dueKinds } },
      data: { active: false },
    });
    const previousRule = await db.reminderPolicy.findFirst({
      where: { businessId, kind: "MAINTENANCE" },
      orderBy: { revision: "desc" },
    });
    const rule = {
      businessId,
      kind: "MAINTENANCE",
      advanceDays: 7,
      escalationDays: 1,
      recipients: [owner.id],
      escalationRecipients: [owner.id],
      createdBy: owner.id,
    };
    await db.reminderPolicy.create({
      data: {
        ...rule,
        revision: (previousRule?.revision ?? 0) + 1,
        active: true,
      },
    });
    const inactiveRule = await db.reminderPolicy.create({
      data: {
        ...rule,
        revision: (previousRule?.revision ?? 0) + 2,
        active: false,
      },
    });
    await db.dealerCollectionPolicy.upsert({
      where: { businessId },
      create: { businessId },
      update: { enabled: false, enabledAt: null },
    });
    const initialCollectionMail = await db.dealerCollectionMail.count({
      where: { businessId },
    });
    await login(page, "owner@example.test");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/automation");
    const runner = page.getByRole("region", { name: "Hourly runner status" });
    const master = page.getByRole("switch", {
      name: "Hourly automation schedule",
    });
    const hourly = page.getByRole("region", {
      name: "Hourly automation",
      exact: true,
    });
    const reminders = hourly.getByRole("article", {
      name: "In-app due-date reminders",
    });
    const daily = hourly.getByRole("article", { name: "Daily summary" });
    const weekly = hourly.getByRole("article", { name: "Weekly summary" });
    const collections = hourly.getByRole("article", {
      name: "Dealership collections",
    });
    const collectionSwitch = collections.getByRole("switch", {
      name: "Dealership collections schedule",
    });
    const nextRun = (row: typeof reminders) =>
      row.locator(".schedule-row-field").filter({
        has: page.getByText("Next run", { exact: true }),
      });
    const reports = page.getByRole("region", { name: "Other reports" });
    const personal = reports.getByRole("article", {
      name: "Personal Notes summaries",
    });
    const briefDelivery = reports.getByRole("article", {
      name: "Georgia Weekly Brief",
    });
    const policies = page.getByRole("region", {
      name: "Reminder and alert status",
    });
    const reminderSwitch = reminders.getByRole("switch", {
      name: "In-app due-date reminders schedule",
    });
    const dailySwitch = daily.getByRole("switch", {
      name: "Daily summary schedule",
    });
    const personalSwitch = personal.getByRole("switch", {
      name: "Personal Notes summaries schedule",
    });
    const briefDeliverySwitch = briefDelivery.getByRole("switch", {
      name: "Georgia Weekly Brief schedule",
    });

    await expect(
      page.getByRole("heading", { name: "Automated Schedules" }),
    ).toBeVisible();
    await expect(master).toBeChecked();
    await expect(runner.getByText("Runner not verified yet.")).toBeVisible();
    await expect(
      runner.getByRole("link", { name: "Operator setup instructions" }),
    ).toBeVisible();
    await expect(runner.getByText(/Next check/)).toHaveCount(0);
    await expect(reminderSwitch).toBeChecked();
    await expect(dailySwitch).toBeChecked();
    await expect(
      reminders.getByText("Every hour", { exact: true }),
    ).toBeVisible();
    await expect(hourly.getByRole("article")).toHaveCount(4);
    await expect(hourly.getByText("Workspace master switch")).toBeVisible();
    await expect(
      page.getByRole("switch", { name: "Dealership collections schedule" }),
    ).toHaveCount(1);
    await expect(collections).toHaveAttribute("id", "dealer-collections");
    await expect(
      collections.getByRole("link", { name: "Collections policy" }),
    ).toHaveAttribute("href", "/invoices/collections/policy");
    await expect(
      reminders.getByRole("link", { name: "Edit reminder policies" }),
    ).toHaveAttribute("href", "/automation#notification-policies");
    await expect(
      reminders.getByRole("link", { name: /Dealer-facing emails/ }),
    ).toHaveAttribute("href", "#dealer-collections");
    await expect(nextRun(reminders)).toContainText("No active reminder rules");
    await expect(collectionSwitch).not.toBeChecked();
    await expect(
      collections.getByText("Email sender setup required"),
    ).toBeVisible();
    await collectionSwitch.click();
    await expect(collectionSwitch).toBeChecked();
    await expect(
      collections.getByText(/The collections sender is not configured/),
    ).toBeVisible();
    await expect(daily.getByText(/7:00 PM E[DS]T/)).toBeVisible();
    await expect(weekly.getByText("Setup required")).toBeVisible();
    await expect(weekly.getByRole("switch")).toHaveCount(0);
    await expect(
      policies.getByRole("article", { name: "Maintenance due-date reminders" }),
    ).toBeVisible();
    await expect(
      policies.getByRole("article", {
        name: "Certification due-date reminders",
      }),
    ).toBeVisible();
    await expect(
      policies.getByRole("article", {
        name: "Certificate stock and email alerts",
      }),
    ).toBeVisible();
    await expect(
      policies.getByRole("article", {
        name: "Certificate stock and email alerts",
      }),
    ).toContainText("Stock checks:");
    await expect(
      policies.getByRole("article", {
        name: "Certificate stock and email alerts",
      }),
    ).toContainText("Email alerts:");
    await expect(policies.getByRole("switch")).toHaveCount(0);

    await master.click();
    await expect(master).not.toBeChecked();
    await expect(runner.getByText("Paused for this workspace.")).toBeVisible();
    await expect(runner.getByText(/Next check/)).toHaveCount(0);
    await expect(dailySwitch).toBeChecked();
    for (const row of [reminders, daily, collections]) {
      await expect(row.getByRole("switch")).toBeChecked();
      await expect(nextRun(row)).toHaveText(/Paused by Hourly automation/);
    }
    await expect(nextRun(daily)).not.toContainText(/7:00 PM/);
    await page.reload();
    await expect(master).not.toBeChecked();
    await expect(dailySwitch).toBeChecked();
    await expect(collectionSwitch).toBeChecked();
    await reminderSwitch.click();
    await expect(reminderSwitch).not.toBeChecked();
    await expect(nextRun(reminders)).toHaveText(/Off/);
    await expect(nextRun(reminders)).not.toContainText(
      "Paused by Hourly automation",
    );
    await expect(dailySwitch).toBeChecked();
    await expect(collectionSwitch).toBeChecked();
    await reminderSwitch.click();
    await expect(reminderSwitch).toBeChecked();
    await expect(nextRun(reminders)).toContainText(
      "Paused by Hourly automation",
    );
    await master.click();
    await expect(master).toBeChecked();
    await expect(runner.getByText("Runner not verified yet.")).toBeVisible();

    await expect(nextRun(reminders)).toContainText("No active reminder rules");
    await expect(nextRun(daily)).toContainText(/7:00 PM/);
    await reminders.getByRole("link", { name: /Dealer-facing emails/ }).focus();
    await page.keyboard.press("Tab");
    await expect(reminderSwitch).toBeFocused();
    await expect(reminderSwitch).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("Space");
    await expect(reminderSwitch).not.toBeChecked();
    await expect(reminders.getByRole("status")).toHaveText(
      "In-app due-date reminders turned off.",
    );
    await expect(nextRun(reminders)).toContainText("Off");

    for (const [layout, width, height] of [
      ["desktop", 1440, 1000],
      ["phone", 390, 844],
    ] as const) {
      await page.setViewportSize({ width, height });
      for (const theme of ["light", "dark"]) {
        await page.evaluate(
          (value) => localStorage.setItem("theme", value),
          theme,
        );
        await page.reload();
        if (theme === "dark")
          await expect(page.locator("html")).toHaveClass(/dark/);
        else await expect(page.locator("html")).not.toHaveClass(/dark/);
        await expect(hourly).toBeVisible();
        await expect(nextRun(reminders)).toContainText("Off");
        await expect(dailySwitch).toBeChecked();
        await expect(
          weekly.getByRole("button", { name: "Set up schedule" }),
        ).toBeVisible();
        const desktopColumns = hourly.getByText("Controls", { exact: true });
        if (layout === "desktop") await expect(desktopColumns).toBeVisible();
        else await expect(desktopColumns).toBeHidden();
        for (const control of [
          master,
          reminderSwitch,
          collectionSwitch,
          daily.getByRole("button", { name: "Edit schedule" }),
          weekly.getByRole("button", { name: "Set up schedule" }),
          personalSwitch,
          briefDeliverySwitch,
        ]) {
          const bounds = await control.boundingBox();
          expect(bounds?.height).toBeGreaterThanOrEqual(44);
          expect(bounds!.x).toBeGreaterThanOrEqual(0);
          expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
        }
        expect(
          await hourly.evaluate((row) => row.scrollWidth),
        ).toBeLessThanOrEqual(width);
        expect((await master.boundingBox())!.width).toBeGreaterThan(
          (await reminderSwitch.boundingBox())!.width,
        );
        await expect(collectionSwitch).toBeChecked();
        if (
          process.env.E2E_JOB_SCHEDULES_ONLY === "1" &&
          process.env.E2E_SCHEDULES_CAPTURE_DIR
        ) {
          await mkdir(process.env.E2E_SCHEDULES_CAPTURE_DIR, {
            recursive: true,
          });
          await hourly.screenshot({
            path: path.join(
              process.env.E2E_SCHEDULES_CAPTURE_DIR,
              `${layout}-${theme}.png`,
            ),
            animations: "disabled",
            style: "nextjs-portal { visibility: hidden; }",
          });
        }
      }
    }

    await reminderSwitch.click();
    await expect(reminderSwitch).toBeChecked();
    await expect(nextRun(reminders)).toContainText("No active reminder rules");
    await db.reminderPolicy.create({
      data: { ...rule, revision: inactiveRule.revision + 1, active: true },
    });
    await page.reload();
    await expect(nextRun(reminders)).not.toContainText(
      "No active reminder rules",
    );
    await expect(nextRun(reminders)).toContainText(/E[DS]T/);

    await expect(personalSwitch).toHaveAttribute(
      "aria-checked",
      String(personalEnabled),
    );
    await personalSwitch.click();
    await expect(personalSwitch).toHaveAttribute(
      "aria-checked",
      String(!personalEnabled),
    );
    await page.reload();
    await expect(personalSwitch).toHaveAttribute(
      "aria-checked",
      String(!personalEnabled),
    );
    await expect(briefDeliverySwitch).toHaveAttribute(
      "aria-checked",
      String(briefDeliveryEnabled),
    );
    await briefDeliverySwitch.click();
    await expect(briefDeliverySwitch).toHaveAttribute(
      "aria-checked",
      String(!briefDeliveryEnabled),
    );
    await page.reload();
    await expect(briefDeliverySwitch).toHaveAttribute(
      "aria-checked",
      String(!briefDeliveryEnabled),
    );

    await daily.getByRole("button", { name: "Edit schedule" }).click();
    const hour = daily.getByLabel("Delivery hour");
    await expect(hour).toHaveValue("19:00");
    await expect(hour.locator('option[value$=":00"]')).toHaveCount(24);
    await expect(hour.locator("option")).toHaveCount(25);
    await daily
      .getByLabel("Summary time zone")
      .selectOption("America/Los_Angeles");
    await daily.getByRole("button", { name: "Save daily schedule" }).click();
    await expect(
      daily.getByText("Every day at 7:00 p.m. Pacific", { exact: true }),
    ).toBeVisible();

    await weekly.getByRole("button", { name: "Set up schedule" }).click();
    await expect(
      weekly.getByLabel("Delivery hour").locator('option[value$=":00"]'),
    ).toHaveCount(24);
    await expect(
      weekly.getByLabel("Delivery hour").locator("option"),
    ).toHaveCount(25);
    await weekly.getByLabel("Wednesday").check();
    await weekly.getByLabel("Delivery hour").selectOption("10:00");
    await weekly.getByLabel("Run on open days only").selectOption("false");
    await weekly.getByRole("button", { name: "Save weekly schedule" }).click();
    await expect(
      weekly.getByText(/Monday.*Wednesday.*10:00 a.m. Eastern/),
    ).toBeVisible();

    await daily.getByRole("button", { name: "Edit schedule" }).click();
    await weekly.getByRole("button", { name: "Edit schedule" }).click();
    const weeklySwitch = weekly.getByRole("switch");
    const switches = [
      reminderSwitch,
      dailySwitch,
      weeklySwitch,
      collectionSwitch,
    ];
    await master.click();
    await expect(master).not.toBeChecked();
    for (const row of [reminders, daily, weekly, collections]) {
      await expect(row.getByRole("switch")).toBeChecked();
      await expect(nextRun(row)).toContainText("Paused by Hourly automation");
    }
    if (process.env.E2E_SCHEDULES_CAPTURE_DIR) {
      await hourly.screenshot({
        path: path.join(
          process.env.E2E_SCHEDULES_CAPTURE_DIR,
          "phone-paused.png",
        ),
        animations: "disabled",
        style: "nextjs-portal { visibility: hidden; }",
      });
    }
    await master.click();
    await expect(master).toBeChecked();
    await expect(nextRun(weekly)).not.toContainText(
      "Paused by Hourly automation",
    );

    for (const control of switches) {
      await control.click();
      await expect(control).not.toBeChecked();
    }
    await page.reload();
    for (const control of switches) {
      await expect(control).not.toBeChecked();
      await control.click();
      await expect(control).toBeChecked();
    }
    await page.reload();
    for (const control of switches) await expect(control).toBeChecked();
    await expect(daily.getByText(/7:00 PM P[DS]T/)).toBeVisible();
    expect(await db.dealerCollectionMail.count({ where: { businessId } })).toBe(
      initialCollectionMail,
    );

    // Make the form version stale in the disposable fixture to exercise real failure feedback.
    await db.workspaceJobSchedule.update({
      where: { businessId_kind: { businessId, kind: "REMINDERS" } },
      data: { version: { increment: 1 } },
    });
    await reminderSwitch.click();
    await expect(reminders.getByRole("alert")).toHaveText(/schedule changed/i);
    await expect(reminderSwitch).toBeChecked();

    // Seed receipts only in the owned preview database. Status refresh must not invoke a job.
    const kind = "HOURLY_AUTOMATION";
    const hourMs = 60 * 60_000;
    const now = new Date();
    const slot = new Date(Math.floor(now.getTime() / hourMs) * hourMs);
    const staleSlot = new Date(slot.getTime() - hourMs);
    const expected = new Date(slot.getTime() + hourMs);
    const controlWhere = { businessId_kind: { businessId, kind } };
    const insertRun = (expectedAt: Date, startedAt: Date, status: string) =>
      db.workspaceJobRun.create({
        data: {
          businessId,
          kind,
          dueAt: expectedAt,
          startedAt,
          status,
          completedAt: status === "RUNNING" ? null : startedAt,
          detail: "Synthetic browser check",
        },
      });
    const focus = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await db.workspaceJobSchedule.update({ where: controlWhere, data: { nextDueAt: staleSlot } });
    await insertRun(staleSlot, staleSlot, "SUCCESS");
    await focus();
    await expect(runner.getByText("Waiting for runner.")).toBeVisible();
    await expect(runner.getByText(/Last successful check/)).toBeVisible();
    await expect(runner.getByText(/in \d+ min/)).toHaveCount(0);

    await page.clock.install();
    await insertRun(slot, slot, "SUCCESS");
    await focus();
    await expect(runner.getByText(/Next check .* Eastern · in \d+ min/)).toBeVisible();
    await expect(runner.getByText(/Last successful check .* Eastern/)).toBeVisible();

    await insertRun(expected, now, "RUNNING");
    await db.workspaceJobSchedule.update({
      where: controlWhere,
      data: { leaseUntil: new Date(now.getTime() + 10 * 60_000), leaseToken: "synthetic-lease" },
    });
    await page.clock.fastForward(expected.getTime() - now.getTime() + 2500);
    await expect(runner.getByText("Checking now…")).toBeVisible();
    await expect(runner.getByText(/in \d+ min/)).toHaveCount(0);

    await db.workspaceJobRun.update({
      where: { businessId_kind_dueAt: { businessId, kind, dueAt: expected } },
      data: { status: "FAILED", completedAt: now },
    });
    await focus();
    await expect(runner.getByText(/Last check failed/)).toBeVisible();
    const runHistory = page.locator("details.schedule-details:visible").filter({
      has: page.getByText("Scheduled run history", { exact: true }),
    });
    await expect(runHistory).toHaveJSProperty("open", false);
    await runner.getByRole("link", { name: "View job history" }).click();
    await expect(runHistory).toHaveJSProperty("open", true);
    await expect(runHistory.getByText(/Synthetic browser check/).first()).toBeVisible();

    await master.click();
    await expect(master).not.toBeChecked();
    await expect(runner.getByText("Paused for this workspace.")).toBeVisible();
    await expect(runner.getByText(/Last successful check/)).toBeVisible();

    const brief = page.getByRole("article", { name: "Georgia Weekly Brief" });
    await expect(brief.getByRole("button", { name: "Save schedule" })).toBeHidden();
    await brief.getByRole("button", { name: "Edit schedule" }).click();
    await brief.getByLabel("Weekday").selectOption("2");
    await brief.getByLabel("Run time (Eastern)").fill("10:37");
    await expect(brief.getByText(/Every Tuesday at 10:37 a.m. Eastern\./)).toBeVisible();
    await brief.getByRole("button", { name: "Save schedule" }).click();
    await expect(
      brief.getByText("Every Tuesday at 10:37 a.m. Eastern", { exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Configure daily owner email" }).click();
    await expect(page.getByText(/Delivery is on hold/)).toBeVisible();

    await login(page, "manager@example.test");
    await page.goto("/automation");
    await expect(page).toHaveURL(/\/dashboard$/);
    await page.goto("/notes?view=summaries");
    await expect(page.getByText("Automatic in-app summaries")).toBeVisible();
  } finally {
    await db.$disconnect();
  }
});
