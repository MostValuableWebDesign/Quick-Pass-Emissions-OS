import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";
import { login } from "./workflow-helpers";

test("collections shows and filters the partial balance, opens statements, and fits on a phone", async ({
  page,
}) => {
  assertOwnedDatabase(process.env);
  const db = new PrismaClient();
  const fixture = JSON.parse(
    await readFile(path.join(process.env.E2E_PRIVATE_DIR!, "workflow.json"), "utf8"),
  );
  const owner = await db.user.findUniqueOrThrow({
    where: { email: fixture.accounts["owner@example.test"] },
  });
  const manager = await db.user.findUniqueOrThrow({
    where: { email: fixture.accounts["manager@example.test"] },
  });
  const businessId = owner.businessId!;
  try {
    const dealer = await db.dealership.create({
      data: {
        businessId,
        name: "Browser Collections Test",
        code: randomUUID(),
        billingAddress: "100 Test Dr",
        email: "billing@example.test",
      },
    });
    const invoice = await db.dealerInvoice.create({
      data: {
        businessId,
        dealershipId: dealer.id,
        number: "E2E-COLLECTIONS-01",
        issueDate: "2020-01-01",
        dueDate: "2020-02-01",
        sentDate: "2020-01-02",
        deliveryReference: "Fixture delivery",
        state: "SENT",
        approvedAt: new Date("2020-01-01"),
        approvedBy: manager.id,
        createdBy: owner.id,
        taxBps: 0,
        subtotalCents: 126000,
        totalCents: 126000,
        taxCents: 0,
        notes: "",
        snapshot: {
          name: dealer.name,
          billingAddress: dealer.billingAddress,
          termsDays: 30,
          termsReference: "Test",
        },
      },
    });
    await db.dealerPayment.create({
      data: {
        businessId,
        invoiceId: invoice.id,
        amountCents: 123000,
        date: "2020-02-03",
        createdBy: owner.id,
        method: "CHECK",
        reference: randomUUID(),
        evidence: "Synthetic partial receipt",
      },
    });
    await login(page, "owner@example.test");
    await page.goto("/invoices/collections");
    await expect(page.getByRole("heading", { name: "Collections", exact: true })).toBeVisible();
    await expect(
      page
        .getByRole("navigation", { name: "Dealerships and billing" })
        .getByRole("link", { name: "Collections" }),
    ).toHaveAttribute("aria-current", "page");
    await page.getByLabel("Search dealerships").fill(dealer.name);
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(page).toHaveURL(/q=Browser/);
    await page.getByText(dealer.name, { exact: true }).click();
    const account = page.getByRole("link", { name: "Open collections account", exact: true });
    await expect(account).toHaveAttribute("href", `/invoices/collections/${dealer.id}`);
    await account.click();
    await expect(page.getByRole("heading", { name: dealer.name })).toBeVisible();
    await expect(page.getByText(/E2E-COLLECTIONS-01.*\$30\.00 due/)).toBeVisible();
    await page.getByRole("link", { name: "Preview statement", exact: true }).click();
    await expect(page.locator("pre.collection-preview")).toContainText(
      "Original $1,260.00 · Payments received $1,230.00 · Remaining $30.00",
    );
    await expect(page.getByRole("button", { name: "Send email", exact: true })).toBeDisabled();
    const response = await page.request.get(`/api/collections/${dealer.id}/statement`);
    expect(response.ok()).toBe(true);
    expect(response.headers()["content-type"]).toBe("application/pdf");
    expect((await response.body()).subarray(0, 5).toString()).toBe("%PDF-");
    await response.dispose();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => localStorage.setItem("theme", "dark"));
    await page.reload();
    await expect(page.locator("html")).toHaveClass(/dark/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.goto("/automation#dealer-collections");
    await expect(
      page.getByRole("switch", { name: "Dealership collections schedule" }),
    ).not.toBeChecked();
    if (businessId === "quick-pass") {
      await db.dealerCollectionMail.create({
        data: {
          businessId,
          dealershipId: dealer.id,
          requestKey: randomUUID(),
          kind: "AUTO",
          state: "AWAITING_APPROVAL",
          invoiceIds: [invoice.id],
          stages: [],
        },
      });
      await page.goto("/invoices/collections/approvals");
      const approvals = page.locator("#main");
      await expect(
        approvals.getByText(/replying YES or NO to the email sent to qpemissions@gmail\.com/i),
      ).toBeVisible();
      await expect(
        approvals.getByText(
          /A YES reply cannot approve this message until an active payment link is available/i,
        ),
      ).toBeVisible();
      await expect(approvals.getByRole("button", { name: "Approve and send", exact: true })).toHaveCount(
        0,
      );
      await expect(approvals.getByRole("button", { name: "Cancel email", exact: true })).toBeVisible();
    }
  } finally {
    await db.$disconnect();
  }
});
