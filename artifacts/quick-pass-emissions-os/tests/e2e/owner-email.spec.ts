import { test, expect } from "@playwright/test";
import { login, form, save } from "./workflow-helpers";
import { PrismaClient } from "@prisma/client";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";
test("owner can preview and persist daily report recipients without sending", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await login(page, "owner@example.test");
  await page.goto("/automation");
  const row = page.getByRole("article", { name: "Daily owner email" });
  await expect(row.getByRole("switch")).toBeDisabled();
  await expect(row.getByText(/Delivery on hold. Missing:/)).toBeVisible();
  await row.getByRole("button", { name: "Configure" }).click();
  const f = form(page, "Save owner email settings");
  await f.getByRole("checkbox", { name: /Regression Owner/ }).check();
  await f.getByLabel("Run time (Eastern)").fill("17:15");
  await f.getByRole("checkbox", { name: "Sunday", exact: true }).uncheck();
  await expect(f.getByRole("combobox")).toHaveCount(0);
  await save(f, "Save owner email settings");
  await page.reload();
  await row.getByRole("button", { name: "Configure" }).click();
  await expect(
    f.getByRole("checkbox", { name: /Regression Owner/ }),
  ).toBeChecked();
  await expect(f.getByLabel("Run time (Eastern)")).toHaveValue("17:15");
  await expect(
    f.getByRole("checkbox", { name: "Sunday", exact: true }),
  ).not.toBeChecked();
  await expect(row.getByRole("switch")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await row.getByRole("link", { name: "Delivery diagnostics" }).click();
  await expect(page.locator("#delivery-diagnostics")).toHaveAttribute(
    "open",
    "",
  );
  await expect(page.getByText(/Delivery is on hold/)).toBeVisible();
  await page.getByRole("link", { name: "Edit email schedule" }).click();
  await expect(page).toHaveURL(/#daily-owner-email$/);
  await expect(row.getByRole("button", { name: "Configure" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await row
    .getByRole("link", { name: "Preview report & view history" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Daily owner email", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#delivery-diagnostics")).not.toHaveAttribute(
    "open",
    "",
  );
  await expect(
    page.getByRole("button", { name: "Save owner email settings" }),
  ).toHaveCount(0);
  await page.getByText("Preview today’s owner report", { exact: true }).click();
  await expect(page.getByText(/Tests performed:/)).toBeVisible();
  await expect(page.getByText(/Gross pay:/)).toBeVisible();
  await expect(page.getByText("No emails queued yet.")).toBeVisible();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        (value) => localStorage.setItem("theme", value),
        theme,
      );
      await expect(page).toHaveURL(/\/automation\/daily-email$/);
      await page.reload();
      if (theme === "dark")
        await expect(page.locator("html")).toHaveClass(/dark/);
      else await expect(page.locator("html")).not.toHaveClass(/dark/);
      await expect(
        page.getByRole("heading", { name: "Report preview" }),
      ).toBeVisible();
      const capture = process.env.E2E_OWNER_EMAIL_CAPTURE_DIR;
      if (capture) {
        await mkdir(capture, { recursive: true });
        await page.screenshot({
          path: path.join(capture, `report-${width}-${theme}.png`),
          fullPage: true,
        });
      }
      await page.getByRole("link", { name: "Edit email schedule" }).click();
      await expect(
        row.getByRole("button", { name: "Configure" }),
      ).toHaveAttribute("aria-expanded", "true");
      await expect(f.getByLabel("Run time (Eastern)")).toBeVisible();
      await expect(row.getByRole("switch")).toBeDisabled();
      if (capture)
        await row.screenshot({
          path: path.join(capture, `schedule-${width}-${theme}.png`),
        });
      await row
        .getByRole("link", { name: "Preview report & view history" })
        .click();
      await expect(page).toHaveURL(/\/automation\/daily-email$/);
      await expect(
        page.getByRole("heading", { name: "Report preview" }),
      ).toBeVisible();
    }
  }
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
    const now = new Date();
    const report = await db.ownerEmailReport.create({
      data: { businessId, date: "2026-10-12", generatedAt: now, payload: {} },
    });
    await db.ownerSummaryEmail.create({
      data: {
        businessId,
        reportId: report.id,
        reportDate: report.date,
        userId: owner.id,
        revision: 1,
        status: "FAILED",
        attempts: 1,
        nextAttemptAt: now,
        firstAttemptAt: now,
        toEmail: owner.email,
        fromEmail: "reports@example.test",
        subject: "Fixture report",
        html: "<p>Saved fixture report</p>",
        text: "Saved fixture report",
        failure: "Fixture provider rejection",
      },
    });
    await page.reload();
    const delivery = page
      .getByRole("row")
      .filter({ hasText: "Fixture provider rejection" });
    await expect(delivery).toBeVisible();
    await expect(
      delivery.getByRole("button", { name: "Retry email" }),
    ).toBeVisible();
    await delivery.getByRole("button", { name: "Retry email" }).click();
    await expect(delivery.getByRole("status")).toContainText(
      /no longer authorized|setup is incomplete|email connection is required/i,
    );
    await delivery.getByRole("link", { name: report.date }).click();
    await expect(
      page.getByText("Saved fixture report", { exact: true }),
    ).toBeVisible();
    await page.goto("/automation");
    await expect(row.getByText(/Delivery failed/)).toBeVisible();
  } finally {
    await db.$disconnect();
  }
});
test("managers cannot open owner email settings or private report routes", async ({
  page,
}) => {
  await login(page, "manager@example.test");
  for (const route of [
    "/automation/daily-email",
    "/automation/daily-email/reports/not-a-report",
  ]) {
    await page.goto(route);
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(
      page.getByRole("heading", { name: "Daily owner email", exact: true }),
    ).toHaveCount(0);
  }
});
