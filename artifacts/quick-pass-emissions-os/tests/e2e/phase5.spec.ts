import { test, expect } from "@playwright/test";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";
import { login, form, save } from "./workflow-helpers";

test("Phase 5 owner configuration, archived operations reports, report export and failed-job retry", async ({
  page,
}) => {
  await login(page, "owner@example.test");
  await page.goto("/automation");
  await page.goto("/automation/reminders");
  await page
    .getByRole("article", {
      name: "Maintenance, certification & station authorization alerts",
      exact: true,
    })
    .getByRole("button", { name: "Configure" })
    .click();
  const f = form(page, "Save certification policy");
  await f.getByLabel("Policy status").selectOption("true");
  await f.getByLabel("Advance notice days before due").fill("0");
  await f.getByLabel("Escalate after days overdue").fill("365");
  await f
    .getByRole("group", {
      name: "Recipients (advance and overdue)",
      exact: true,
    })
    .getByRole("checkbox", {
      name: /Navigation Fixture ADMIN/,
    })
    .check();
  await f
    .getByRole("group", { name: "Escalation recipients", exact: true })
    .getByRole("checkbox", { name: /Regression Owner/ })
    .check();
  await save(f, "Save certification policy");
  await page.goto("/automation");
  await expect(
    page.getByText("Inventory forecast policies", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Automation activity" }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Activity filters" })
    .getByRole("link", { name: "Jobs", exact: true })
    .click();
  await page
    .getByText("Synthetic terminal failure for owner retry", { exact: true })
    .locator("..")
    .getByText("View job details")
    .click();
  await save(form(page, "Authorize retry"), "Authorize retry", true);
  await page.goto("/settings");
  await expect(
    page.getByRole("button", { name: "Run operations check" }),
  ).toHaveCount(0);
  await page.goto("/summaries");
  await page
    .getByRole("link", { name: "Open snapshot", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Schedule and boundaries", exact: true }),
  ).toBeVisible();
  const snapshotUrl = page.url();
  const snapshot = await page.locator("main").innerText();
  await page.goto("/notifications");
  await expect(
    page.getByRole("link", { name: /Archived operations report:/ }).first(),
  ).toBeVisible();
  await page.goto("/automation");
  await expect(
    page.getByText("Inventory forecast policies", { exact: true }),
  ).toHaveCount(0);
  await page.goto("/overview");
  await expect(
    page.getByRole("heading", {
      name: "Verify certificate stock",
      exact: true,
    }),
  ).toBeVisible();
  await page.goto(snapshotUrl);
  await expect.poll(() => page.locator("main").innerText()).toBe(snapshot);
  await page.goto("/reports?dataset=certificates");
  const downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("link", { name: "Download CSV (all rows)", exact: true })
    .click();
  const stream = await (await downloadPromise).createReadStream();
  let csv = "";
  for await (const chunk of stream!) csv += chunk.toString();
  expect(csv).toContain("e2e-delivery");
  await page.goto("/automation");
  await expect(
    page.getByRole("button", { name: "Authorize retry", exact: true }),
  ).toHaveCount(0);
});

test("Phase 5 management reminder acknowledgement persists while private owner records stay protected", async ({
  page,
}) => {
  assertOwnedDatabase(process.env);
  // Workers are disabled in the isolated browser server. Run the same
  // policy reconciliation once for the overdue inspector, without delivery.
  const { runInBusiness } = await import("../../src/lib/tenancy/scope");
  const { db } = await import("../../src/lib/db");
  const { reconcileReminders } =
    await import("../../src/modules/automation/reminders");
  await runInBusiness("quick-pass", () =>
    db.$transaction((tx) =>
      reconcileReminders(tx, new Date(), ["CERTIFICATION"]),
    ),
  );
  await login(page, "manager@example.test");
  await page.goto("/reminders");
  const reminder = page
    .locator(".list-row")
    .filter({ has: page.getByRole("link", { name: "Open source record" }) });
  await expect(reminder).toHaveCount(1);
  await reminder
    .getByRole("button", { name: "Acknowledge", exact: true })
    .click();
  await expect(reminder.getByText(/Acknowledged/)).toBeVisible();
  await page.reload();
  await expect(reminder.getByText(/Acknowledged/)).toBeVisible();
  await reminder.getByRole("link", { name: "Open source record" }).click();
  await expect(page).toHaveURL(/\/certification-renewals#employee-/);
  await expect(
    page.getByText("Demo Al", { exact: true }).first(),
  ).toBeVisible();
  for (const route of ["/automation", "/overview", "/summaries"]) {
    await page.goto(route);
    await expect(page).toHaveURL(/\/dashboard(?:#attention-heading)?$/);
    await expect(
      page.getByRole("heading", {
        name: /Schedules|Live owner exceptions|Archived operations reports|Operational reports/,
      }),
    ).toHaveCount(0);
  }
  const denied = await page.request.get(
    "/api/reports/export?dataset=certificates&start=2026-10-01&end=2026-10-10",
  );
  expect(denied.status()).toBe(200);
  await login(page, "preparer@example.test");
  await page.goto("/reports?dataset=certificates");
  await expect(
    page.getByRole("heading", { name: "Operational reports", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator('select[name="dataset"] option')
        .evaluateAll((rows) =>
          rows.map((row) => (row as HTMLOptionElement).value),
        ),
    )
    .toEqual(["responsibilities", "maintenance", "downtime", "certificates"]);
  await page.goto("/automation");
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/reminders");
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
});
