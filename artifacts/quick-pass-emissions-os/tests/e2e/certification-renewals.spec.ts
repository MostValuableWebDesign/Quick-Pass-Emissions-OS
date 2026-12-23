import { test, expect, type Page } from "@playwright/test";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { addDays } from "../../src/lib/time";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";

// Uses only runner-owned synthetic renewal records created by the isolated harness.
assertOwnedDatabase(process.env);
const directory = process.env.E2E_PRIVATE_DIR!;
const output = path.resolve("../../generated-artifacts/renewals");

type Fixture = {
  dates: {
    today: string;
    current: string;
    upcoming: string;
    stationUpcoming: string;
    soon: string;
    expired: string;
    renewed: string;
    pastMissing: string;
    submittedOn: string;
  };
  records: {
    current: string;
    upcoming: string;
    soon: string;
    expired: string;
    submitted: string;
    missing: string;
    visualMissing: string;
    owner: string;
  };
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
  upcoming: `employee-${fixture.records.upcoming}`,
  soon: `employee-${fixture.records.soon}`,
  expired: `employee-${fixture.records.expired}`,
  submitted: `employee-${fixture.records.submitted}`,
  missing: `employee-${fixture.records.missing}`,
  visualMissing: `employee-${fixture.records.visualMissing}`,
  owner: `employee-${fixture.records.owner}`,
  station: "station-authorization",
});
const card = (page: Page, anchor: string) =>
  page.locator(`article.renewal-card#${anchor}`).filter({ visible: true });
const badge = (page: Page, anchor: string) =>
  card(page, anchor).locator(".renewal-field-status .badge");
const fieldValue = (page: Page, anchor: string, field: "date" | "filing" | "owner") =>
  card(page, anchor).locator(`.renewal-field-${field} strong`);

async function openEdit(page: Page, anchor: string) {
  const edit = card(page, anchor).locator("details.renewal-edit");
  if (!(await edit.evaluate((element) => element.hasAttribute("open")))) {
    await edit.locator(":scope > summary").click();
  }
  await expect(edit).toHaveJSProperty("open", true);
  return edit;
}

async function saveProgress(
  page: Page,
  anchor: string,
  owner: string | null,
  progress: "NOT_STARTED" | "IN_PROGRESS",
) {
  const section = card(page, anchor);
  await openEdit(page, anchor);
  if (owner !== null) await section.locator('select[name="ownerId"]').selectOption(owner);
  await section.locator('select[name="progress"]').selectOption(progress);
  await section.getByRole("button", { name: "Save renewal details", exact: true }).click();
  await expect(section.locator("form").first().getByRole("status")).toHaveClass(/success/);
}

