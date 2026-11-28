import { Prisma } from "@prisma/client";
import { z } from "zod";
import { dateString } from "@/lib/validation";
import { readAsActor } from "@/lib/read-as-actor";
import { audit, phase4, requireRule, type Tx } from "../phase4";
import { hashVin, virReportKey } from "./dealer-vir-parser";
import { invoiceServiceDescription } from "./service";

const DEALERSHIP_NAME = "Apex Motors";
const INVOICE_NUMBER = "QP-2026-0006";
const TARGETS = new Set([
  "2026-09-23:KM888214:81399850757",
  "2026-10-29:KN175413:19904535611",
  "2026-11-12:KN310812:51214691861",
]);

const entrySchema = z.object({
  date: dateString,
  certificate: z.string().regex(/^[A-Z0-9]{5,16}$/),
  testNumber: z.string().regex(/^\d{8,18}$/),
  vin: z.string().regex(/^[A-Z0-9-]{1,40}$/),
});

const manifestSchema = z
  .object({
    format: z.literal("quick-pass-apex-vin-transfer"),
    version: z.literal(1),
    dealership: z.literal(DEALERSHIP_NAME),
    invoiceNumber: z.literal(INVOICE_NUMBER),
    entries: z.array(entrySchema).length(3),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const seen = new Set<string>();
    for (const [index, entry] of manifest.entries.entries()) {
      const key = `${entry.date}:${entry.certificate}:${entry.testNumber}`;
      if (!TARGETS.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: ["entries", index],
          message: "This report is outside the approved Apex transfer.",
        });
      }
      if (seen.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: ["entries", index],
          message: "The transfer file repeats a VIR report.",
        });
      }
      seen.add(key);
    }
    if (seen.size !== TARGETS.size || [...TARGETS].some((key) => !seen.has(key))) {
      ctx.addIssue({
        code: "custom",
        path: ["entries"],
        message: "The file must contain the three approved Apex VIR reports.",
      });
    }
  });

type TransferManifest = z.infer<typeof manifestSchema>;
type TransferStatus = "READY" | "ALREADY_PRESENT";
type TransferRow = {
  date: string;
  certificate: string;
  testNumber: string;
  vin: string;
  status: TransferStatus;
  serviceId: string;
  lineIds: string[];
};

export type ApexVinTransferPreview = {
  invoiceNumber: string;
  invoiceVersion: number;
  totalCents: number;
  rows: Omit<TransferRow, "serviceId" | "lineIds">[];
};

export type ApexVinTransferResult = {
  invoiceNumber: string;
  updated: number;
  alreadyPresent: number;
};

export function parseApexVinManifest(raw: string): TransferManifest {
  requireRule(
    raw.length > 0 && raw.length <= 20_000,
    "Choose the provided Apex VIN transfer file.",
  );
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("The transfer file is not valid JSON.");
  }
  return manifestSchema.parse(value);
}

