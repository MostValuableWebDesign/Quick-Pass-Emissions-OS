import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { billingBrowserFixtures } from "../scripts/billing-browser-fixtures";
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith("_test"))
    throw new Error("An isolated test database is required.");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
(enabled ? describe : describe.skip)("billing workspace against isolated records", () => {
  let db: PrismaClient;
  let ownerId: string;
  let workerId: string;
  let fixture: Awaited<ReturnType<typeof billingBrowserFixtures>>;
  let finance: typeof import("@/modules/finance/service");
  let builder: typeof import("@/modules/finance/invoice-builder");
  beforeAll(async () => {
    db = (await import("@/lib/db")).db;
    await db.$executeRawUnsafe('TRUNCATE "Dealership", "User" CASCADE');
    ownerId = (
      await db.user.create({
        data: { name: "Synthetic owner", email: "billing-owner@example.test", role: "OWNER" },
      })
    ).id;
    workerId = (
      await db.user.create({
        data: {
          name: "Synthetic historical worker",
          email: "billing-worker@example.test",
          role: "EMPLOYEE",
        },
      })
    ).id;
    fixture = await billingBrowserFixtures(db, ownerId);
    finance = await import("@/modules/finance/service");
    builder = await import("@/modules/finance/invoice-builder");
  });
  afterAll(async () => {
    await db?.$disconnect();
  });
  it("reaches invoice history beyond the old hundred-record cap using database pagination", async () => {
    const last = await finance.invoiceOverview(ownerId, "", "active", {
      dealershipId: fixture.dealerId,
      page: 5,
    });
    expect(last.pagination).toMatchObject({ page: 5, total: 110, totalPages: 5 });
    expect(last.invoices).toHaveLength(10);
    const first = await finance.invoiceOverview(ownerId, "", "active", {
      dealershipId: fixture.dealerId,
      page: 1,
    });
    expect(first.invoices).toHaveLength(25);
    expect(first.invoices.map((i) => i.id)).not.toContain(last.invoices[0].id);
  });
  it("sorts invoices by dealership name before date and invoice number", async () => {
    const dealer = await db.dealership.create({
      data: { code: "sort-fixture", name: "Aardvark Motors", billingAddress: "Fixture address" },
    });
    const date = fixture.date;
    await db.dealerInvoice.create({
      data: {
        dealershipId: dealer.id,
        number: `QP-${date.slice(0, 4)}-9999`,
        issueDate: date,
        dueDate: date,
        state: "DRAFT",
        subtotalCents: 1,
        taxBps: 0,
        taxCents: 0,
        totalCents: 1,
        snapshot: {
          name: dealer.name,
          billingAddress: dealer.billingAddress,
          termsDays: 15,
          termsReference: "",
          contacts: [],
        },
        createdBy: ownerId,
        notes: "Sorting fixture",
      },
    });
    const result = await finance.invoiceOverview(ownerId, "", "active", { page: 1 });
    expect(result.invoices[0].dealership.name).toBe("Aardvark Motors");
    expect(result.invoices[0].number.endsWith("9999")).toBe(true);
  });
  it("filters derived status before paging and keeps archived invoices reachable", async () => {
    const drafts = await finance.invoiceOverview(ownerId, "", "active", {
      status: "DRAFT",
      dealershipId: fixture.dealerId,
      page: 2,
    });
    expect(drafts.pagination.total).toBe(110);
    expect(drafts.pagination.page).toBe(2);
    const paid = await finance.invoiceOverview(ownerId, "", "active", {
      status: "PAID",
      dealershipId: fixture.dealerId,
    });
    expect(paid.pagination.total).toBe(0);
    const archive = await finance.invoiceOverview(ownerId, "", "archived", {
      dealershipId: fixture.dealerId,
    });
    expect(archive.invoices.map((i) => i.id)).toEqual([fixture.archivedId]);
  });
  it("offers all eligible services rather than silently truncating to 100", async () => {
    const data = await builder.invoiceBuilderData(ownerId, fixture.dealerId);
    expect(data.services).toHaveLength(105);
    const account = await finance.dealerDetail(ownerId, fixture.dealerId);
    expect(account.unbilledCount).toBe(105);
    expect(account.unbilledTotalCents).toBe(157500);
  });
  it("keeps reads and draft creation free of delivery and payment effects", async () => {
    const data = await builder.invoiceBuilderData(ownerId, fixture.dealerId);
    const draft = await finance.createInvoice(ownerId, {
      dealershipId: fixture.dealerId,
      issueDate: fixture.date,
      serviceIds: [data.services[0].id],
      number: "",
      notes: "Synthetic draft",
    });
    expect(draft.state).toBe("DRAFT");
    expect(draft.sentDate).toBeNull();
    expect(draft.stripePaymentToken).toBeNull();
    expect(await db.dealerPayment.count()).toBe(0);
    expect(await db.dealerInvoicePaymentLink.count()).toBe(0);
    expect(await db.dealerInvoiceEmailResend.count()).toBe(0);
    await expect(
      finance.createInvoice(ownerId, {
        dealershipId: fixture.dealerId,
        issueDate: fixture.date,
        serviceIds: [data.services[0].id],
        number: "",
        notes: "",
      }),
    ).rejects.toThrow("Affected services:");
  });
  it("returns a confirmed sent invoice to draft while retaining its prior delivery", async () => {
    const data = await builder.invoiceBuilderData(ownerId, fixture.dealerId);
    const invoice = await finance.createInvoice(ownerId, {
      dealershipId: fixture.dealerId,
      issueDate: fixture.date,
      serviceIds: [data.services[0].id],
      number: "",
      notes: "Synthetic return-to-draft fixture",
    });
    const sent = await finance.recordGmailInvoiceSent(ownerId, {
      id: invoice.id,
      version: invoice.version,
      date: fixture.date,
      reference: `GMAIL:synthetic-${invoice.id}`,
    });
    expect(sent.state).toBe("SENT");
    const draft = await finance.returnSentInvoiceToDraft(ownerId, {
      id: sent.id,
      version: sent.version,
    });
    expect(draft.state).toBe("DRAFT");
    expect(draft.sentDate).toBe(fixture.date);
    expect(draft.deliveryReference).toBe(`GMAIL:synthetic-${invoice.id}`);
    expect(draft.approvedBy).toBe(ownerId);
    expect(draft.approvedAt).not.toBeNull();
    expect(draft.stripePaymentToken).toBeNull();
  });
  it("enforces selection limits, terms, and role restrictions on the server", async () => {
    const data = await builder.invoiceBuilderData(ownerId, fixture.dealerId);
    await expect(
      finance.createInvoice(ownerId, {
        dealershipId: fixture.dealerId,
        issueDate: fixture.date,
        serviceIds: data.services.slice(0, 101).map((s) => s.id),
        number: "",
        notes: "",
      }),
    ).rejects.toThrow();
    const missing = await builder.invoiceBuilderData(ownerId, fixture.missingTermsId);
    await expect(
      finance.createInvoice(ownerId, {
        dealershipId: fixture.missingTermsId,
        issueDate: fixture.date,
        serviceIds: [missing.services[0].id],
        number: "",
        notes: "",
      }),
    ).rejects.toThrow("Owner-authorized");
    await expect(builder.invoiceBuilderData(workerId, fixture.dealerId)).rejects.toThrow(
      "permission",
    );
    await expect(finance.invoiceOverview(workerId)).rejects.toThrow("permission");
  });
  it("filters paid, partial, overdue and voided balances before pagination", async () => {
    const reviewer = await db.user.create({
      data: { name: "Synthetic reviewer", email: "billing-reviewer@example.test", role: "ADMIN" },
    });
    const records = await db.dealerInvoice.findMany({
      where: {
        dealershipId: fixture.dealerId,
        archivedAt: null,
        notes: "Synthetic history fixture",
      },
      take: 4,
      orderBy: { number: "asc" },
    });
    for (const invoice of records)
      await db.dealerInvoice.update({
        where: { id: invoice.id },
        data: { state: "APPROVED", approvedAt: new Date(), approvedBy: reviewer.id },
      });
    await db.dealerInvoice.update({
      where: { id: records[1].id },
      data: { dueDate: fixture.date },
    });
    await db.dealerInvoice.update({
      where: { id: records[3].id },
      data: { state: "VOIDED", voidDate: fixture.date, voidReason: "Synthetic void fixture" },
    });
    for (const [index, amountCents] of [
      [0, 1500],
      [1, 500],
    ] as const)
      await db.dealerPayment.create({
        data: {
          invoiceId: records[index].id,
          date: fixture.date,
          amountCents,
          reference: `synthetic-${records[index].id}`,
          evidence: "Synthetic fixture receipt",
          createdBy: ownerId,
        },
      });
    for (const [status, index] of [
      ["PAID", 0],
      ["PARTIAL", 1],
      ["OVERDUE", 2],
    ] as const) {
      const result = await finance.invoiceOverview(ownerId, "", "active", {
        dealershipId: fixture.dealerId,
        status,
      });
      expect(result.invoices.map((invoice) => invoice.id)).toEqual([records[index].id]);
      expect(result.pagination.total).toBe(1);
    }
    const voidedActive = await finance.invoiceOverview(ownerId, "", "active", {
      dealershipId: fixture.dealerId,
      status: "VOIDED",
    });
    expect(voidedActive.invoices).toHaveLength(0);
    expect(voidedActive.pagination.total).toBe(0);
    const voided = await finance.invoiceOverview(ownerId, "", "voided", {
      dealershipId: fixture.dealerId,
    });
    expect(voided.invoices.map((invoice) => invoice.id)).toEqual([records[3].id]);
  });
});
