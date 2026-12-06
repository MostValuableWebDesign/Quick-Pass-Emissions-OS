import { test, expect, type Page } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";

// Uses only runner-owned synthetic renewal records created by the isolated harness.
assertOwnedDatabase(process.env);
const directory = process.env.E2E_PRIVATE_DIR!;
const output = path.resolve("../../generated-artifacts/renewals");

type Fixture = {
  dates: {
    today: string;
    current: string;
    soon: string;
    expired: string;
    renewed: string;
    pastMissing: string;
  };
  records: { current: string; soon: string; expired: string; missing: string; owner: string };
  adminId: string;
  adminName: string;
  ownerName: string;
  otherStationHash: string;
};
let fixture: Fixture;

test.beforeAll(async () => {
  fixture = JSON.parse(await readFile(path.join(directory, "renewals.json"), "utf8"));
  await mkdir(output, { recursive: true });
});

const ids = () => ({
  current: `employee-${fixture.records.current}`,
  soon: `employee-${fixture.records.soon}`,
  expired: `employee-${fixture.records.expired}`,
  missing: `employee-${fixture.records.missing}`,
  owner: `employee-${fixture.records.owner}`,
  station: "station-authorization",
});
const card = (page: Page, anchor: string) => page.locator(`article.renewal-card#${anchor}`);
const badge = (page: Page, anchor: string) =>
  card(page, anchor).locator(".renewal-card-heading .badge");
const dt = (page: Page, anchor: string, label: string) =>
  card(page, anchor)
    .locator("dl > div")
    .filter({ has: page.locator(`dt:text-is("${label}")`) })
    .locator("dd");

async function saveProgress(
  page: Page,
  anchor: string,
  owner: string | null,
  progress: "NOT_STARTED" | "IN_PROGRESS",
) {
  const section = card(page, anchor);
  if (owner !== null) await section.locator('select[name="ownerId"]').selectOption(owner);
  await section.locator('select[name="progress"]').selectOption(progress);
  await section.getByRole("button", { name: "Save renewal details", exact: true }).click();
  await expect(section.locator("form").first().getByRole("status")).toHaveClass(/success/);
}

async function confirmDate(page: Page, anchor: string, date: string) {
  const section = card(page, anchor);
  await section.locator('input[name="expirationDate"]').fill(date);
  await section.getByRole("button", { name: "Save confirmed expiration", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Save confirmed date", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test("owner journey: sorted tracker, progress persistence, confirmed renewal and Dashboard alerts", async ({
  page,
}) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const a = ids();
  const { dates } = fixture;

  // Status sort: expired first, then nearest due, then current, then missing.
  // The harness also seeds other active staff, so only this journey's synthetic cards are compared.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/certification-renewals");
  const ourTitles = [
    "Renewal Expired Inspector",
    "Configured station authorization",
    "Renewal Soon Inspector",
    "Regression Owner",
    "Renewal Current Inspector",
    "Renewal Missing Inspector",
  ];
  await expect
    .poll(async () =>
      (await page.locator(".renewal-card h2").allTextContents()).filter((title) =>
        ourTitles.includes(title),
      ),
    )
    .toEqual(ourTitles);
  await expect(badge(page, a.expired)).toHaveText("Expired yesterday");
  await expect(badge(page, a.soon)).toHaveText("Expires in 10 days");
  await expect(badge(page, a.station)).toHaveText("Expires in 10 days");
  await expect(badge(page, a.current)).toHaveText("60 days remaining");
  await expect(badge(page, a.missing)).toHaveText("Expiration date missing");
  await expect(dt(page, a.missing, "Expiration date")).toHaveText("Expiration date missing");
  // Station scope: one configured station card and no other station's hash in the page.
  await expect(page.locator(`article.renewal-card#${a.station}`)).toHaveCount(1);
  expect(await page.content()).not.toContain(fixture.otherStationHash);
  await expect(page.getByRole("link", { name: "View reminder policies" })).toBeVisible();

  // Owner assigns a renewal owner and progress; the values persist after reload.
  await saveProgress(page, a.soon, fixture.adminId, "IN_PROGRESS");
  await saveProgress(page, a.station, fixture.adminId, "IN_PROGRESS");
  await page.reload();
  await expect(card(page, a.soon).locator('select[name="progress"]')).toHaveValue("IN_PROGRESS");
  await expect(card(page, a.soon).locator('select[name="ownerId"]')).toHaveValue(fixture.adminId);
  await expect(dt(page, a.soon, "Renewal owner")).toHaveText(fixture.adminName);
  await expect(dt(page, a.soon, "Renewal progress")).toContainText("In progress");
  await expect(badge(page, a.soon)).toHaveText("Expires in 10 days");
  await expect(card(page, a.station).locator('select[name="progress"]')).toHaveValue("IN_PROGRESS");

  // Expired remains expired while renewal is in progress.
  await saveProgress(page, a.expired, null, "IN_PROGRESS");
  await page.reload();
  await expect(badge(page, a.expired)).toHaveText("Expired yesterday");
  await expect(dt(page, a.expired, "Renewal progress")).toContainText("In progress");

  // Existing dates reject same-or-earlier replacements before the confirmation dialog.
  const soonDate = card(page, a.soon).locator('input[name="expirationDate"]');
  await soonDate.fill(dates.expired);
  expect(await soonDate.evaluate((el) => (el as HTMLInputElement).validity.rangeUnderflow)).toBe(
    true,
  );
  await card(page, a.soon)
    .getByRole("button", { name: "Save confirmed expiration", exact: true })
    .click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await soonDate.fill("");

  // Missing date accepts an actual past date through the confirmation dialog.
  await expect(
    card(page, a.missing).locator("h3", { hasText: "Record expiration date" }),
  ).toBeVisible();
  await confirmDate(page, a.missing, dates.pastMissing);
  await expect(badge(page, a.missing)).toHaveText("Expired 3 days ago");

  // Confirmed renewal to +90 days clears the expired state and records history.
  await confirmDate(page, a.expired, dates.renewed);
  await expect(badge(page, a.expired)).toHaveText("90 days remaining");
  await page.reload();
  await expect(dt(page, a.expired, "Expiration date")).toHaveText(dates.renewed);
  await expect(dt(page, a.expired, "Renewal progress")).toContainText("Not started");
  const history = card(page, a.expired).locator("details li").first();
  await card(page, a.expired).locator("details > summary").click();
  await expect(history).toContainText(`${dates.expired} → ${dates.renewed}`);
  await expect(history).toContainText("Recorded by Regression Owner");
  const stamp = await history.locator("time").getAttribute("datetime");
  expect(Math.abs(Date.now() - new Date(stamp!).getTime())).toBeLessThan(10 * 60 * 1000);

  // Dashboard: one alert per remaining item, none for the renewed record, anchors to the tracker.
  await page.goto("/dashboard");
  const attention = page.locator(".business-attention");
  await expect(attention.locator(`a[href*="#${a.soon}"]`)).toHaveCount(1);
  await expect(attention.locator(`a[href*="#${a.expired}"]`)).toHaveCount(0);
  await expect(attention.locator(`a[href*="#${a.current}"]`)).toHaveCount(0);
  await expect(attention.locator(`a[href*="#${a.owner}"]`)).toHaveCount(0);
  await expect(attention.locator(`a[href*="#${a.missing}"]`)).toHaveCount(1);
  await expect(attention.locator('a[href*="#station-authorization"]')).toHaveCount(1);
  await expect(attention.locator("h3", { hasText: "Renewal Soon Inspector" })).toHaveCount(1);
  await expect(attention.locator("h3", { hasText: "Renewal Expired Inspector" })).toHaveCount(0);
  await expect(attention.locator("h3", { hasText: "Renewal Missing Inspector" })).toHaveCount(1);
  await expect(attention.locator("h3", { hasText: "Station authorization" })).toHaveCount(1);
  await expect(attention.locator(`a[href*="#${a.soon}"]`)).toHaveAttribute(
    "href",
    new RegExp(`/certification-renewals#${a.soon}$`),
  );
  await expect(
    attention.locator("p.muted", { hasText: "Renewal in progress" }).first(),
  ).toBeVisible();
  await attention.locator(`a[href*="#${a.soon}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/certification-renewals#${a.soon}$`));
  const box = await card(page, a.soon).boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeLessThan(200);
  expect(errors).toEqual([]);
});

