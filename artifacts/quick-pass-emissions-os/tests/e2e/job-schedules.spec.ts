import { expect, test } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";
import { login } from "./workflow-helpers";

test("owner controls hourly automation and sees server-backed status across layouts and themes", async ({
  page,
}) => {
  test.setTimeout(180_000);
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
    // Seed a historical active rule with a newer inactive revision. Only the
    // latest active due-date rule may make the reminder row ready.
    const dueKinds = ["MAINTENANCE", "CERTIFICATION"];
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
    const settingsId =
      businessId === "quick-pass" ? "business" : `business:${businessId}`;
    const businessSettings = await db.businessSetting.findFirst({
      where: { OR: [{ businessId }, { id: settingsId }] },
    });
    const existingFeatures = businessSettings?.features;
    const staffingFeatures = {
      ...(typeof existingFeatures === "object" &&
      existingFeatures &&
      !Array.isArray(existingFeatures)
        ? existingFeatures
        : {}),
      staffingAlerts: true,
    };
    if (businessSettings) {
      await db.businessSetting.update({
        where: { id: businessSettings.id },
        data: { id: settingsId, businessId, features: staffingFeatures },
      });
    } else {
      await db.businessSetting.create({
        data: { id: settingsId, businessId, features: staffingFeatures },
      });
    }
    await db.user.create({
      data: {
        businessId,
        name: "Preview staffing employee",
        email: "preview-staffing@example.test",
        role: "EMPLOYEE",
        employee: { create: { businessId, demo: true } },
      },
    });
    await login(page, "owner@example.test");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/automation");
    await expect(
      page.getByRole("heading", { name: "Station monitoring", exact: true }),
    ).toHaveCount(1);
    await expect(
      page.getByRole("heading", {
        name: "Station monitoring reminders",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("article", {
        name: "Dealership invoice reminders",
        exact: true,
      }),
    ).toHaveCount(0);
    const runner = page.getByRole("region", { name: "Hourly runner status" });
    const master = page.getByRole("switch", {
      name: "Hourly automation schedule",
    });
    const hourly = page.getByRole("region", {
      name: "Hourly automation",
      exact: true,
    });
    const station = page.getByRole("region", { name: "Station monitoring" });
    const billing = page.getByRole("region", {
      name: "Billing & business reports",
    });
    const reminders = station.getByRole("article", {
      name: "Maintenance, certification & station authorization alerts",
    });
    const collections = billing.getByRole("article", {
      name: "Dealership collections",
    });
    const collectionSwitch = collections.getByRole("switch", {
      name: "Dealership collections schedule",
    });
    const nextRun = (row: typeof reminders) =>
      row.locator(".schedule-row-field").filter({
        has: page.getByText("Next run", { exact: true }),
      });
    const reports = page.getByRole("region", {
      name: "Briefs & personal summaries",
    });
    const personal = reports.getByRole("article", {
      name: "Personal Notes summaries",
    });
    const briefDelivery = reports.getByRole("article", {
      name: "Georgia Weekly Brief",
    });
    const reminderSwitch = reminders.getByRole("switch", {
      name: "Maintenance, certification & station authorization alerts schedule",
    });
    const personalSwitch = personal.getByRole("switch", {
      name: "Personal Notes summaries schedule",
    });
    const briefDeliverySwitch = briefDelivery.getByRole("switch", {
      name: "Show new Georgia Weekly Briefs",
    });

    await expect(
      page.getByRole("heading", { name: "Automated Schedules" }),
    ).toBeVisible();
    await expect(master).toBeChecked();
    await expect(hourly.getByRole("article")).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Archived operations reports" }),
    ).toHaveAttribute("href", "/summaries");
    await expect(runner.getByText("Runner not verified yet.")).toBeVisible();
    await expect(
      runner.getByRole("link", { name: "Operator setup instructions" }),
    ).toBeVisible();
    await expect(runner.getByText(/Next check/)).toHaveCount(0);
    await expect(reminderSwitch).toBeChecked();

    await expect(
      reminders.getByText("Every hour", { exact: true }),
    ).toBeVisible();
    await expect(hourly.getByText("Workspace master switch")).toBeVisible();
    await expect(reminders).toBeVisible();
    await expect(collections).toBeVisible();
    await expect(
      page.getByRole("switch", { name: "Dealership collections schedule" }),
    ).toHaveCount(1);
    await expect(collections).toHaveAttribute("id", "dealer-collections");
    await expect(
      collections.getByRole("link", { name: "Collections policy" }),
    ).toHaveAttribute("href", "/invoices/collections/policy");
    const configureReminders = reminders.getByRole("button", {
      name: "Configure",
    });
    await expect(configureReminders).toHaveAttribute("aria-expanded", "false");
    await expect(
      reminders.getByRole("link", { name: "Open dealership collections" }),
    ).toHaveAttribute("href", "#dealer-collections");
    await expect(nextRun(reminders)).toContainText("No active reminder rules");
    await expect(collectionSwitch).not.toBeChecked();
    await collectionSwitch.click();
    await expect(collectionSwitch).toBeChecked();
    await expect(
      collections.getByText(/Prepares invoice payment emails/),
    ).toBeVisible();

    await configureReminders.click();
    await expect(
      reminders.getByRole("heading", {
        name: "Maintenance due-date reminders",
      }),
    ).toBeVisible();
    await expect(
      reminders.getByRole("heading", {
        name: "Certification due-date reminders",
      }),
    ).toBeVisible();
    await expect(reminders.getByLabel("Policy status")).toHaveCount(2);
    await configureReminders.click();
    const certificate = station.getByRole("article", {
      name: "Certificate monitoring",
    });
    await expect(certificate).toBeVisible();
    await expect(certificate).toHaveCount(1);
    const invoiceDrafts = page.getByRole("article", {
      name: "Dealership invoice drafts",
    });
    const invoiceToggle = invoiceDrafts.getByRole("switch");
    const invoiceState = await invoiceToggle.getAttribute("aria-checked");
    await invoiceDrafts.getByRole("button", { name: "Configure" }).click();
    await expect(invoiceDrafts.getByLabel("Schedule status")).toHaveCount(0);
    await invoiceDrafts.getByLabel("Monthly draft rule").selectOption("5");
    await invoiceDrafts.getByRole("button", { name: "Save schedule" }).click();
    await expect
      .poll(
        async () =>
          (
            await db.workspaceJobSchedule.findUnique({
              where: { businessId_kind: { businessId, kind: "INVOICES" } },
            })
          )?.businessDay,
      )
      .toBe(5);
    await page.reload();
    await expect(invoiceToggle).toHaveAttribute("aria-checked", invoiceState!);
    await expect(invoiceDrafts).toContainText("fifth non-holiday weekday");
    const staffing = page.getByRole("article", {
      name: "Low-volume staffing checks",
    });
    const staffingSwitch = staffing.getByRole("switch");
    const originalStaffingState =
      await staffingSwitch.getAttribute("aria-checked");
    await expect(staffing).toHaveCount(1);
    await staffing.getByRole("button", { name: "Configure" }).click();
    const alert = staffing.getByRole("region", {
      name: "Staffing alert preferences",
    });
    await expect(alert).toBeVisible();
    await alert.getByLabel("Paid-test threshold").fill("12");
    const employeeChoice = alert.getByLabel("Employee for coverage review");
    await employeeChoice.selectOption({ label: "Preview staffing employee" });
    await alert.getByLabel("Send alert email to").fill("owner@example.test");
    await alert
      .getByLabel("Enable in-app and automatic email alerts for my account")
      .check();
    await alert.getByRole("button", { name: "Save staffing alert" }).click();
    await expect(
      alert.getByText("Staffing alert settings saved."),
    ).toBeVisible();
    await page.reload();
    await expect(staffingSwitch).toHaveAttribute(
      "aria-checked",
      originalStaffingState!,
    );
    await expect(staffing).toContainText("My alerts: On");
    await staffing.getByRole("button", { name: "Configure" }).click();
    await expect(alert.getByLabel("Paid-test threshold")).toHaveValue("12");
    await expect(
      alert.getByLabel(
        "Enable in-app and automatic email alerts for my account",
      ),
    ).toBeChecked();
    await staffing.getByRole("button", { name: "Configure" }).click();

    await master.click();
    await expect(master).not.toBeChecked();
    await expect(runner.getByText("Paused for this workspace.")).toBeVisible();
    await expect(runner.getByText(/Next check/)).toHaveCount(0);

    for (const row of [reminders, collections]) {
      await expect(row.getByRole("switch")).toBeChecked();
      await expect(nextRun(row)).toHaveText(/Paused by Hourly automation/);
    }

    await page.reload();
    await expect(master).not.toBeChecked();

    await expect(collectionSwitch).toBeChecked();
    await reminderSwitch.click();
    await expect(reminderSwitch).not.toBeChecked();
    await expect(nextRun(reminders)).toHaveText(/Off/);
    await expect(nextRun(reminders)).not.toContainText(
      "Paused by Hourly automation",
    );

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

    await reminders
      .getByRole("link", { name: "Open dealership collections" })
      .focus();
    await page.keyboard.press("Tab");
    await expect(reminderSwitch).toBeFocused();
    await expect(reminderSwitch).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("Space");
    await expect(reminderSwitch).not.toBeChecked();
    await expect(reminders.getByRole("status")).toHaveText(
      "Maintenance, certification & station authorization alerts turned off.",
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

        const desktopColumns = page
          .getByText("Saved status & controls", { exact: true })
          .first();
        if (layout === "desktop") await expect(desktopColumns).toBeVisible();
        else await expect(desktopColumns).toBeHidden();
        for (const control of [
          master,
          reminderSwitch,
          collectionSwitch,
          personalSwitch,
          briefDeliverySwitch,
        ]) {
          const bounds = await control.boundingBox();
          expect(bounds?.height).toBeGreaterThanOrEqual(44);
          expect(bounds!.x).toBeGreaterThanOrEqual(0);
          expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
        }
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        await configureReminders.click();
        await expect(
          reminders.getByLabel("Policy status").first(),
        ).toBeVisible();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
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
          await page.screenshot({
            fullPage: true,
            path: path.join(
              process.env.E2E_SCHEDULES_CAPTURE_DIR,
              `${layout}-${theme}.png`,
            ),
            animations: "disabled",
            style: "nextjs-portal { visibility: hidden; }",
          });
        }
        await configureReminders.click();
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
    await expect(nextRun(reminders)).toContainText("Runner not verified yet");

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

    const switches = [reminderSwitch, collectionSwitch];
    await master.click();
    await expect(master).not.toBeChecked();
    for (const row of [reminders, collections]) {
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
    const focus = () =>
      page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await db.workspaceJobSchedule.update({
      where: controlWhere,
      data: { nextDueAt: staleSlot },
    });
    await insertRun(staleSlot, staleSlot, "SUCCESS");
    await focus();
    await expect(runner.getByText("Waiting for runner.")).toBeVisible();
    await expect(runner.getByText(/Last successful check/)).toBeVisible();
    await expect(runner.getByText(/in \d+ min/)).toHaveCount(0);

    await page.clock.install();
    await insertRun(slot, slot, "SUCCESS");
    await focus();
    await expect(
      runner.getByText(/Next check .* Eastern · in \d+ min/),
    ).toBeVisible();
    await expect(
      runner.getByText(/Last successful check .* Eastern/),
    ).toBeVisible();

    await insertRun(expected, now, "RUNNING");
    await db.workspaceJobSchedule.update({
      where: controlWhere,
      data: {
        leaseUntil: new Date(now.getTime() + 10 * 60_000),
        leaseToken: "synthetic-lease",
      },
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
    const runHistory = page.getByRole("region", {
      name: "Automation activity",
    });
    await expect(runHistory).toBeVisible();
    await runner.getByRole("link", { name: "View job history" }).click();
    await expect(runHistory).toBeVisible();
    await expect(
      runHistory.getByText(/Synthetic browser check/).first(),
    ).toBeVisible();

    await master.click();
    await expect(master).not.toBeChecked();
    await expect(runner.getByText("Paused for this workspace.")).toBeVisible();
    await expect(runner.getByText(/Last successful check/)).toBeVisible();

    const brief = page.getByRole("article", {
      name: "Georgia Weekly Brief",
      exact: true,
    });
    await expect(brief).toHaveCount(1);
    await expect(
      page.getByRole("article", {
        name: "Georgia Weekly Brief source collection",
      }),
    ).toHaveCount(0);
    await expect(
      brief.getByRole("switch", { name: "Show new Georgia Weekly Briefs" }),
    ).toHaveCount(1);
    await expect(brief.getByRole("button", { name: "Configure" })).toHaveCount(
      0,
    );
    await expect(
      brief.getByText("Every Monday at 8:00 a.m. Eastern", { exact: true }),
    ).toBeVisible();
    await expect(
      brief.getByRole("link", { name: "Open Georgia Weekly Brief" }),
    ).toHaveAttribute("href", "/emissions/georgia-weekly-brief");
    const visibility = await db.workspaceJobSchedule.findUniqueOrThrow({
      where: { businessId_kind: { businessId, kind: "BRIEF_DELIVERY" } },
    });
    expect(visibility.nextDueAt).toBeNull();
    await page
      .getByRole("link", { name: "Archived operations reports" })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Archived operations reports",
        exact: true,
      }),
    ).toBeVisible();
    const archivedRows = page.getByRole("link", { name: "Open snapshot" });
    await expect(archivedRows).toHaveCount(2);
    for (const period of [
      "2026-12-08 to 2026-12-08",
      "2026-12-02 to 2026-12-08",
    ]) {
      await page
        .getByRole("row")
        .filter({ hasText: period })
        .getByRole("link", { name: "Open snapshot" })
        .click();
      await expect(
        page.getByRole("heading", { name: "Schedule and boundaries" }),
      ).toBeVisible();
      await expect(page.getByText(/Historical snapshot/)).toBeVisible();
      await page.goto("/summaries");
    }
    await page.goto("/automation");
    await page
      .getByRole("link", { name: "Preview report & view history" })
      .click();
    await page
      .getByRole("link", { name: "Delivery diagnostics", exact: true })
      .first()
      .click();
    await expect(page.getByText(/Delivery is on hold/)).toBeVisible();

    await login(page, "manager@example.test");
    await page.goto("/automation");
    await expect(page).toHaveURL(/\/dashboard$/);
    await page.goto("/summaries");
    await expect(page).toHaveURL(/\/dashboard$/);
    await page.goto("/notes?view=summaries");
    await expect(page.getByText("Automatic in-app summaries")).toBeVisible();
  } finally {
    await db.$disconnect();
  }
});
