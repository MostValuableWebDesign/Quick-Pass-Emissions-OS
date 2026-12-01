import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith("_test"))
    throw Error("Test database name must end in _test");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

(enabled ? describe : describe.skip)("monthly draft preparation in isolated PostgreSQL", () => {
  let db: PrismaClient;
  let billing: typeof import("@/modules/finance/monthly-billing");
  let owner: string, manager: string, dealer: string;
  const now = new Date("2026-12-01T15:00:00Z");
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    db = (await import("@/lib/db")).db;
    billing = await import("@/modules/finance/monthly-billing");
  });
  afterAll(async () => {
    if (db) await db.monthlyInvoiceSchedule.deleteMany();
    vi.useRealTimers();
  });
  beforeEach(async () => {
    await db.$executeRawUnsafe(
      'TRUNCATE "MonthlyInvoiceSchedule", "MonthlyInvoicePreparation", "Dealership", "User" CASCADE',
    );
    owner = (
      await db.user.create({
        data: { name: "Fixture owner", email: `${randomUUID()}@example.test`, role: "OWNER" },
      })
    ).id;
    manager = (
      await db.user.create({
        data: { name: "Fixture manager", email: `${randomUUID()}@example.test`, role: "ADMIN" },
      })
    ).id;
    dealer = (
      await db.dealership.create({
        data: {
          code: randomUUID(),
          name: "Fixture Motors",
          billingAddress: "Fixture billing",
          notes: "",
          termsDays: 15,
          defaultRateCents: 1500,
          taxBps: 0,
          termsReference: "Owner fixture terms",
          termsAuthorizedBy: owner,
          termsAuthorizedAt: now,
        },
      })
    ).id;
  });
  const configure = () =>
    billing.configureMonthlyBilling(owner, { enabled: true, version: -1, firstMonth: "2026-11" });
  async function service(date = "2026-11-16", dealershipId = dealer) {
    return db.dealerService.create({
      data: {
        dealershipId,
        date,
        description: "Emissions inspections",
        quantity: 1,
        unitCents: 1500,
        reference: randomUUID(),
        evidence: "Fixture VIR",
        createdBy: owner,
        vehicleVins: [{ vin: "FIXTUREVIN12345678" }],
      },
    });
  }

  it("creates a review-only monthly draft, retaining VINs and excluding other months or allocated services", async () => {
    await configure();
    const included = await service();
    const older = await service("2026-10-31");
    const newer = await service("2026-12-01");
    const voided = await service("2026-11-02");
    await db.dealerService.update({
      where: { id: voided.id },
      data: { voidDate: "2026-11-03", voidReason: "Fixture void" },
    });
    const f = await import("@/modules/finance/service");
    const billed = await service("2026-11-04");
    const oldInvoice = await f.createInvoice(owner, {
      dealershipId: dealer,
      issueDate: "2026-11-05",
      serviceIds: [billed.id],
    });
    expect((await billing.prepareMonthlyInvoiceDrafts(now)).prepared).toBe(1);
    const invoice = await db.dealerInvoice.findFirstOrThrow({
      where: { billingMonth: "2026-11" },
      include: { lines: true },
    });
    expect(invoice).toMatchObject({
      state: "DRAFT",
      issueDate: "2026-12-01",
      dueDate: "2026-12-16",
      totalCents: 1500,
      approvedAt: null,
      sentDate: null,
      autoApproveOnIssueDate: false,
      stripePaymentToken: null,
    });
    expect(invoice.lines).toHaveLength(1);
    expect(invoice.lines[0]).toMatchObject({
      serviceId: included.id,
      description: expect.stringContaining("FIXTUREVIN12345678"),
    });
    const exported = await f.exportFinance(owner, {
      dataset: "invoices",
      start: "2026-12-01",
      end: "2026-12-01",
    });
    expect(exported).toContain("billing_month");
    expect(exported).toContain("2026-11");
    expect(
      (await db.dealerInvoice.findUniqueOrThrow({ where: { id: oldInvoice.id } })).totalCents,
    ).toBe(oldInvoice.totalCents);
    expect(
      (await db.dealerService.findUniqueOrThrow({ where: { id: older.id } })).invoiceId,
    ).toBeNull();
    expect(
      (await db.dealerService.findUniqueOrThrow({ where: { id: newer.id } })).invoiceId,
    ).toBeNull();
    expect(
      (await db.monthlyInvoiceSchedule.findUniqueOrThrow({ where: { id: "monthly" } })).nextMonth,
    ).toBe("2026-12");
  });

  it("does nothing before the due date/time or while paused", async () => {
    await service();
    expect((await billing.prepareMonthlyInvoiceDrafts(now)).status).toBe("paused");
    await configure();
    expect(
      (await billing.prepareMonthlyInvoiceDrafts(new Date("2026-12-01T13:59:59Z"))).status,
    ).toBe("not-due");
    expect(await db.dealerInvoice.count()).toBe(0);
  });

  it("prevents duplicate drafts and allocations across concurrent workers", async () => {
    await configure();
    const row = await service();
    await Promise.all([
      billing.prepareMonthlyInvoiceDrafts(now),
      billing.prepareMonthlyInvoiceDrafts(now),
    ]);
    expect(await db.dealerInvoice.count()).toBe(1);
    expect(await db.monthlyInvoicePreparation.count()).toBe(1);
    expect(await db.dealerInvoiceLine.count({ where: { serviceId: row.id } })).toBe(1);
  });

  it("does not recreate a deleted draft or silently include late-uploaded services", async () => {
    await configure();
    await service();
    await billing.prepareMonthlyInvoiceDrafts(now);
    const invoice = await db.dealerInvoice.findFirstOrThrow();
    await db.dealerService.updateMany({ data: { invoiceId: null } });
    await db.dealerInvoiceLine.deleteMany();
    await db.dealerInvoice.delete({ where: { id: invoice.id } });
    await service("2026-11-30");
    // Simulate replay of the same occurrence; its retained preparation record is the guard.
    await db.monthlyInvoiceSchedule.update({
      where: { id: "monthly" },
      data: { nextMonth: "2026-11" },
    });
    await billing.prepareMonthlyInvoiceDrafts(now);
    expect(await db.dealerInvoice.count()).toBe(0);
  });

  it("records empty months without creating zero invoices and catches up one month per run", async () => {
    await configure();
    await billing.prepareMonthlyInvoiceDrafts(now);
    expect(await db.dealerInvoice.count()).toBe(0);
    expect((await db.monthlyInvoicePreparation.findFirstOrThrow()).outcome).toBe("EMPTY");
    await service("2026-12-16");
    const january = new Date("2027-01-04T15:00:00Z");
    expect((await billing.prepareMonthlyInvoiceDrafts(january)).prepared).toBe(1);
    expect((await db.dealerInvoice.findFirstOrThrow()).billingMonth).toBe("2026-12");
  });

  it("keeps failures retryable without rolling back another dealership's successful draft", async () => {
    await configure();
    const broken = await db.dealership.create({
      data: {
        code: randomUUID(),
        name: "Fixture missing terms",
        billingAddress: "Fixture",
        notes: "",
      },
    });
    await service();
    await service("2026-11-02", broken.id);
    const result = await billing.prepareMonthlyInvoiceDrafts(now);
    expect(result).toMatchObject({ prepared: 1, failed: 1 });
    expect(
      await db.monthlyInvoiceSchedule.findUniqueOrThrow({ where: { id: "monthly" } }),
    ).toMatchObject({ nextMonth: "2026-11", lastError: expect.any(String) });
    await db.dealership.update({
      where: { id: broken.id },
      data: {
        termsDays: 15,
        defaultRateCents: 1500,
        taxBps: 0,
        termsReference: "Fixture reviewed terms",
        termsAuthorizedAt: now,
        termsAuthorizedBy: owner,
      },
    });
    expect((await billing.prepareMonthlyInvoiceDrafts(now)).prepared).toBe(1);
    expect(await db.dealerInvoice.count()).toBe(2);
  });

  it("allows more than 100 services on one monthly invoice", async () => {
    await configure();
    await db.dealerService.createMany({
      data: Array.from({ length: 101 }, () => ({
        dealershipId: dealer,
        date: "2026-11-20",
        description: "Fixture inspection",
        quantity: 1,
        unitCents: 1500,
        reference: randomUUID(),
        evidence: "Fixture VIR",
        createdBy: owner,
      })),
    });
    expect((await billing.prepareMonthlyInvoiceDrafts(now)).prepared).toBe(1);
    expect(
      (await db.dealerInvoice.findFirstOrThrow({ include: { lines: true } })).lines,
    ).toHaveLength(101);
  });

  it("requires owner authorization and rejects stale edits or a demoted authorizer", async () => {
    await expect(
      billing.configureMonthlyBilling(manager, { enabled: true, version: -1 }),
    ).rejects.toThrow("permission");
    await expect(billing.prepareMonthlyInvoiceDrafts(now, manager)).rejects.toThrow("permission");
    await configure();
    await expect(
      billing.configureMonthlyBilling(owner, { enabled: false, version: -1 }),
    ).rejects.toThrow("changed");
    await service();
    await db.user.update({ where: { id: owner }, data: { role: "ADMIN" } });
    await expect(billing.prepareMonthlyInvoiceDrafts(now)).rejects.toThrow("permission");
    expect(await db.dealerInvoice.count()).toBe(0);
  });
});