test("manager cannot edit the privileged owner row and sees no owner-only reminder link", async ({
  browser,
}) => {
  const context = await browser.newContext({ storageState: path.join(directory, "ADMIN.json") });
  const page = await context.newPage();
  try {
    const a = ids();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/certification-renewals");
    await expect(page.locator(".renewal-card h2").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "View reminder policies" })).toHaveCount(0);
    await expect(card(page, a.owner)).toContainText(
      "An owner must update renewals for this privileged staff account.",
    );
    await expect(card(page, a.owner).locator("form")).toHaveCount(0);
    await expect(card(page, a.owner).locator('select[name="progress"]')).toHaveCount(0);
    await expect(card(page, a.soon).locator('select[name="progress"]')).toBeVisible();
    await expect(card(page, a.soon).locator('select[name="ownerId"]')).toBeVisible();
  } finally {
    await context.close();
  }
});

test("renewal tracker keeps desktop and phone light and dark layouts without overflow", async ({
  page,
}) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const layouts = [
    { name: "desktop-light", width: 1440, height: 1000, dark: false },
    { name: "desktop-dark", width: 1440, height: 1000, dark: true },
    { name: "phone-light", width: 390, height: 844, dark: false },
    { name: "phone-dark", width: 390, height: 844, dark: true },
  ];
  await page.goto("/certification-renewals");
  for (const layout of layouts) {
    await page.setViewportSize({ width: layout.width, height: layout.height });
    await page.evaluate(
      (theme) => localStorage.setItem("theme", theme),
      layout.dark ? "dark" : "light",
    );
    await page.reload();
    await expect(page.locator("html")).toHaveClass(layout.dark ? /dark/ : /light/);
    await expect(page.locator(".renewal-card h2").first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const metrics = await page.evaluate(() => {
      const viewport = window.innerWidth;
      const overflowing = [...document.querySelectorAll("main#main *")]
        .filter((el) => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && (rect.right > viewport + 1 || rect.left < -1);
        })
        .map((el) => el.className || el.tagName)
        .slice(0, 5);
      return {
        viewport,
        scrollWidth: document.documentElement.scrollWidth,
        overflowing,
        paddings: [...document.querySelectorAll(".renewal-card")].map(
          (el) => getComputedStyle(el).padding,
        ),
        cards: document.querySelectorAll(".renewal-card").length,
      };
    });
    expect(metrics.scrollWidth, layout.name).toBeLessThanOrEqual(metrics.viewport);
    expect(metrics.overflowing, layout.name).toEqual([]);
    expect(metrics.cards, layout.name).toBeGreaterThanOrEqual(6);
    expect(
      metrics.paddings.every((padding) => padding === "18px"),
      layout.name,
    ).toBe(true);
    await page.screenshot({
      path: path.join(output, `${layout.name}.png`),
      fullPage: true,
      animations: "disabled",
    });
  }
  expect(errors).toEqual([]);
});
