import { readFile } from "node:fs/promises";
import path from "node:path";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";
import { login } from "./workflow-helpers";
import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";

test("a signed-in owner cannot switch to a foreign station, list its dealer, or download its invoice", async ({
  page,
}) => {
  test.setTimeout(180000);
  assertOwnedDatabase(process.env);
  const db = new PrismaClient();
  const tag = randomUUID().slice(0, 8);
  try {
    const issuer = await db.business.create({
      data: { name: "Independent " + tag, slug: "independent-" + tag },
    });
    const businessId = issuer.id;
    const station = await db.station.create({
      data: {
        name: "Private station " + tag,
        businessId,
        stationHash: randomUUID(),
      },
    });
    const foreign = await db.dealership.create({
      data: {
        businessId,
        code: "FOREIGN-" + tag,
        name: "Private " + tag,
        billingAddress: "Synthetic",
      },
    });
    const own = await db.dealership.create({
      data: {
        businessId: "quick-pass",
        code: "LOCAL-" + tag,
        name: "Local " + tag,
        billingAddress: "Synthetic",
      },
    });
    const invoice = await db.dealerInvoice.create({
      data: {
        businessId,
        dealershipId: foreign.id,
        number: "I-" + tag,
        issueDate: "2026-01-01",
        dueDate: "2026-01-31",
        subtotalCents: 100,
        taxBps: 0,
        taxCents: 0,
        totalCents: 100,
        snapshot: {},
        notes: "",
        createdBy: "fixture",
      },
    });
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/dashboard/);
    await page.context().addCookies([
      {
        name: "eos-station",
        value: station.id,
        url: new URL(page.url()).origin,
      },
    ]);
    await page.goto("/dealerships?q=" + tag);
    await expect(page.locator("main")).toContainText(own.name);
    await expect(page.locator("main")).not.toContainText(foreign.name);
    const pdf = await page.request.get("/api/invoices/" + invoice.id + "/pdf");
    expect(pdf.status()).toBe(404);
    const exported = await page.request.get(
      "/api/finance/export?dataset=invoices&start=2026-01-01&end=2026-01-31",
    );
    expect(exported.status()).toBe(200);
    expect(await exported.text()).not.toContain(invoice.number);
  } finally {
    await db.$disconnect();
  }
});

test("a manager cannot switch to an ungranted station or export business finances", async ({
  page,
}) => {
  test.setTimeout(180000);
  assertOwnedDatabase(process.env);
  const db = new PrismaClient();
  try {
    const fixture = JSON.parse(
      await readFile(
        path.join(process.env.E2E_PRIVATE_DIR!, "workflow.json"),
        "utf8",
      ),
    );
    const user = await db.user.findUniqueOrThrow({
      where: { email: fixture.accounts["manager@example.test"] },
    });
    expect(user.role).toBe("ADMIN");
    const businessId = user.businessId!;
    const stations = [];
    for (const name of ["Allowed", "Restricted"]) {
      stations.push(
        await db.station.create({
          data: {
            name: name + " " + randomUUID().slice(0, 6),
            businessId,
            stationHash: randomUUID(),
          },
        }),
      );
    }
    await db.user.update({
      where: { id: user.id },
      data: { allStations: false, businessWideAccess: false },
    });
    await db.userStationAccess.deleteMany({ where: { userId: user.id } });
    await db.userStationAccess.create({
      data: { userId: user.id, stationId: stations[0].id },
    });
    await login(page, "manager@example.test");
    await page.context().addCookies([
      {
        name: "eos-station",
        value: stations[1].id,
        url: new URL(page.url()).origin,
      },
    ]);
    await page.reload();
    await expect(
      page.locator(".workspace-switcher-station").first(),
    ).toHaveText(stations[0].name);
    await expect(page.locator("body")).not.toContainText(stations[1].name);
    const denied = await page.request.get(
      "/api/finance/export?dataset=invoices&start=2026-01-01&end=2026-01-31",
    );
    expect(denied.status()).toBe(403);
    expect(denied.headers()["content-type"]).not.toContain("text/csv");
  } finally {
    await db.$disconnect();
  }
});