function hasVin(value: Prisma.JsonValue, entry: TransferManifest["entries"][number]) {
  if (!Array.isArray(value)) return false;
  let matched = false;
  for (const raw of value) {
    if (typeof raw === "string") {
      if (raw === entry.vin) matched = true;
      continue;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const row = raw as Prisma.JsonObject;
    const matchesReport =
      row.testNumber === entry.testNumber || row.certificate === entry.certificate;
    if (!matchesReport) continue;
    requireRule(
      row.vin === entry.vin,
      "A different VIN is already attached to this VIR. No changes were made.",
    );
    matched = true;
  }
  return matched;
}

async function resolveTransfer(tx: Tx, manifest: TransferManifest) {
  const invoice = await tx.dealerInvoice.findUnique({
    where: { number: INVOICE_NUMBER },
    include: {
      dealership: true,
      payments: { select: { id: true } },
      stripePaymentLink: { select: { id: true } },
    },
  });
  requireRule(invoice, "The Apex draft invoice was not found.");
  requireRule(
    invoice.dealership.name === DEALERSHIP_NAME,
    "The invoice belongs to another dealership.",
  );
  requireRule(
    invoice.state === "DRAFT" &&
      !invoice.sentDate &&
      !invoice.voidDate &&
      !invoice.archivedAt &&
      invoice.payments.length === 0 &&
      !invoice.stripePaymentLink,
    "The Apex invoice is no longer an untouched draft. No changes were made.",
  );
  requireRule(
    invoice.totalCents === 6000,
    "The Apex draft total changed. Review the invoice before transferring VINs.",
  );
  requireRule(
    manifest.invoiceNumber === invoice.number,
    "The transfer file targets another invoice.",
  );

  const rows: TransferRow[] = [];
  for (const entry of manifest.entries) {
    const reportKey = virReportKey(entry.certificate, entry.testNumber);
    requireRule(reportKey, "A VIR report identifier could not be verified.");
    const report = await tx.dealerVirRecord.findFirst({
      where: {
        dealershipId: invoice.dealershipId,
        reportKey,
        certificate: entry.certificate,
        testNumber: entry.testNumber,
        date: entry.date,
        billing: "BILL",
        serviceId: { not: null },
      },
      select: { id: true, vinHash: true, serviceId: true },
    });
    requireRule(report?.serviceId, "A matching saved Apex VIR service was not found.");
    requireRule(
      report.vinHash === hashVin(entry.vin),
      "The VIN does not match the saved VIR fingerprint. No changes were made.",
    );
    const service = await tx.dealerService.findFirst({
      where: {
        id: report.serviceId,
        dealershipId: invoice.dealershipId,
        invoiceId: invoice.id,
        date: entry.date,
        voidDate: null,
        reference: { startsWith: "VIR-" },
      },
      select: { id: true, vehicleVins: true },
    });
    requireRule(service, "The matching service is not attached to the Apex draft invoice.");
    const lines = await tx.dealerInvoiceLine.findMany({
      where: { invoiceId: invoice.id, serviceId: service.id },
      select: { id: true },
    });
    requireRule(lines.length === 1, "The Apex draft line could not be matched safely.");
    rows.push({
      date: entry.date,
      certificate: entry.certificate,
      testNumber: entry.testNumber,
      vin: entry.vin,
      status: hasVin(service.vehicleVins, entry) ? "ALREADY_PRESENT" : "READY",
      serviceId: service.id,
      lineIds: lines.map((line) => line.id),
    });
  }

  requireRule(
    new Set(rows.map((row) => row.serviceId)).size === rows.length,
    "Two VIR reports map to the same service. No changes were made.",
  );
  return { invoice, rows };
}

export async function previewApexVinTransfer(actorId: string, rawManifest: string) {
  const manifest = parseApexVinManifest(rawManifest);
  return readAsActor(actorId, ["OWNER"], async (tx) => {
    const { invoice, rows } = await resolveTransfer(tx, manifest);
    return {
      invoiceNumber: invoice.number,
      invoiceVersion: invoice.version,
      totalCents: invoice.totalCents,
      rows: rows.map(({ date, certificate, testNumber, vin, status }) => ({
        date,
        certificate,
        testNumber,
        vin,
        status,
      })),
    } satisfies ApexVinTransferPreview;
  });
}

export async function applyApexVinTransfer(
  actorId: string,
  rawManifest: string,
  expectedVersion: number,
): Promise<ApexVinTransferResult> {
  const manifest = parseApexVinManifest(rawManifest);
  return phase4(actorId, ["OWNER"], async (tx) => {
    const { invoice, rows } = await resolveTransfer(tx, manifest);
    requireRule(
      invoice.version === expectedVersion,
      "The draft changed after preview. Refresh the transfer and review it again.",
    );
    let updated = 0;

    for (const [index, row] of rows.entries()) {
      if (row.status === "ALREADY_PRESENT") continue;
      const entry = manifest.entries.find(
        (candidate) =>
          candidate.date === row.date &&
          candidate.certificate === row.certificate &&
          candidate.testNumber === row.testNumber,
      );
      requireRule(entry, "A VIR report could not be matched to the transfer file.");
      const service = await tx.dealerService.findUniqueOrThrow({
        where: { id: row.serviceId },
        select: { description: true, vehicleVins: true },
      });
      const nextVins = [
        ...(Array.isArray(service.vehicleVins) ? service.vehicleVins : []),
        { vin: entry.vin, testNumber: entry.testNumber, certificate: entry.certificate },
      ] as Prisma.InputJsonArray;
      await tx.dealerService.update({
        where: { id: row.serviceId },
        data: { vehicleVins: nextVins },
      });
      for (const lineId of row.lineIds) {
        const line = await tx.dealerInvoiceLine.findUniqueOrThrow({
          where: { id: lineId },
          select: { description: true },
        });
        const originalDescription = line.description.replace(
          /\n(?:Vehicle VINs|Inspection details):\n[\s\S]*$/,
          "",
        );
        await tx.dealerInvoiceLine.update({
          where: { id: lineId },
          data: { description: invoiceServiceDescription(originalDescription, nextVins) },
        });
      }
      await audit(tx, actorId, "DEALER_VIR_VIN_ADDED", entry.testNumber, {
        source: "APEX_VIN_TRANSFER",
        invoiceNumber: invoice.number,
        serviceId: row.serviceId,
        entryIndex: index,
        amountsUnchanged: true,
        emailSent: false,
      });
      updated++;
    }

    if (updated) {
      await tx.dealerInvoice.update({
        where: { id: invoice.id },
        data: { version: { increment: 1 } },
      });
    }
    return {
      invoiceNumber: invoice.number,
      updated,
      alreadyPresent: rows.length - updated,
    };
  });
}
