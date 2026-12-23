import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import { randomUUID } from "node:crypto";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";
import { execFileSync } from "node:child_process";
import { approveFixture, allowManualFixture } from "../../review/gcaf-fixtures";
import { digest } from "../../src/modules/station/report";
import { login, privatePassword } from "./workflow-helpers";

test("Quick Pass retains the managed panel and a restricted manager cannot open settings", async ({
  page,
}) => {
  assertOwnedDatabase(process.env);
  await page.goto("/settings/gcaf");
  await expect(
    page.getByRole("heading", { name: "Connect GCAF", exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("Synthetic provider")).toHaveCount(0);
  await login(page, "manager@example.test");
  await page.goto("/settings/gcaf");
  await expect(page).toHaveURL(/dashboard/);
});

test("independent owner verifies two stations and manages a persisted credential", async ({
  page,
}) => {
  assertOwnedDatabase(process.env);
  const db = new PrismaClient();
  try {
    const business = await db.business.create({
      data: { name: "Preview Emissions", slug: randomUUID() },
    });
    const businessId = business.id,
      email = randomUUID() + "@example.test";
    const user = await db.user.create({
      data: {
        businessId,
        name: "Preview Owner",
        email,
        emailVerified: true,
        role: "OWNER",
      },
    });
    await db.account.create({
      data: {
        id: randomUUID(),
        userId: user.id,
        accountId: user.id,
        providerId: "credential",
        password: await hashPassword(await privatePassword()),
      },
    });
    const stations = [];
    for (const [number, name] of [
      ["GA100201", "Pine Station"],
      ["GA100202", "Lake Station"],
    ]) {
      const s = await db.station.create({
        data: {
          businessId,
          name,
          registeredNumber: true,
          certificatePortal: number === "GA100201",
          stationHash: digest(number),
        },
      });
      stations.push({ number, id: s.id, analyzer: "UNIT1" });
    }
    await approveFixture(db, businessId, stations);
    await allowManualFixture(db, businessId, stations[0].id);
    await login(page, email);
    await page.goto("/settings/gcaf");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await expect(button("Verify and connect")).toBeDisabled();
    for (const name of ["Pine Station", "Lake Station"])
      await page.getByRole("checkbox", { name: new RegExp(name) }).check();
    await button("Verify and connect").click();
    await expect(page.getByText("Assigned", { exact: true })).toHaveCount(2);
    await page.reload();
    await button("Test connection").click();
    await expect(page.getByText("Station access verified.")).toBeVisible();
    await button("Rotate credential").click();
    await expect(page.getByText(/New credential verified/)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await button("Disconnect").click();
    await button("Confirm disconnect").click();
    await expect(button("Reconnect")).toBeDisabled();
    await page.getByRole("checkbox", { name: /Pine Station/ }).check();
    await button("Reconnect").click();
    await expect(page.getByText("Assigned", { exact: true })).toHaveCount(1);
    await expect(page.locator("input[type=password]")).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(
      await db.gcafCredentialVersion.count({
        where: { businessId, retiredAt: null },
      }),
    ).toBe(1);
    const stationId = stations[0].id;
    const tick = (lane: string) =>
      execFileSync(
        process.execPath,
        ["--import", "tsx", "scripts/gcaf-worker.ts", lane, "--once"],
        { stdio: "ignore", timeout: 20000 },
      );
    await page.goto("/performance?stationId=" + stationId);
    await button("Refresh today").click();
    await expect(page.getByText("ready", { exact: true })).toBeVisible();
    tick("daily");
    await page.reload();
    await expect(page.getByText(/5 accepted/)).toBeVisible();
    await page.goto("/performance/history?stationId=" + stationId);
    const date = await page
      .getByLabel("Through", { exact: true })
      .first()
      .inputValue();
    await page.getByLabel("Original CSV").setInputFiles({
      name: "report.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "Station ID,Inspection ID,Test Date,VIN,Result\nGA100201,M1," +
          date +
          ",1HGCM82633A004352,Pass",
      ),
    });
    await page.getByLabel(/Reported rows/).fill("1");
    await page.getByLabel(/I have permission/).check();
    await button("Preview CSV").click();
    await expect(page.getByText(/1 parsed/)).toBeVisible();
    await button("Approve eligible rows").click();
    await expect(button("Approve eligible rows")).toHaveCount(0);
    tick("history");
    await page.reload();
    await expect(page.getByText(/1 accepted/)).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.goto("/certificates?stationId=" + stationId);
    await button("Refresh today").click();
    await expect(page.getByText("ready", { exact: true })).toBeVisible();
    tick("daily");
    await page.reload();
    await expect(page.getByText(/50 certificates/)).toBeVisible();
    await page.goto("/automation?stationId=" + stationId);
    await expect(page.getByText("Daily station checks")).toBeVisible();
    await expect(page.getByText("Station import activity")).toBeVisible();
    await expect(page.getByText(/1 accepted/)).toBeVisible();
  } finally {
    await db.$disconnect();
  }
});
