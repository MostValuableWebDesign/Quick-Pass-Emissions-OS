import { Prisma } from "@prisma/client";
import { readAsActor } from "@/lib/read-as-actor";
import { businessDate, addDays } from "@/lib/time";
import { dateString } from "@/lib/validation";
import { phase4, financeRoles, audit, requireRule, type Tx } from "../phase4";
import { activeStationHash } from "../station/service";
import {
  createMonthlyInvoicesInTransaction,
  invoiceServiceDescription,
} from "./service";
import {
  businessInvoicePrefix,
  isInvoiceNumberForYear,
} from "./invoice-number";
import {
  cleanVirIdentifier,
  hashVin,
  virReportKey,
  virReviewSchema,
  virTestKey,
  type StoredVirRow,
} from "./dealer-vir-parser";
import type { DealerVirPreview, DealerVirResult } from "./dealer-vir-types";

const json = (value: unknown) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const termsReady = (dealer: {
  termsAuthorizedAt: Date | null;
  termsDays: number | null;
  taxBps: number | null;
}) =>
  !!dealer.termsAuthorizedAt &&
  dealer.termsDays !== null &&
  dealer.taxBps !== null;

function timeLabel(minute: number | null) {
  if (minute === null || minute < 0 || minute >= 24 * 60) return null;
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

function sourceMinute(value: string) {
  const match = value.match(/(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour < 24 && minute < 60 ? hour * 60 + minute : null;
}

function inspectionIdentifier(certificate: string, testNumber: string) {
  const cert = cleanVirIdentifier(certificate);
  if (cert && cert !== "RETEST") return `Certificate ${cert}`;
  const test = cleanVirIdentifier(testNumber);
  return test ? `Test ID ${test}` : null;
}

export async function pendingDealerVirReview(
  actorId: string,
  dealershipId: string,
) {
  return readAsActor(actorId, financeRoles, (tx) =>
    tx.dealerVirUpload.findFirst({
      where: {
        dealershipId,
        createdBy: actorId,
        status: "REVIEW",
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    }),
  );
}

export async function dealerVirOptions(actorId: string) {
  return phase4(actorId, financeRoles, (tx) =>
    tx.dealership.findMany({
      where: { active: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  );
}

export async function beginDealerVirUpload(
  actorId: string,
  dealershipId: string,
  fileCount: number,
  expectedPages: number,
) {
  return phase4(actorId, financeRoles, async (tx) => {
    requireRule(
      Number.isInteger(fileCount) &&
        fileCount >= 1 &&
        fileCount <= 100 &&
        Number.isInteger(expectedPages) &&
        expectedPages >= 1 &&
        expectedPages <= 1000,
      "Choose 1–100 PDFs containing no more than 1,000 VIR pages.",
    );
    requireRule(
      await tx.dealership.count({ where: { id: dealershipId, active: true } }),
      "Choose an active dealership.",
    );
    requireRule(
      !(await tx.dealerVirUpload.count({
        where: {
          createdBy: actorId,
          status: "PROCESSING",
          expiresAt: { gte: new Date() },
        },
      })),
      "Another report upload is being processed. Please finish it or wait for it to expire before starting a new upload.",
    );
    // Expired, uncommitted previews contain no billing records and can be discarded.
    const expired = await tx.dealerVirUpload.findMany({
      where: {
        createdBy: actorId,
        status: { in: ["REVIEW", "FAILED", "PROCESSING"] },
        expiresAt: { lt: new Date() },
      },
      select: { id: true },
    });
    const expiredIds = expired.map((item) => item.id);
    if (expiredIds.length) {
      await tx.dealerVirChunk.deleteMany({
        where: { uploadId: { in: expiredIds } },
      });
      await tx.dealerVirUpload.deleteMany({
        where: { id: { in: expiredIds } },
      });
    }
    const upload = await tx.dealerVirUpload.create({
      data: {
        dealershipId,
        createdBy: actorId,
        rows: [],
        fileCount,
        expectedPages,
        expiresAt: new Date(Date.now() + 2 * 60 * 60_000),
      },
    });
    return upload.id;
  });
}

export async function recordDealerVirChunk(
  actorId: string,
  uploadId: string,
  chunkKey: string,
  rows: StoredVirRow[],
) {
  return phase4(actorId, financeRoles, async (tx) => {
    const upload = await tx.dealerVirUpload.findFirst({
      where: { id: uploadId, createdBy: actorId },
      select: {
        id: true,
        status: true,
        rows: true,
        processedPages: true,
        expectedPages: true,
        expiresAt: true,
      },
    });
    requireRule(
      upload && upload.status === "PROCESSING" && upload.expiresAt > new Date(),
      "This upload expired or stopped. Start a new upload.",
    );
    const priorChunk = await tx.dealerVirChunk.findUnique({
      where: { uploadId_chunkKey: { uploadId, chunkKey } },
    });
    if (priorChunk) {
      return {
        processedPages: upload.processedPages,
        expectedPages: upload.expectedPages,
        processedBatches: await tx.dealerVirChunk.count({
          where: { uploadId },
        }),
      };
    }
    requireRule(
      /^[0-9a-f-]{36}$/i.test(chunkKey) &&
        rows.length > 0 &&
        rows.length <= 40 &&
        upload.processedPages + rows.length <= upload.expectedPages,
      "Upload chunks must contain at most 40 VIR pages and match the expected total.",
    );
    const previous = upload.rows as unknown as StoredVirRow[];
    const annotated = await annotateRows(tx, [...previous, ...rows]);
    const sequence =
      (await tx.dealerVirChunk.count({ where: { uploadId } })) + 1;
    await tx.dealerVirChunk.create({
      data: { uploadId, chunkKey, sequence, pageCount: rows.length },
    });
    await tx.dealerVirUpload.update({
      where: { id: uploadId },
      data: {
        rows: json(annotated),
        processedPages: upload.processedPages + rows.length,
      },
    });
    return {
      processedPages: upload.processedPages + rows.length,
      expectedPages: upload.expectedPages,
      processedBatches: sequence,
    };
  });
}

async function annotateRows(tx: Tx, rows: StoredVirRow[]) {
  const existing = await tx.dealerVirRecord.findMany({
    where: {
      OR: [
        {
          reportKey: {
            in: rows.flatMap((row) => (row.reportKey ? [row.reportKey] : [])),
          },
        },
        { sourceKey: { in: rows.map((row) => row.sourceKey) } },
        {
          testKey: {
            in: rows.flatMap((row) =>
              virTestKey(row.testNumber) ? [virTestKey(row.testNumber)!] : [],
            ),
          },
        },
      ],
    },
    select: { reportKey: true, sourceKey: true, testKey: true },
  });
  const seen = new Set(
    existing.flatMap((row) => [
      row.reportKey,
      row.sourceKey,
      ...(row.testKey ? [row.testKey] : []),
    ]),
  );
  const vins = [
    ...new Set(rows.flatMap((row) => (row.vinHash ? [row.vinHash] : []))),
  ];
  const dates = rows
    .map((row) => row.date)
    .filter((date) => dateString.safeParse(date).success)
    .sort();
  const previousImported =
    vins.length && dates.length
      ? await tx.dealerVirRecord.findMany({
          where: {
            vinHash: { in: vins },
            date: { gte: addDays(dates[0], -30), lte: dates.at(-1)! },
          },
          select: {
            vinHash: true,
            date: true,
            minute: true,
            reportKey: true,
            certificate: true,
            testNumber: true,
          },
        })
      : [];
  // Existing Performance evidence provides the same station-wide 30-day lookback.
  // Station-level evidence for the active station (no portal connection required).
  const station = { hash: await activeStationHash() };
  const evidence =
    vins.length && dates.length
      ? await tx.stationInspectionEvidence.findMany({
          where: {
            stationHash: station.hash,
            vinHash: { in: vins },
            businessDate: { gte: addDays(dates[0], -30), lte: dates.at(-1)! },
            record: { state: { not: "SUPERSEDED" } },
          },
          select: {
            vinHash: true,
            businessDate: true,
            revision: {
              select: { certificate: true, sourceDate: true },
            },
          },
        })
      : [];
  const assigned = rows.length
    ? await tx.stationRecord.findMany({
        where: {
          stationHash: station.hash,
          dealerServiceId: { not: null },
          revisions: {
            some: {
              certificate: {
                in: rows.map((row) => row.certificate).filter(Boolean),
              },
            },
          },
        },
        select: { revisions: { select: { certificate: true } } },
      })
    : [];
  const assignedCerts = new Set(
    assigned.flatMap((r) =>
      r.revisions.map((v) => cleanVirIdentifier(v.certificate)),
    ),
  );
  return rows.map((row) => {
    const testKey = virTestKey(row.testNumber);
    const duplicate =
      seen.has(row.sourceKey) ||
      (!!testKey && seen.has(testKey)) ||
      (!!row.reportKey &&
        (seen.has(row.reportKey) || assignedCerts.has(row.certificate)));
    if (row.reportKey) seen.add(row.reportKey);
    seen.add(row.sourceKey);
    if (testKey) seen.add(testKey);
    const freeRetest =
      row.explicitFreeRetest ||
      row.feeCents === 0 ||
      row.certificate === "RETEST";
    const possibleRetestMatches: {
      date: string;
      time: string | null;
      identifier: string | null;
      source: string;
    }[] = [];
    if (row.date && dateString.safeParse(row.date).success && row.vinHash) {
      const cutoff = addDays(row.date, -30);
      for (const p of previousImported) {
        if (
          p.vinHash === row.vinHash &&
          p.date >= cutoff &&
          p.reportKey !== row.reportKey &&
          (p.date < row.date ||
            (p.date === row.date &&
              p.minute !== null &&
              row.minute !== null &&
              p.minute < row.minute))
        ) {
          possibleRetestMatches.push({
            date: p.date,
            time: timeLabel(p.minute),
            identifier: inspectionIdentifier(p.certificate, p.testNumber),
            source: "saved dealership VIR",
          });
        }
      }
      for (const p of rows) {
        if (
          p.id !== row.id &&
          p.vinHash === row.vinHash &&
          p.date >= cutoff &&
          (p.date < row.date ||
            (p.date === row.date &&
              p.minute !== null &&
              row.minute !== null &&
              p.minute < row.minute))
        ) {
          possibleRetestMatches.push({
            date: p.date,
            time: timeLabel(p.minute),
            identifier: inspectionIdentifier(p.certificate, p.testNumber),
            source: "another page in this upload",
          });
        }
      }
      for (const p of evidence) {
        if (p.vinHash !== row.vinHash || p.businessDate < cutoff) continue;
        if (cleanVirIdentifier(p.revision.certificate) === row.certificate)
          continue;
        const minute = sourceMinute(p.revision.sourceDate);
        if (p.businessDate < row.date) {
          possibleRetestMatches.push({
            date: p.businessDate,
            time: timeLabel(minute),
            identifier: inspectionIdentifier(p.revision.certificate, ""),
            source: "Quick Pass station inspection history",
          });
          continue;
        }
        if (
          p.businessDate === row.date &&
          minute !== null &&
          row.minute !== null &&
          minute < row.minute
        ) {
          possibleRetestMatches.push({
            date: p.businessDate,
            time: timeLabel(minute),
            identifier: inspectionIdentifier(p.revision.certificate, ""),
            source: "Quick Pass station inspection history",
          });
        }
      }
    }
    possibleRetestMatches.sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        (b.time ?? "").localeCompare(a.time ?? ""),
    );
    const possibleRetestMatch = possibleRetestMatches[0] ?? null;
    const possibleRetest = possibleRetestMatches.length > 0;
    return {
      ...row,
      duplicate,
      freeRetest,
      possibleRetest,
      possibleRetestDate: possibleRetestMatch?.date ?? null,
      possibleRetestTime: possibleRetestMatch?.time ?? null,
      possibleRetestIdentifier: possibleRetestMatch?.identifier ?? null,
      possibleRetestSource: possibleRetestMatch?.source ?? null,
      warnings: [
        ...row.warnings.filter(
          (warning) =>
            !warning.startsWith("Already recorded") &&
            !warning.startsWith("Free retest") &&
            !warning.startsWith("The VIR shows a zero-fee or RETEST marker.") &&
            !warning.startsWith("Same VIN appears on a prior inspection"),
        ),
        ...(duplicate
          ? [
              "Saved report found. Update its VIN or reuse its unbilled saved service below; no duplicate inspection will be imported.",
            ]
          : []),
        ...(freeRetest
          ? [
              "The VIR shows a zero-fee or RETEST marker. This row is not billable.",
            ]
          : []),
        ...(possibleRetestMatch
          ? [
              `Prior VIN match: ${possibleRetestMatch.date}${possibleRetestMatch.time ? ` at ${possibleRetestMatch.time}` : ""}${possibleRetestMatch.identifier ? ` · ${possibleRetestMatch.identifier}` : ""} (${possibleRetestMatch.source}). Review the report and choose Bill or Free; the VIN match alone does not mark it Free.`,
            ]
          : []),
      ],
    };
  });
}

export async function finishDealerVirUpload(
  actorId: string,
  uploadId: string,
): Promise<DealerVirPreview> {
  return phase4(actorId, financeRoles, async (tx) => {
    const upload = await tx.dealerVirUpload.findFirst({
      where: {
        id: uploadId,
        createdBy: actorId,
        status: { in: ["PROCESSING", "REVIEW"] },
        expiresAt: { gt: new Date() },
      },
      include: {
        dealership: true,
        chunks: { orderBy: { sequence: "asc" } },
      },
    });
    requireRule(
      upload && upload.dealership.active,
      "This upload is no longer available.",
    );
    requireRule(
      upload.processedPages === upload.expectedPages &&
        (upload.rows as unknown[]).length === upload.expectedPages,
      `Only ${upload.processedPages} of ${upload.expectedPages} VIR pages were processed. Continue the remaining batches.`,
    );
    const annotated = await annotateRows(
      tx,
      upload.rows as unknown as StoredVirRow[],
    );
    const savedReports = await tx.dealerVirRecord.findMany({
      where: {
        dealershipId: upload.dealershipId,
        billing: "BILL",
        serviceId: { not: null },
        OR: [
          {
            reportKey: {
              in: annotated.flatMap((row) =>
                row.reportKey ? [row.reportKey] : [],
              ),
            },
          },
          { sourceKey: { in: annotated.map((row) => row.sourceKey) } },
          {
            testKey: {
              in: annotated.flatMap((row) =>
                virTestKey(row.testNumber) ? [virTestKey(row.testNumber)!] : [],
              ),
            },
          },
        ],
      },
      select: {
        reportKey: true,
        sourceKey: true,
        testKey: true,
        serviceId: true,
        date: true,
      },
    });
    const savedServices = await tx.dealerService.findMany({
      where: {
        id: {
          in: savedReports.flatMap((row) =>
            row.serviceId ? [row.serviceId] : [],
          ),
        },
        dealershipId: upload.dealershipId,
      },
      include: { invoice: { select: { id: true, number: true } } },
    });
    const previouslySavedServices = await tx.dealerService.findMany({
      where: {
        dealershipId: upload.dealershipId,
        reference: { startsWith: "VIR-" },
        invoiceId: null,
        voidDate: null,
      },
      select: {
        id: true,
        date: true,
        description: true,
        quantity: true,
        unitCents: true,
      },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    });
    await tx.dealerVirUpload.update({
      where: { id: upload.id },
      data: {
        rows: json(annotated),
        status: "REVIEW",
        billingVersion: upload.dealership.version,
      },
    });
    return {
      uploadId,
      dealershipId: upload.dealershipId,
      fileCount: upload.fileCount,
      uploadedPages: upload.expectedPages,
      processedPages: upload.processedPages,
      processedBatches: upload.chunks.length,
      expiresAt: upload.expiresAt.toISOString(),
      rows: annotated.map(
        ({
          vinHash: _vinHash,
          reportKey: _reportKey,
          minute: _minute,
          sourceKey: _sourceKey,
          ...row
        }) => {
          const testKey = virTestKey(row.testNumber);
          const match = savedReports.find(
            (report) =>
              report.reportKey === _reportKey ||
              report.sourceKey === _sourceKey ||
              (!!testKey && report.testKey === testKey),
          );
          const service = savedServices.find(
            (service) => service.id === match?.serviceId,
          );
          return {
            ...row,
            vin: row.vin ?? "",
            date: match?.date ?? row.date,
            warnings: match
              ? row.warnings.filter(
                  (warning) =>
                    warning !==
                    "Enter the inspection date from the original report.",
                )
              : row.warnings,
            savedService: service
              ? {
                  id: service.id,
                  quantity: service.quantity,
                  unitCents: service.unitCents,
                  availableForInvoice: !service.invoiceId && !service.voidDate,
                  invoiceId: service.invoice?.id ?? null,
                  invoiceNumber: service.invoice?.number ?? null,
                }
              : undefined,
          };
        },
      ),
      previouslySavedServices,
      rateCents: upload.dealership.defaultRateCents,
      taxBps: upload.dealership.taxBps,
      termsReady: termsReady(upload.dealership),
      issueDate: businessDate(),
    };
  });
}

export async function failDealerVirUpload(actorId: string, uploadId: string) {
  return phase4(actorId, financeRoles, (tx) =>
    tx.dealerVirUpload.updateMany({
      where: { id: uploadId, createdBy: actorId, status: "PROCESSING" },
      data: { status: "FAILED", rows: [] },
    }),
  );
}

export async function commitDealerVirUpload(
  actorId: string,
  input: unknown,
): Promise<DealerVirResult> {
  const data = virReviewSchema.parse(input);
  if (data.createDraft && data.invoiceNumber) {
    const prefix = await businessInvoicePrefix();
    requireRule(
      isInvoiceNumberForYear(
        data.invoiceNumber,
        data.issueDate.slice(0, 4),
        prefix,
      ),
      `Invoice number must use ${prefix}-${data.issueDate.slice(0, 4)}-0001 format for its issue year.`,
    );
  }
  return phase4(actorId, financeRoles, async (tx) => {
    const upload = await tx.dealerVirUpload.findFirst({
      where: {
        id: data.uploadId,
        dealershipId: data.dealershipId,
        createdBy: actorId,
      },
      include: { dealership: true },
    });
    requireRule(upload, "Upload not found.");
    if (upload.status === "COMPLETED") return upload.result as DealerVirResult;
    requireRule(
      upload.status === "REVIEW" && upload.expiresAt > new Date(),
      "This upload expired. Upload the PDFs again.",
    );
    requireRule(upload.dealership.active, "This dealership is archived.");
    requireRule(
      data.createDraft || data.selectedServiceIds.length === 0,
      "Select saved services only when creating an invoice draft.",
    );
    requireRule(
      new Set(data.selectedServiceIds).size === data.selectedServiceIds.length,
      "Select each saved service only once.",
    );
    const previouslySavedServices = data.selectedServiceIds.length
      ? await tx.dealerService.findMany({
          where: {
            id: { in: data.selectedServiceIds },
            dealershipId: data.dealershipId,
            reference: { startsWith: "VIR-" },
            invoiceId: null,
            voidDate: null,
          },
          select: { id: true, date: true },
        })
      : [];
    requireRule(
      previouslySavedServices.length === data.selectedServiceIds.length,
      "A saved service changed or is already billed. Refresh and review the available services.",
    );
    requireRule(
      previouslySavedServices.every(
        (service) => service.date <= data.issueDate,
      ),
      "Invoice date must be on or after every selected saved service.",
    );
    const originals = upload.rows as unknown as StoredVirRow[];
    requireRule(
      data.rows.length === originals.length &&
        new Set(data.rows.map((row) => row.id)).size === originals.length &&
        data.rows.every((row) =>
          originals.some((original) => original.id === row.id),
        ),
      "The report list changed. Upload the PDFs again.",
    );
    const merged = originals.map((original) => {
      const review = data.rows.find((row) => row.id === original.id)!;
      const vin = review.vin.trim().toUpperCase();
      if (review.saveExistingVin || review.reuseSavedService) {
        requireRule(
          original.duplicate,
          `${original.source} is not an existing inspection that can be updated.`,
        );
        requireRule(
          /^[A-Z0-9-]{1,40}$/.test(vin),
          `Enter the VIN shown on ${original.source}.`,
        );
      }
      if (review.billing === "EXCLUDE")
        return {
          ...original,
          ...review,
          vin,
          vinHash: vin ? hashVin(vin) : null,
        };
      requireRule(
        review.confirmed,
        `Confirm the reviewed fields for ${original.source}.`,
      );
      const date = dateString.parse(review.date);
      requireRule(
        date <= businessDate(),
        "Inspection dates cannot be in the future.",
      );
      if (data.createDraft)
        requireRule(
          date <= data.issueDate,
          "Invoice date must be on or after every included inspection.",
        );
      const certificate = cleanVirIdentifier(review.certificate);
      const testNumber = cleanVirIdentifier(review.testNumber);
      requireRule(
        virReportKey(certificate, testNumber),
        `Enter a unique certificate number or Test ID for ${original.source}.`,
      );
      requireRule(
        review.outcome !== "UNKNOWN",
        `Choose the inspection result for ${original.source}.`,
      );
      requireRule(
        review.testType !== "UNKNOWN",
        `Choose the test type for ${original.source}.`,
      );
      if (review.billing === "BILL")
        requireRule(
          /^[A-Z0-9-]{1,40}$/.test(vin),
          `Enter the VIN shown on ${original.source} before billing it.`,
        );
      return {
        ...original,
        ...review,
        vin,
        vinHash: vin ? hashVin(vin) : null,
        date,
        certificate,
        testNumber,
        reportKey: virReportKey(certificate, testNumber),
      };
    });
    const annotated = await annotateRows(
      tx,
      merged.filter((row) => row.billing !== "EXCLUDE"),
    );
    const states = new Map(annotated.map((row) => [row.id, row]));
    const accepted = merged.filter(
      (row) => row.billing !== "EXCLUDE" && !states.get(row.id)?.duplicate,
    );
    const vinUpdates = merged.filter(
      (row) => row.saveExistingVin || row.reuseSavedService,
    );
    requireRule(
      accepted.length > 0 ||
        vinUpdates.length > 0 ||
        data.selectedServiceIds.length > 0,
      "No new inspections selected. Duplicates cannot be imported again.",
    );
    for (const row of accepted) {
      if (row.billing === "BILL") {
        requireRule(
          !states.get(row.id)?.freeRetest,
          `${row.source} is a free retest. Mark it Free or Exclude.`,
        );
        requireRule(
          row.outcome === "PASS" || row.outcome === "FAIL",
          "Only completed Pass/Fail inspections can be billed.",
        );
      }
    }
    const billable = accepted.filter((row) => row.billing === "BILL");
    const rate = upload.dealership.defaultRateCents;
    if (billable.length)
      requireRule(
        upload.billingVersion === upload.dealership.version,
        "The dealership billing settings changed during review. Upload the reports again to review the current rate.",
      );
    if (billable.length)
      requireRule(
        rate !== null && rate > 0,
        "Set the dealership service rate before importing billable inspections.",
      );
    if (data.createDraft) {
      requireRule(
        billable.length > 0 ||
          merged.some((row) => row.reuseSavedService) ||
          data.selectedServiceIds.length > 0,
        "Select a new billable inspection or an unbilled saved service.",
      );
      requireRule(
        termsReady(upload.dealership),
        "Authorize the dealership billing terms and tax before creating a draft.",
      );
    }
    const groups = new Map<string, typeof billable>();
    for (const row of billable)
      groups.set(row.date, [...(groups.get(row.date) ?? []), row]);
    const serviceIds: string[] = [...data.selectedServiceIds];
    const serviceByDate = new Map<string, string>();
    for (const [date, group] of groups) {
      const service = await tx.dealerService.create({
        data: {
          dealershipId: data.dealershipId,
          date,
          description: "Emissions inspections",
          quantity: group.length,
          unitCents: rate!,
          vehicleVins: group.map((row) => ({
            vin: row.vin,
            testNumber: row.testNumber,
            certificate: row.certificate,
          })),
          reference: `VIR-${upload.id}-${date}`,
          evidence: `${group.length} reviewed VIR report(s). Upload ${upload.id}.`,
          createdBy: actorId,
        },
      });
      serviceIds.push(service.id);
      serviceByDate.set(date, service.id);
      await audit(tx, actorId, "DEALER_SERVICE", service.id, {
        source: "VIR_UPLOAD",
        uploadId: upload.id,
        quantity: group.length,
      });
    }
    for (const row of accepted) {
      await tx.dealerVirRecord.create({
        data: {
          uploadId: upload.id,
          dealershipId: data.dealershipId,
          reportKey: row.reportKey!,
          sourceKey: row.sourceKey,
          testKey: virTestKey(row.testNumber),
          certificate: row.certificate,
          testNumber: row.testNumber,
          date: row.date,
          minute: row.minute,
          vinHash: row.vinHash,
          outcome: row.outcome,
          testType: row.testType,
          billing: row.billing,
          serviceId:
            row.billing === "BILL" ? serviceByDate.get(row.date) : null,
          createdBy: actorId,
        },
      });
    }
    let vinUpdated = 0;
    let updatedInvoice: { id: string; number: string } | null = null;
    const enrichedInvoices = new Set<string>();
    for (const row of vinUpdates) {
      const testKey = virTestKey(row.testNumber);
      const existing = await tx.dealerVirRecord.findFirst({
        where: {
          dealershipId: data.dealershipId,
          serviceId: { not: null },
          OR: [
            ...(row.reportKey ? [{ reportKey: row.reportKey }] : []),
            { sourceKey: row.sourceKey },
            ...(testKey ? [{ testKey }] : []),
          ],
        },
        select: {
          id: true,
          serviceId: true,
          date: true,
          billing: true,
          vinHash: true,
        },
      });
      requireRule(
        existing?.serviceId &&
          existing.billing === "BILL" &&
          (!row.date || existing.date === row.date),
        `${row.source} is already recorded, but its billable service could not be matched. No new charge was created.`,
      );
      requireRule(
        !existing.vinHash || existing.vinHash === row.vinHash,
        `The VIN on ${row.source} differs from its saved record. Verify the source report before updating it.`,
      );
      const service = await tx.dealerService.findFirst({
        where: { id: existing.serviceId, dealershipId: data.dealershipId },
        select: {
          description: true,
          vehicleVins: true,
          invoiceId: true,
          voidDate: true,
          date: true,
        },
      });
      requireRule(service, "The saved inspection service could not be found.");
      requireRule(
        !service.voidDate,
        "This saved service was voided and cannot be updated or billed.",
      );
      if (row.reuseSavedService) {
        requireRule(
          !service.invoiceId,
          "This saved service is already attached to an invoice. Update or resend that invoice instead.",
        );
        if (data.createDraft) {
          requireRule(
            service.date <= data.issueDate,
            "Invoice date must be on or after the saved inspection date.",
          );
          if (!serviceIds.includes(existing.serviceId))
            serviceIds.push(existing.serviceId);
        }
      }
      const existingVins = Array.isArray(service.vehicleVins)
        ? service.vehicleVins.filter((value) => {
            if (typeof value === "string")
              return /^[A-Z0-9-]{1,40}$/.test(value);
            if (!value || typeof value !== "object" || Array.isArray(value))
              return false;
            const detail = value as Record<string, unknown>;
            return (
              typeof detail.vin === "string" &&
              /^[A-Z0-9-]{1,40}$/.test(detail.vin)
            );
          })
        : [];
      const testDetail = {
        vin: row.vin,
        testNumber: row.testNumber,
        certificate: row.certificate,
      };
      const detailIndex = existingVins.findIndex((value) => {
        if (typeof value === "string") return value === row.vin;
        const detail = value as Record<string, unknown>;
        return (
          detail.vin === row.vin &&
          (detail.testNumber === row.testNumber ||
            detail.certificate === row.certificate)
        );
      });
      const nextVins =
        detailIndex >= 0
          ? existingVins.map((value, index) =>
              index === detailIndex ? testDetail : value,
            )
          : [...existingVins, testDetail];
      await tx.dealerService.update({
        where: { id: existing.serviceId },
        data: { vehicleVins: nextVins },
      });
      const invoiceLines = await tx.dealerInvoiceLine.findMany({
        where: { serviceId: existing.serviceId },
        include: {
          invoice: {
            select: {
              id: true,
              number: true,
              state: true,
              archivedAt: true,
              voidDate: true,
            },
          },
        },
      });
      for (const line of invoiceLines) {
        if (
          line.invoice.state === "VOIDED" ||
          line.invoice.voidDate ||
          line.invoice.archivedAt
        )
          continue;
        // Explicitly reviewed, hash-matched vehicle identity only. Never change charges or delivery.
        const originalDescription = line.description.replace(
          /\n(?:Vehicle VINs|Inspection details):\n[\s\S]*$/,
          "",
        );
        const description = invoiceServiceDescription(
          originalDescription,
          nextVins,
        );
        if (line.description !== description) {
          await tx.dealerInvoiceLine.update({
            where: { id: line.id },
            data: { description },
          });
          enrichedInvoices.add(line.invoice.id);
        }
        updatedInvoice ??= { id: line.invoice.id, number: line.invoice.number };
      }
      if (!existing.vinHash)
        await tx.dealerVirRecord.update({
          where: { id: existing.id },
          data: { vinHash: row.vinHash },
        });
      await audit(tx, actorId, "DEALER_VIR_VIN_ADDED", existing.id, {
        serviceId: existing.serviceId,
        uploadId: upload.id,
      });
      vinUpdated++;
    }
    for (const invoiceId of enrichedInvoices) {
      await tx.dealerInvoice.update({
        where: { id: invoiceId },
        data: { version: { increment: 1 } },
      });
      await audit(tx, actorId, "DEALER_INVOICE_VINS_ADDED", invoiceId, {
        uploadId: upload.id,
        amountsUnchanged: true,
        emailSent: false,
      });
    }
    const invoices = data.createDraft
      ? await createMonthlyInvoicesInTransaction(tx, actorId, {
          dealershipId: data.dealershipId,
          // The shared invoice service allocates the owner's QP-YYYY-NNNN sequence.
          number: data.invoiceNumber,
          issueDate: data.issueDate,
          serviceIds,
          notes: vinUpdates.some((row) => row.reuseSavedService)
            ? "Created from reviewed VIR reports and previously saved services."
            : `Created from ${billable.length} reviewed VIR reports.`,
        })
      : [];
    const invoice = invoices[0];
    const result: DealerVirResult = {
      saved: accepted.length,
      billable: billable.length,
      free: accepted.length - billable.length,
      skipped: merged.length - accepted.length,
      invoiceId: invoice?.id ?? updatedInvoice?.id ?? null,
      invoiceNumber: invoice?.number ?? updatedInvoice?.number ?? null,
      invoices: invoices.map(({ id, number, billingMonth }) => ({
        id,
        number,
        billingMonth,
      })),
      vinUpdated,
    };
    await tx.dealerVirUpload.update({
      where: { id: upload.id },
      data: {
        status: "COMPLETED",
        completedAt: new Date(),
        result: json(result),
        rows: [],
      },
    });
    await audit(tx, actorId, "DEALER_VIR_IMPORTED", upload.id, {
      ...result,
      dealershipId: data.dealershipId,
    });
    return result;
  });
}
