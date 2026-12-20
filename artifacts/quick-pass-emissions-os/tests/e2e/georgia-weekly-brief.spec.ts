import { expect, test, type APIRequestContext } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";

assertOwnedDatabase(process.env);
const directory = process.env.E2E_PRIVATE_DIR!;
const route = "/emissions/georgia-weekly-brief";
test.describe.configure({ mode: "serial" });

async function scheduledTick(request: APIRequestContext) {
  const response = await request.post("/api/jobs", {
    headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()).weeklyBrief;
}

test("the authenticated job alone publishes verified notices and a dated event, with duplicates removed", async ({
  page,
  browser,
}) => {
  await page.goto(route);
  await expect(
    page.getByText("This week’s brief is waiting for its scheduled check.", {
      exact: false,
    }),
  ).toBeVisible();
  expect(await scheduledTick(page.request)).toEqual({
    status: "published",
    items: 2,
  });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Week of Nov 9, 2026" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Preview analyzer update" })).toHaveCount(1);
  await expect(page.getByText("an analyzer software update", { exact: false })).toBeVisible();
  await expect(
    page.getByRole("link", {
      name: "Official source for Preview analyzer update",
    }),
  ).toHaveAttribute("href", "https://cleanairforce.com/brief-preview/analyzer");
  const event = page
    .getByRole("article")
    .filter({ hasText: "Preview inspector training workshop" });
  await expect(event.getByText("Event date")).toBeVisible();
  await expect(event.getByText("Nov 20, 2026")).toBeVisible();
  await expect(event.getByText("Effective date not announced")).toBeVisible();
  await expect(page.getByText("Editorial desk", { exact: true })).toHaveCount(0);
  await page.goto("/automation");
  const brief = page.getByRole("article", {
    name: "Georgia Weekly Brief",
    exact: true,
  });
  await expect(brief).toHaveCount(1);
  await expect(brief.getByRole("switch", { name: "Show new Georgia Weekly Briefs" })).toBeChecked();
  await expect(brief.getByRole("switch")).toHaveCount(1);
  await expect(brief.getByText("Every Monday at 8:00 a.m. Eastern", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("article", {
      name: "Georgia Weekly Brief source collection",
    }),
  ).toHaveCount(0);
  await expect(brief.getByRole("button", { name: "Edit schedule" })).toHaveCount(0);
  await brief.getByRole("link", { name: "Open Georgia Weekly Brief" }).click();

  await page
    .getByRole("navigation", { name: "Weekly archive" })
    .getByRole("link", { name: "Week of Nov 2, 2026" })
    .click();
  await expect(page.getByText("No significant changes identified this week.")).toBeVisible();

  const context = await browser.newContext({
    baseURL: process.env.E2E_BASE_URL,
    storageState: path.join(directory, "ADMIN.json"),
    viewport: { width: 390, height: 844 },
  });
  try {
    const manager = await context.newPage();
    await manager.goto(route);
    await expect(manager.getByRole("heading", { name: "Week of Nov 9, 2026" })).toBeVisible();
    await expect(manager.getByRole("link", { name: "Weekly brief status" })).toHaveCount(0);
    await manager.goto(route + "/status");
    await expect(manager.getByRole("heading", { name: "Georgia Weekly Brief status" })).toHaveCount(
      0,
    );
  } finally {
    await context.close();
  }
});

test("an incomplete check keeps the last issue visible, then the next successful job publishes a quiet week", async ({
  page,
}) => {
  const db = new PrismaClient();
  try {
    // Keep the owned preview sessions valid while the fixture clock advances one week.
    await db.session.updateMany({
      data: { expiresAt: new Date("2026-11-30T13:05:00Z") },
    });
  } finally {
    await db.$disconnect();
  }
  await writeFile(path.join(directory, "georgia-brief-clock.txt"), "2026-11-16T13:05:00Z");
  await writeFile(path.join(directory, "georgia-brief-source-state.txt"), "failure");
  expect(await scheduledTick(page.request)).toEqual({
    status: "incomplete",
    failedSources: 1,
  });
  await page.goto(route);
  await expect(
    page.getByText("This week’s official source check is incomplete.", {
      exact: false,
    }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Week of Nov 9, 2026" })).toBeVisible();
  await page.getByRole("link", { name: "Weekly brief status" }).click();
  await expect(page.getByText("Last attempted run")).toBeVisible();
  await expect(page.getByText("Last successful publication")).toBeVisible();
  await expect(page.getByText("The official site returned HTTP 503.")).toBeVisible();
  await page.getByRole("button", { name: "Retry weekly check" }).click();
  await expect(
    page.getByText("Verification is incomplete. The scheduled job will retry."),
  ).toBeVisible();

  await page.goto("/automation");
  const switchControl = page.getByRole("switch", {
    name: "Show new Georgia Weekly Briefs",
  });
  await switchControl.click();
  await expect(switchControl).not.toBeChecked();
  await page.reload();
  await expect(switchControl).not.toBeChecked();

  await writeFile(path.join(directory, "georgia-brief-source-state.txt"), "recovered");
  expect(await scheduledTick(page.request)).toEqual({
    status: "published",
    items: 0,
  });
  expect(await scheduledTick(page.request)).toEqual({
    status: "already-published",
  });
  await page.goto(route);
  await expect(
    page.getByText("New Georgia Weekly Briefs are paused", { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Week of Nov 9, 2026" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Week of Nov 16, 2026/ })).toHaveCount(0);
  await page.goto(route + "?week=2026-11-16");
  await expect(page.getByRole("heading", { name: "Week of Nov 16, 2026" })).toHaveCount(0);
  await page.goto("/automation");
  await expect(switchControl).not.toBeChecked();
  await switchControl.click();
  await expect(switchControl).toBeChecked();
  await page.reload();
  await expect(switchControl).toBeChecked();
  await page.getByRole("link", { name: "Open Georgia Weekly Brief" }).click();
  await expect(page.getByRole("heading", { name: "Week of Nov 16, 2026" })).toBeVisible();
  await expect(page.getByText("No significant changes identified this week.")).toBeVisible();
  await expect(page.getByText("official source check is incomplete", { exact: false })).toHaveCount(
    0,
  );
});
