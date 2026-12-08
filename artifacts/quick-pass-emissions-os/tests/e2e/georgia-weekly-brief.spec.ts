import { test, expect, type Browser, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";
import { addDays } from "../../src/lib/time";
import { publicDate } from "../../src/modules/georgia-brief/rules";

assertOwnedDatabase(process.env);
const directory = process.env.E2E_PRIVATE_DIR!;
const route = "/emissions/georgia-weekly-brief";
type Fixture = {
  latest: string;
  archive: string;
  draft: string;
  managerId: string;
  georgia: string;
  other: string;
  sourceUrl: string;
};
let fixture: Fixture;

test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(path.join(directory, "georgia-brief.json"), "utf8"));
});

async function managerPage(browser: Browser) {
  const context = await browser.newContext({
    baseURL: process.env.E2E_BASE_URL,
    storageState: path.join(directory, "ADMIN.json"),
    colorScheme: "dark",
    viewport: { width: 390, height: 844 },
  });
  await context.addInitScript(() => localStorage.setItem("theme", "dark"));
  return context;
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
}

test("authorized managers can read published issues regardless of station program", async ({
  page,
  browser,
}) => {
  await page.addInitScript(() => localStorage.setItem("theme", "light"));
  await page.goto("/dashboard");
  await expect(
    page.locator(".dashboard-heading-tools").getByRole("link", {
      name: "Georgia Weekly Brief",
      exact: true,
    }),
  ).toHaveAttribute("href", route);
  await page.goto(route);
  await expect(
    page.getByRole("heading", { name: "Georgia Weekly Brief", exact: true }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveClass(/\blight\b/);
  await expect(
    page.getByText(
      `Coverage ${publicDate(addDays(fixture.latest, -7))} – ${publicDate(addDays(fixture.latest, -1))}`,
    ),
  ).toBeVisible();
  await expect(page.getByText(`Published ${publicDate(fixture.latest)}`)).toBeVisible();
  await expect(page.getByRole("article").first().getByRole("heading")).toHaveText(
    "Preview · Inspector renewal deadline",
  );
  await expect(page.getByText("Tag renewal kiosk only")).toBeVisible();
  await expect(page.getByText("Effective date not announced")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Official source for Preview · Inspector renewal deadline" }),
  ).toHaveAttribute("href", fixture.sourceUrl);
  await fits(page);
  await page
    .getByRole("navigation", { name: "Weekly archive" })
    .getByRole("link", { name: `Week of ${publicDate(fixture.archive)}` })
    .click();
  await expect(page.getByText("No significant changes identified this week.")).toBeVisible();
  await page.goto(route + "?week=" + fixture.draft);
  await expect(page.getByText("No significant changes identified this week.")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Georgia Weekly Brief", exact: true }),
  ).toHaveCount(0);

  const db = new PrismaClient();
  const context = await managerPage(browser);
  try {
    const manager = await context.newPage();
    await manager.goto(route);
    await expect(
      manager.getByRole("heading", { name: "Preview · Inspector renewal deadline" }),
    ).toBeVisible();
    await expect(manager.locator("html")).toHaveClass(/\bdark\b/);
    await expect(manager.getByRole("link", { name: "Editorial desk" })).toHaveCount(0);
    await fits(manager);
    await manager.goto(route + "/editor");
    await expect(
      manager.getByRole("heading", { name: "Georgia Weekly Brief editorial desk" }),
    ).toHaveCount(0);
    await db.userStationAccess.delete({
      where: { userId_stationId: { userId: fixture.managerId, stationId: fixture.georgia } },
    });
    await db.userStationAccess.create({
      data: { userId: fixture.managerId, stationId: fixture.other },
    });
    await manager.goto("/dashboard");
    await expect(
      manager.locator(".dashboard-heading-tools").getByRole("link", {
        name: "Georgia Weekly Brief",
        exact: true,
      }),
    ).toHaveAttribute("href", route);
    await manager.goto("/emissions");
    await expect(
      manager
        .getByRole("navigation", { name: "Emissions quick links" })
        .getByRole("link", { name: "Georgia Weekly Brief" }),
    ).toHaveCount(1);
    await manager.goto(route);
    await expect(
      manager.getByRole("heading", { name: "Preview · Inspector renewal deadline" }),
    ).toBeVisible();
  } finally {
    await db.userStationAccess.deleteMany({
      where: { userId: fixture.managerId, stationId: fixture.other },
    });
    await db.userStationAccess.createMany({
      data: { userId: fixture.managerId, stationId: fixture.georgia },
      skipDuplicates: true,
    });
    await context.close();
    await db.$disconnect();
  }
});

test("operator sees a failed check, records a manual update, and publishes only a fully reviewed quiet week", async ({
  page,
}) => {
  await page.goto(route + "/editor?week=" + fixture.draft);
  await expect(page.getByText("Automatic check failed")).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish issue", exact: true })).toBeDisabled();
  await page.getByText("Add verified update", { exact: true }).click();
  await page.getByLabel("Headline").fill("Preview · manually verified item");
  await page
    .getByLabel("What changed")
    .fill("A sample editor entry used to verify the manual fallback.");
  await page.getByLabel("Who it affects").fill("Georgia station managers");
  await page.getByLabel("Direct official source URL").fill(fixture.sourceUrl);
  await page.getByRole("button", { name: "Add update", exact: true }).click();
  await expect(page.getByText("Preview · manually verified item", { exact: true })).toBeVisible();
  await page.getByText("Preview · manually verified item", { exact: true }).click();
  await page.getByRole("button", { name: "Remove update", exact: true }).click();
  await expect(page.getByText("Preview · manually verified item", { exact: true })).toHaveCount(0);
  await page
    .getByLabel("How did you verify the official source?")
    .fill("Verified the official station notices independently for these dates.");
  await page.getByRole("button", { name: "Record manual verification" }).click();
  await expect(page.getByText("Verified manually")).toBeVisible();
  await page
    .getByRole("checkbox", { name: "I verified that there were no significant changes this week." })
    .check();
  await page.getByRole("button", { name: "Publish issue", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Publish issue", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "Publish issue", exact: true })).toHaveCount(0);
});