async function confirmDate(page: Page, anchor: string, date: string) {
  const section = card(page, anchor);
  await openEdit(page, anchor);
  await section.locator('input[name="expirationDate"]').fill(date);
  await section.getByRole("button", { name: "Save confirmed expiration", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Save confirmed date", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(section.locator(".renewal-date-form").getByRole("status")).toHaveClass(/success/);
}

async function submitApplication(page: Page, anchor: string, submittedOn: string) {
  const section = card(page, anchor);
  await openEdit(page, anchor);
  const input = section.locator('input[name="submittedOn"]');
  const form = input.locator("xpath=ancestor::form");
  await input.fill(submittedOn);
  await form
    .getByRole("button", { name: /Record submitted application|Update submission date/ })
    .click();
  await expect(form.getByRole("status")).toHaveClass(/success/);
}

test("owner journey: sorted tracker, progress persistence, confirmed renewal and Dashboard alerts", async ({
  page,
}) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const a = ids();
  const { dates } = fixture;

  // Georgia status sort: expired, missed filing, upcoming filing, current, submitted, then missing.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/certification-renewals");
  await expect(page.locator("details.renewal-edit[open]")).toHaveCount(0);
  await expect(page.getByText("No Georgia filing deadline is shown.")).toBeVisible();
  await expect(fieldValue(page, a.station, "filing")).toHaveText("—");
  await page.getByRole("link", { name: "Confirm station emissions program" }).click();
  await expect(page).toHaveURL(/\/settings#station-emissions-program$/);
  const programSection = page.locator("#station-emissions-program");
  const programForm = programSection.locator("form");
  await programForm.locator('select[name="program"]').selectOption("GEORGIA");
  await programForm.getByRole("button", { name: "Save station program" }).click();
  await expect(programForm.getByRole("status")).toContainText("Station emissions program saved.");
  await page.reload();
  await expect(programSection.locator('select[name="program"]')).toHaveValue("GEORGIA");
  await page.goto("/certification-renewals");
  expect(dates.stationUpcoming).toBe(addDays(dates.today, 49));
  await expect(fieldValue(page, a.station, "filing")).toHaveText(
    addDays(dates.stationUpcoming, -30),
  );
  await expect(
    page.getByRole("link", { name: "Station authorization renewal instructions" }),
  ).toHaveAttribute(
    "href",
    "https://cleanairforce.com/stations/owners-managers/recertify-your-station",
  );
  await expect(
    page.getByRole("link", { name: "Inspector certification renewal instructions" }),
  ).toHaveAttribute(
    "href",
    "https://cleanairforce.com/stations/inspectors/renew-your-certification",
  );
  const ourTitles = [
    "Renewal Expired Inspector",
    "Renewal Soon Inspector",
    "Configured station authorization",
    "Renewal Upcoming Filing Inspector",
    "Regression Owner",
    "Renewal Current Inspector",
    "Renewal Submitted Inspector",
    "Renewal Missing Inspector",
  ];
  await expect
    .poll(async () =>
      (await page.locator(".renewal-card h2").allTextContents()).filter((title) =>
        ourTitles.includes(title),
      ),
    )
    .toEqual(ourTitles);
  await expect(badge(page, a.expired)).toHaveText("Expired");
  await expect(badge(page, a.soon)).toHaveText("Filing deadline passed");
  await expect(badge(page, a.station)).toHaveText("Filing deadline approaching");
  await expect(badge(page, a.upcoming)).toHaveText("Filing deadline approaching");
  await expect(badge(page, a.current)).toHaveText("90 days remaining");
  await expect(badge(page, a.submitted)).toHaveText("Application submitted");
  await expect(fieldValue(page, a.station, "filing")).toHaveText(
    addDays(dates.stationUpcoming, -30),
  );
  await expect(fieldValue(page, a.station, "date")).toHaveText(dates.stationUpcoming);
  await expect(fieldValue(page, a.upcoming, "filing")).toHaveText(addDays(dates.upcoming, -30));
  for (const anchor of [a.missing, a.visualMissing]) {
    await expect(badge(page, anchor)).toHaveText("Expiration date missing");
    await expect(fieldValue(page, anchor, "filing")).toHaveText("—");
    await expect(fieldValue(page, anchor, "date")).toHaveText("—");
    await expect(
      card(page, anchor).getByText("Expiration date missing", { exact: true }),
    ).toHaveCount(1);
  }
  await expect(fieldValue(page, a.soon, "owner")).toHaveText("Unassigned");
  for (const anchor of [
    a.expired,
    a.station,
    a.soon,
    a.upcoming,
    a.owner,
    a.current,
    a.submitted,
    a.missing,
  ]) {
    await expect(
      card(page, anchor).locator(".renewal-field-filing .renewal-field-label"),
    ).toBeVisible();
    await expect(
      card(page, anchor).locator(".renewal-field-date .renewal-field-label"),
    ).toBeVisible();
    await expect(
      card(page, anchor).locator(".renewal-field-status .renewal-field-label"),
    ).toBeVisible();
    await expect(
      card(page, anchor).locator(".renewal-field-owner .renewal-field-label"),
    ).toBeVisible();
  }
  await expect(card(page, a.soon).locator('select[name="progress"]')).toBeHidden();

  // Missing dates remain visible but do not create a Dashboard reminder.
  await page.goto("/dashboard");
  const initialAttention = page.locator(".business-attention");
  await expect(initialAttention.locator(`a[href*="#${a.missing}"]`)).toHaveCount(0);
  await expect(initialAttention.locator(`a[href*="#${a.visualMissing}"]`)).toHaveCount(0);
  await expect(initialAttention.locator(`a[href*="#${a.upcoming}"]`)).toHaveCount(1);
  await expect(initialAttention.locator(`a[href*="#${a.soon}"]`)).toHaveCount(1);
  await expect(initialAttention.locator(`a[href*="#${a.submitted}"]`)).toHaveCount(0);
  const stationAlertLink = initialAttention.locator('a[href*="#station-authorization"]');
  await expect(stationAlertLink).toHaveCount(1);
  const stationAlert = stationAlertLink.locator("xpath=ancestor::li");
  await expect(stationAlert.locator("h3")).toHaveText(
    "Filing deadline approaching: station authorization",
  );
  await expect(stationAlert.locator("p.muted")).toContainText(
    `File by ${addDays(dates.stationUpcoming, -30)}`,
  );
  await expect(stationAlert.locator("p.muted")).toContainText(`Expires ${dates.stationUpcoming}`);
  await expect(stationAlertLink).toHaveAttribute(
    "href",
    "/certification-renewals#station-authorization",
  );
  await page.goto("/certification-renewals");

  // A complete station application clears the filing reminder without changing expiration.
  await submitApplication(page, a.station, dates.today);
  await page.reload();
  await expect(fieldValue(page, a.station, "date")).toHaveText(dates.stationUpcoming);
  await expect(badge(page, a.station)).toHaveText("Application submitted");
  await expect(card(page, a.station)).toContainText(
    `Complete application submitted ${dates.today}`,
  );
  await expect(fieldValue(page, a.station, "filing")).toHaveText(
    addDays(dates.stationUpcoming, -30),
  );
  await page.goto("/dashboard");
  await expect(page.locator(".business-attention a[href*='#station-authorization']")).toHaveCount(
    0,
  );
  await page.goto("/certification-renewals");
  await confirmDate(page, a.station, dates.renewed);
  await page.reload();
  await expect(fieldValue(page, a.station, "date")).toHaveText(dates.renewed);
  await expect(fieldValue(page, a.station, "filing")).toHaveText(addDays(dates.renewed, -30));
  await expect(badge(page, a.station)).toHaveText("120 days remaining");
  await openEdit(page, a.station);
  await card(page, a.station).locator(".renewal-history > summary").click();
  const stationHistory = card(page, a.station).locator(".renewal-history li").first();
  await expect(stationHistory).toContainText(`${dates.stationUpcoming} → ${dates.renewed}`);
  await expect(stationHistory).toContainText(`Complete application submitted: ${dates.today} → —`);

  // Opening and closing Edit only changes the disclosure state; unsaved inputs are not persisted.
  const draft = await openEdit(page, a.soon);
  await draft.locator('select[name="progress"]').selectOption("IN_PROGRESS");
  await draft.locator(":scope > summary").click();
  await expect(draft).toHaveJSProperty("open", false);
  await page.reload();
  await openEdit(page, a.soon);
  await expect(card(page, a.soon).locator('select[name="progress"]')).toHaveValue("NOT_STARTED");
  // Station scope: one configured station card and no other station's hash in the page.
  await expect(page.locator(`article.renewal-card#${a.station}`)).toHaveCount(1);
  expect(await page.content()).not.toContain(fixture.otherStationHash);
  await expect(
    page.getByRole("link", { name: "View automated reminder policies" }),
  ).toBeVisible();

  // Owner assigns a renewal owner and progress; the values persist after reload.
  await saveProgress(page, a.soon, fixture.adminId, "IN_PROGRESS");
  await saveProgress(page, a.station, fixture.adminId, "IN_PROGRESS");
  await page.reload();
  await expect(card(page, a.soon).locator('select[name="progress"]')).toHaveValue("IN_PROGRESS");
  await expect(card(page, a.soon).locator('select[name="ownerId"]')).toHaveValue(fixture.adminId);
  await expect(fieldValue(page, a.soon, "owner")).toHaveText(fixture.adminName);
  await expect(badge(page, a.soon)).toHaveText("Filing deadline passed");
  await expect(card(page, a.station).locator('select[name="progress"]')).toHaveValue("IN_PROGRESS");

  // Expired remains expired while renewal is in progress.
  await saveProgress(page, a.expired, null, "IN_PROGRESS");
  await page.reload();
  await expect(badge(page, a.expired)).toHaveText("Expired");
  await openEdit(page, a.expired);
  await expect(card(page, a.expired).locator('select[name="progress"]')).toHaveValue("IN_PROGRESS");

  // Existing dates reject same-or-earlier replacements before the confirmation dialog.
  const soonEditor = await openEdit(page, a.soon);
  const soonDate = soonEditor.locator('input[name="expirationDate"]');
  await soonDate.fill(dates.expired);
  expect(await soonDate.evaluate((el) => (el as HTMLInputElement).validity.rangeUnderflow)).toBe(
    true,
  );
  await card(page, a.soon)
    .getByRole("button", { name: "Save confirmed expiration", exact: true })
    .click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await soonDate.fill("");

  // The phone layout keeps the expanded forms usable, including confirming a missing date.
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileEditor = await openEdit(page, a.missing);
  await expect(mobileEditor.locator('select[name="ownerId"]')).toBeVisible();
  await expect(mobileEditor.locator('select[name="progress"]')).toBeVisible();
  await expect(mobileEditor.locator('input[name="expirationDate"]')).toBeVisible();
  const mobileFormWidth = await mobileEditor.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return { left: rect.left, right: rect.right, width: window.innerWidth };
  });
  expect(mobileFormWidth.left).toBeGreaterThanOrEqual(0);
  expect(mobileFormWidth.right).toBeLessThanOrEqual(mobileFormWidth.width);
  // Missing date accepts an actual past date through the confirmation dialog.
  await expect(
    card(page, a.missing).locator("h3", { hasText: "Record expiration date" }),
  ).toBeVisible();
  await confirmDate(page, a.missing, dates.pastMissing);
  const mobileProgressEditor = await openEdit(page, a.missing);
  await mobileProgressEditor.locator('select[name="ownerId"]').selectOption(fixture.adminId);
  await mobileProgressEditor.locator('select[name="progress"]').selectOption("IN_PROGRESS");
  await mobileProgressEditor
    .getByRole("button", { name: "Save renewal details", exact: true })
    .click();
  await expect(fieldValue(page, a.missing, "owner")).toHaveText(fixture.adminName);
  await page.reload();
  await openEdit(page, a.missing);
  await expect(card(page, a.missing).locator('select[name="ownerId"]')).toHaveValue(
    fixture.adminId,
  );
  await expect(card(page, a.missing).locator('select[name="progress"]')).toHaveValue("IN_PROGRESS");
  await expect(badge(page, a.missing)).toHaveText("Expired");

  // Confirmed renewal to +120 days clears the expired state and records history.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await confirmDate(page, a.expired, dates.renewed);
  await expect(badge(page, a.expired)).toHaveText("120 days remaining");
  await page.reload();
  await expect(fieldValue(page, a.expired, "date")).toHaveText(dates.renewed);
  await expect(fieldValue(page, a.expired, "filing")).toHaveText(addDays(dates.renewed, -30));
  await openEdit(page, a.expired);
  await expect(card(page, a.expired).locator('select[name="progress"]')).toHaveValue("NOT_STARTED");
  const history = card(page, a.expired).locator(".renewal-history li").first();
  await card(page, a.expired).locator(".renewal-history > summary").click();
  await expect(history).toContainText(`${dates.expired} → ${dates.renewed}`);
  await expect(history).toContainText("Recorded by Regression Owner");
  const stamp = await history.locator("time").getAttribute("datetime");
  expect(Math.abs(Date.now() - new Date(stamp!).getTime())).toBeLessThan(10 * 60 * 1000);

  // Dashboard links each live alert once, suppresses submitted/renewed cycles, and omits missing dates.
  await page.goto("/dashboard");
  const attention = page.locator(".business-attention");
  await expect(attention.locator(`a[href*="#${a.soon}"]`)).toHaveCount(1);
  await expect(attention.locator(`a[href*="#${a.upcoming}"]`)).toHaveCount(1);
  await expect(attention.locator(`a[href*="#${a.expired}"]`)).toHaveCount(0);
  await expect(attention.locator(`a[href*="#${a.current}"]`)).toHaveCount(0);
  await expect(attention.locator(`a[href*="#${a.owner}"]`)).toHaveCount(0);
  await expect(attention.locator(`a[href*="#${a.submitted}"]`)).toHaveCount(0);
  await expect(attention.locator(`a[href*="#${a.visualMissing}"]`)).toHaveCount(0);
  await expect(attention.locator(`a[href*="#${a.missing}"]`)).toHaveCount(1);
  await expect(attention.locator('a[href*="#station-authorization"]')).toHaveCount(0);
  await expect(attention.locator("h3", { hasText: "Renewal Soon Inspector" })).toHaveCount(1);
  await expect(attention.locator("h3", { hasText: "Filing deadline passed" })).toHaveCount(1);
  await expect(attention.locator("h3", { hasText: "Filing deadline approaching" })).toHaveCount(1);
  await expect(attention.locator("h3", { hasText: "Renewal Expired Inspector" })).toHaveCount(0);
  await expect(attention.locator("h3", { hasText: "Renewal Missing Inspector" })).toHaveCount(1);
  await expect(attention.locator("h3", { hasText: "Station authorization" })).toHaveCount(0);
  await expect(attention.locator(`a[href*="#${a.soon}"]`)).toHaveAttribute(
    "href",
    new RegExp(`/certification-renewals#${a.soon}$`),
  );
  await expect(attention.locator(`a[href*="#${a.upcoming}"]`)).toHaveAttribute(
    "href",
    new RegExp(`/certification-renewals#${a.upcoming}$`),
  );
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
  expect(box!.y).toBeLessThan(1000);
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
    await expect(page.getByRole("link", { name: "View automated reminders" })).toHaveCount(0);
    await expect(card(page, a.soon).locator('input[name="submittedOn"]')).toHaveCount(0);
    await expect(card(page, a.owner)).toContainText(
      "An owner must update renewals for this privileged staff account.",
    );
    await expect(card(page, a.owner).locator("form")).toHaveCount(0);
    await expect(card(page, a.owner).locator('select[name="progress"]')).toHaveCount(0);
    await openEdit(page, a.owner);
    await expect(
      card(page, a.owner).getByText("An owner must update renewals", { exact: false }),
    ).toBeVisible();
    await expect(card(page, a.owner).locator('select[name="progress"]')).toHaveCount(0);
    await openEdit(page, a.soon);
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
  await expect(page.locator("details.renewal-edit[open]")).toHaveCount(0);
  const a = ids();
  for (const layout of layouts) {
    await page.setViewportSize({ width: layout.width, height: layout.height });
    await page.evaluate(
      (theme) => localStorage.setItem("theme", theme),
      layout.dark ? "dark" : "light",
    );
    await page.reload();
    await expect(page.locator("html")).toHaveClass(layout.dark ? /dark/ : /light/);
    await expect(page.locator(".renewal-card h2").first()).toBeVisible();
    for (const [anchor, date, status] of [
      [a.station, fixture.dates.renewed, "120 days remaining"],
      [a.visualMissing, "—", "Expiration date missing"],
    ] as const) {
      await expect(fieldValue(page, anchor, "date")).toHaveText(date);
      await expect(badge(page, anchor)).toHaveText(status);
      await expect(badge(page, anchor)).toBeVisible();
      if (status === "Expiration date missing") {
        await expect(
          card(page, anchor).getByText("Expiration date missing", { exact: true }),
        ).toHaveCount(1);
      }
      const contrast = await badge(page, anchor).evaluate((element) => {
        const channels = (value: string) =>
          value
            .match(/[\d.]+/g)
            ?.slice(0, 3)
            .map(Number) ?? [];
        const luminance = (value: string) => {
          const rgb = channels(value).map((channel) => {
            const normalized = channel / 255;
            return normalized <= 0.04045
              ? normalized / 12.92
              : ((normalized + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
        };
        const style = getComputedStyle(element);
        const foreground = luminance(style.color);
        const background = luminance(style.backgroundColor);
        return (
          (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05)
        );
      });
      expect(contrast, `${layout.name} ${anchor} status text contrast`).toBeGreaterThanOrEqual(4.5);
    }
    await page.evaluate(() => document.fonts.ready);
    const metrics = await page.evaluate(() => {
      const viewport = window.innerWidth;
      const overflowing = [
        ...document.querySelectorAll(
          ".renewal-card, .renewal-row, .renewal-identity, .renewal-field, .renewal-edit",
        ),
      ]
        .filter((el) => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && (rect.right > viewport + 1 || rect.left < -1);
        })
        .map((el) => {
          const rect = el.getBoundingClientRect();
          return {
            className: String(el.className || el.tagName),
            left: Math.round(rect.left),
            right: Math.round(rect.right),
          };
        })
        .slice(0, 5);
      return {
        viewport,
        scrollWidth: document.documentElement.scrollWidth,
        overflowing,
        paddings: [...document.querySelectorAll(".renewal-row")].map(
          (el) => getComputedStyle(el).padding,
        ),
        cards: document.querySelectorAll(".renewal-card").length,
      };
    });
    await page.screenshot({
      path: path.join(output, `${layout.name}.png`),
      fullPage: true,
      animations: "disabled",
    });
    expect(metrics.scrollWidth, layout.name).toBeLessThanOrEqual(metrics.viewport);
    expect(metrics.overflowing, layout.name).toEqual([]);
    expect(metrics.cards, layout.name).toBeGreaterThanOrEqual(6);
    expect(
      metrics.paddings.every((padding) =>
        layout.width <= 680 ? padding === "14px" : padding === "14px 16px",
      ),
      layout.name,
    ).toBe(true);
    if (layout.width > 680) {
      const positions = await page.evaluate(
        (anchors) => {
          const left = (anchor: string, field: string) =>
            document.querySelector(`#${anchor} .renewal-field-${field}`)?.getBoundingClientRect()
              .left ?? -1;
          return ["date", "status", "owner"].map((field) =>
            Math.abs(left(anchors.first, field) - left(anchors.second, field)),
          );
        },
        { first: a.soon, second: a.expired },
      );
      expect(
        positions.every((difference) => difference <= 1),
        layout.name,
      ).toBe(true);
    } else {
      const editButton = card(page, a.soon).locator(".renewal-edit-toggle");
      const box = await editButton.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(84);
      expect(box?.height).toBeGreaterThanOrEqual(44);
      await openEdit(page, a.soon);
      await expect(card(page, a.soon).locator('select[name="ownerId"]')).toBeVisible();
      await expect(card(page, a.soon).locator('input[name="expirationDate"]')).toBeVisible();
    }
  }
  expect(errors).toEqual([]);
});
