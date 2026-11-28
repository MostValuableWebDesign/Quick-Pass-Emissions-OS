import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { hashVin, virReportKey, virTestKey } from "../src/modules/finance/dealer-vir-parser";

const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith("_test"))
    throw Error("Use an isolated test database.");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

(enabled ? describe : describe.skip)("Apex saved VIN transfer", () => {
  let db: PrismaClient;
  let transfer: typeof import("../src/modules/finance/apex-vin-transfer");
  let ownerId: string;
  let adminId: string;
  let dealershipId: string;
  let invoiceId: string;
  const now = new Date();
  const targets = [
    {
      date: "2026-09-23",
      certificate: "KM888214",
      testNumber: "81399850757",
      vin: "1M8GDM9AXKP042788",
    },
    {
      date: "2026-10-29",
      certificate: "KN175413",
      testNumber: "19904535611",
      vin: "1M8GDM9AXKP042789",
    },
    {
      date: "2026-11-12",
      certificate: "KN310812",
      testNumber: "51214691861",
      vin: "1M8GDM9AXKP042790",
    },
  ];
  const manifest = JSON.stringify({
    format: "quick-pass-apex-vin-transfer",
    version: 1,
    dealership: "Apex Motors",
    invoiceNumber: "QP-2026-0006",
    entries: targets,
  });

  beforeAll(async () => {
    db = (await import("../src/lib/db")).db;
    transfer = await import("../src/modules/finance/apex-vin-transfer");
  });

  beforeEach(async () => {
    await db.$executeRawUnsafe('TRUNCATE "Dealership", "StationImport", "User" CASCADE');
    ownerId = (
      await db.user.create({
        data: {
          name: "VIN transfer owner",
          email: `${randomUUID()}@example.test`,
          role: "OWNER",
        },
      })
    ).id;
    adminId = (
      await db.user.create({
        data: {
          name: "VIN transfer manager",
          email: `${randomUUID()}@example.test`,
          role: "ADMIN",
        },
      })
    ).id;
    dealershipId = (
      await db.dealership.create({
        data: {
          code: "APEX-TRANSFER-FIXTURE",
          name: "Apex Motors",
          billingAddress: "Fixture only",
        },
      })
    ).id;
    const invoice = await db.dealerInvoice.create({
      data: {
        number: "QP-2026-0006",
        dealershipId,
        issueDate: "2026-11-30",
        dueDate: "2026-12-15",
        state: "DRAFT",
        subtotalCents: 6000,
        taxBps: 0,
        taxCents: 0,
        totalCents: 6000,
        snapshot: {},
        notes: "",
        createdBy: ownerId,
      },
    });
    invoiceId = invoice.id;
    const upload = await db.dealerVirUpload.create({
      data: {
        dealershipId,
        createdBy: ownerId,
        rows: [],
        status: "COMPLETED",
        fileCount: 3,
        expectedPages: 3,
        processedPages: 3,
        expiresAt: new Date(now.getTime() + 60_000),
      },
    });
    for (const entry of targets) {
      const service = await db.dealerService.create({
        data: {
          dealershipId,
          date: entry.date,
          description: "Emissions inspections",
          quantity: 1,
          unitCents: 1500,
          vehicleVins: [],
          reference: `VIR-${randomUUID()}-${entry.date}`,
          evidence: "Fixture VIR",
          createdBy: ownerId,
          invoiceId,
        },
      });
      await db.dealerInvoiceLine.create({
        data: {
          invoiceId,
          serviceId: service.id,
          date: entry.date,
          description: "Emissions inspections",
          quantity: 1,
          unitCents: 1500,
          amountCents: 1500,
        },
      });
      await db.dealerVirRecord.create({
        data: {
          uploadId: upload.id,
          dealershipId,
          reportKey: virReportKey(entry.certificate, entry.testNumber)!,
          sourceKey: `source-${randomUUID()}`,
          testKey: virTestKey(entry.testNumber),
          certificate: entry.certificate,
          testNumber: entry.testNumber,
          date: entry.date,
          vinHash: hashVin(entry.vin),
          outcome: "PASS",
          testType: "INITIAL",
          billing: "BILL",
          serviceId: service.id,
          createdBy: ownerId,
        },
      });
    }
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it("adds only verified VINs to the untouched draft and preserves invoice amounts", async () => {
    const preview = await transfer.previewApexVinTransfer(ownerId, manifest);
    expect(preview.rows.map((row) => row.status)).toEqual(["READY", "READY", "READY"]);

    const result = await transfer.applyApexVinTransfer(ownerId, manifest, preview.invoiceVersion);
    expect(result).toMatchObject({
      invoiceNumber: "QP-2026-0006",
      updated: 3,
      alreadyPresent: 0,
    });

    const invoice = await db.dealerInvoice.findUniqueOrThrow({
      where: { id: invoiceId },
      include: { lines: true },
    });
    expect(invoice).toMatchObject({ state: "DRAFT", totalCents: 6000, version: 1 });
    expect(invoice.lines.every((line) => line.description.includes("VIN:"))).toBe(true);
    const services = await db.dealerService.findMany({ where: { invoiceId } });
    expect(services.map((service) => service.vehicleVins)).toEqual(
      targets.map((entry) => [
        {
          vin: entry.vin,
          testNumber: entry.testNumber,
          certificate: entry.certificate,
        },
      ]),
    );
    const auditRows = await db.auditLog.findMany({ where: { action: "DEALER_VIR_VIN_ADDED" } });
    expect(auditRows).toHaveLength(3);
    expect(JSON.stringify(auditRows)).not.toContain(targets[0].vin);
    expect(await db.dealerPayment.count({ where: { invoiceId } })).toBe(0);

    const repeatPreview = await transfer.previewApexVinTransfer(ownerId, manifest);
    expect(repeatPreview.rows.map((row) => row.status)).toEqual([
      "ALREADY_PRESENT",
      "ALREADY_PRESENT",
      "ALREADY_PRESENT",
    ]);
    const repeat = await transfer.applyApexVinTransfer(
      ownerId,
      manifest,
      repeatPreview.invoiceVersion,
    );
    expect(repeat).toMatchObject({ updated: 0, alreadyPresent: 3 });
    expect((await db.dealerInvoice.findUniqueOrThrow({ where: { id: invoiceId } })).version).toBe(
      1,
    );
  });

  it("rejects non-owner access and a VIN that does not match the saved report", async () => {
    await expect(transfer.previewApexVinTransfer(adminId, manifest)).rejects.toThrow(
      "You do not have permission",
    );
    const changed = JSON.stringify({
      ...JSON.parse(manifest),
      entries: targets.map((entry, index) =>
        index === 0 ? { ...entry, vin: "1M8GDM9AXKP042799" } : entry,
      ),
    });
    await expect(transfer.previewApexVinTransfer(ownerId, changed)).rejects.toThrow(
      "VIN does not match",
    );
    expect(await db.dealerInvoiceLine.count({ where: { invoiceId } })).toBe(3);
    expect(
      (await db.dealerService.findMany({ where: { invoiceId } })).every(
        (service) => Array.isArray(service.vehicleVins) && service.vehicleVins.length === 0,
      ),
    ).toBe(true);
  });

  it("rejects an invoice changed after preview", async () => {
    const preview = await transfer.previewApexVinTransfer(ownerId, manifest);
    await db.dealerInvoice.update({
      where: { id: invoiceId },
      data: { version: { increment: 1 } },
    });
    await expect(
      transfer.applyApexVinTransfer(ownerId, manifest, preview.invoiceVersion),
    ).rejects.toThrow("draft changed after preview");
    expect(
      (await db.dealerService.findMany({ where: { invoiceId } })).every(
        (service) => Array.isArray(service.vehicleVins) && service.vehicleVins.length === 0,
      ),
    ).toBe(true);
  });
});
