import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PrismaClient } from "@prisma/client";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";
import { login } from "./workflow-helpers";

test("owner controls whole-hour schedules and the manager keeps personal scheduling", async ({
  page,
}) => {
  assertOwnedDatabase(process.env);
  const db = new PrismaClient();
  try {
    const fixture = JSON.parse(
      await readFile(path.join(process.env.E2E_PRIVATE_DIR!, "workflow.json"), "utf8"),
    );
    const owner = await db.user.findUniqueOrThrow({
      where: { email: fixture.accounts["owner@example.test"] },
    });
    const tomorrow = new Date(Date.now() + 24 * 60 * 60_000).toISOString().slice(0, 10);
    await db.summarySchedule.create({
      data: {
        businessId: owner.businessId ?? "quick-pass",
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
  } finally {
    await db.$disconnect();
  }
  await login(page, "owner@example.test");
  await page.goto("/automation");
  for (const name of ["Station operations", "Reports", "Billing & payroll"])
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();

  await expect(page.getByText("Automatic execution unverified.")).toBeVisible();
  await expect(
    page.getByText("Checked once an hour. A new alert may appear on the next hourly run.").first(),
  ).toBeVisible();
  const daily = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: "Daily summary schedule", exact: true }),
  });
  await expect(daily.getByText(/7:00 PM E[DS]T/)).toBeVisible();
  await daily.getByText("Edit schedule", { exact: true }).click();
  const hour = daily.getByLabel("Delivery hour");
  await expect(hour).toHaveValue("19:00");
  await expect(hour.locator('option[value$=":00"]')).toHaveCount(24);
  await expect(hour.locator("option")).toHaveCount(25);
  await hour.selectOption("19:00");
  await daily.getByLabel("Summary time zone").selectOption("America/Los_Angeles");
  await daily.getByRole("button", { name: "Save daily schedule" }).click();
  await expect(daily.getByText("Every day at 7:00 p.m. Pacific", { exact: true })).toBeVisible();
  await page.reload();
  await expect(daily.getByText(/7:00 PM P[DS]T/)).toBeVisible();

  const weekly = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: "Weekly summary schedule", exact: true }),
  });
  await weekly.getByText("Edit schedule", { exact: true }).click();
  await weekly.getByLabel("Wednesday").check();
  await weekly.getByLabel("Delivery hour").selectOption("10:00");
  await weekly.getByLabel("Run on open days only").selectOption("false");
  await weekly.getByRole("button", { name: "Save weekly schedule" }).click();
  await expect(
    weekly.getByText("Every Monday, Wednesday at 10:00 a.m. Eastern", { exact: true }),
  ).toBeVisible();

  for (const name of ["automated reminders", "daily summary", "weekly summary"])
    await page.getByRole("button", { name: `Turn off ${name}` }).click();
  await expect(
    page.getByRole("button", {
      name: /^Turn on (automated reminders|daily summary|weekly summary)$/,
    }),
  ).toHaveCount(3);
  await page.reload();
  for (const name of ["automated reminders", "daily summary", "weekly summary"]) {
    const turnOn = page.getByRole("button", { name: `Turn on ${name}` });
    await expect(turnOn).toBeVisible();
    await turnOn.click();
    await expect(page.getByRole("button", { name: `Turn off ${name}` })).toBeVisible();
  }
  await expect(daily.getByText("Every day at 7:00 p.m. Pacific", { exact: true })).toBeVisible();
  await expect(
    weekly.getByText("Every Monday, Wednesday at 10:00 a.m. Eastern", { exact: true }),
  ).toBeVisible();

  await promisify(execFile)("pnpm", ["run", "jobs:hourly"], { timeout: 45_000 });
  await page.reload();
  await expect(page.getByText(/Recent hourly runner activity verified/)).toBeVisible();
  await expect(page.getByText(/Last successful hourly run/)).toBeVisible();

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
  await expect(page.getByText(/hosting account’s billing dashboard/i)).toBeVisible();

  await login(page, "manager@example.test");
  await page.goto("/automation");
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/notes?view=summaries");
  await expect(page.getByText("Automatic in-app summaries")).toBeVisible();
});
