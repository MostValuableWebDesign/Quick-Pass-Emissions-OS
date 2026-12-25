import { currentScope } from "@/lib/tenancy/scope";
import { Prisma } from "@prisma/client";
import { businessDate } from "@/lib/time";
import type { Tx } from "../phase2";
import { digest } from "./report";
import { reportMinute } from "./inspection-cadence";
import {
  columns,
  normalizeInspection,
  type RawInspection,
} from "./history/rules";
import { unseal } from "./history/crypto";
import { normalizeVin } from "./vin";
import type { RetentionVisit } from "./vehicle-retention";

type SourceVisit = Omit<RetentionVisit, "sourceUrl"> & {
  employeeId: string | null;
  provenance: string;
};
type EvidenceRow = Omit<SourceVisit, "minute"> & {
  sourceDate: string;
  identityPayload: string | null;
};
let saved:
  | { key: string; version: string; expires: number; visits: SourceVisit[] }
  | undefined;

/**
 * Call only inside an authorized station/history transaction. The bounded,
 * generation-checked cache retains hashes, never decrypted reports or full VINs.
 * Recover reported identifiers from existing encrypted evidence so a new export
 * or a rewrite of business history is not required.
 */
export async function sourceVisits(tx: Tx, hashes: string[]) {
  const scope = await currentScope();
  if (
    scope.restrictedStations &&
    hashes.some((hash) => hash !== scope.activeStationHash)
  )
    throw new Error("Station access denied.");
  if (!hashes.length) return [];
  const today = businessDate();
  const generation = await tx.auditLog.aggregate({
    _count: true,
    _max: { createdAt: true },
  });
  const version = `${generation._count}:${generation._max.createdAt?.toISOString() ?? ""}`;
  const { businessId } = scope;
  // The process-wide cache is keyed by business as well as station.
  const key = JSON.stringify([businessId, [...hashes].sort(), today]);
  if (
    saved?.key === key &&
    saved.version === version &&
    saved.expires > Date.now()
  )
    return saved.visits;
  const rows = await tx.$queryRaw<EvidenceRow[]>`
    SELECT r.id, r."employeeId", v.fingerprint AS key, e.source, e."sourceId",
      e."businessDate" AS date, v.inspector, v.outcome, e."vinHash", e."plateHash",
      e."invalidVin", e."identityStatus", v."vehicleSuffix" AS suffix,
      e.payment, e.retest, e.completion, e."sourceKind", v."sourceDate", e.provenance,
      CASE WHEN e."vinHash" IS NULL THEN e.payload ELSE NULL END AS "identityPayload"
    FROM "StationInspectionEvidence" e
    JOIN "StationRecord" r ON r.id = e."recordId"
      AND r."businessId" = e."businessId" AND r."stationHash" = e."stationHash"
      AND r."currentRevisionId" = e."revisionId" AND r.state <> 'SUPERSEDED'
    JOIN "StationRevision" v ON v.id = e."revisionId" AND v."businessId" = e."businessId" AND v."stationHash" = e."stationHash"
    WHERE e."businessId" = ${businessId} AND e."stationHash" IN (${Prisma.join(hashes)})
      AND e."sourceKind" = 'VIR'
      AND e."businessDate" <= ${today}
    ORDER BY e."businessDate", r.id`;
  const visits = rows.map(({ identityPayload, sourceDate, ...row }) => {
    if (!row.vinHash && identityPayload) {
      try {
        const evidence = unseal<{ original: RawInspection }>(
          identityPayload,
          `inspection:${row.id}`,
        );
        const vin =
          evidence.original.extraction?.confidence === "UNCERTAIN"
            ? null
            : normalizeVin(columns(evidence.original.fields).vin || "");
        if (vin) {
          row.vinHash = digest(vin);
          row.suffix = vin.slice(-4);
          row.identityStatus = "REPORTED_VIN";
        }
      } catch {
        // Keep the known inspection counted, but expose an identity-review
        // status rather than guessing a VIN or failing the entire dashboard.
        row.identityStatus = "NEEDS_REVIEW";
      }
    }
    return { ...row, minute: reportMinute(sourceDate) };
  });
  const reviewedRows = await tx.inspectionHistoryRow.findMany({
    where: {
      businessId,
      status: "IMPORTED",
      verifiedVinHash: { not: null },
      window: {
        businessId,
        stationHash: { in: hashes },
        superseded: false,
        reportPayload: { not: null },
        job: { source: "GA_DASHBOARD", mode: { in: ["PORTAL", "REFRESH"] } },
      },
    },
    select: {
      id: true,
      rowNumber: true,
      payload: true,
      verifiedVinHash: true,
      verifiedVinSuffix: true,
      recordId: true,
      window: {
        select: {
          id: true,
          stationHash: true,
          job: { select: { source: true } },
        },
      },
    },
  });
  const byKey = new Map(visits.map((visit) => [visit.key, visit]));
  for (const review of reviewedRows) {
    if (!review.verifiedVinHash) continue;
    try {
      const staged = unseal<{ raw: RawInspection; ambiguous: boolean }>(
        review.payload,
        `window:${review.window.id}:${review.rowNumber}`,
      );
      if (staged.ambiguous) continue;
      const normalized = normalizeInspection(
        staged.raw,
        review.window.stationHash,
        review.window.job.source,
      );
      const existing = byKey.get(normalized.fingerprint);
      if (existing) {
        existing.vinHash = review.verifiedVinHash;
        existing.suffix = review.verifiedVinSuffix || "";
        existing.invalidVin = false;
        existing.identityStatus = "VERIFIED_VIN";
        continue;
      }
      const visit: SourceVisit = {
        id: review.recordId || `verified-history:${review.id}`,
        key: normalized.fingerprint,
        source: review.window.job.source,
        sourceId: normalized.sourceId,
        date: normalized.businessDate,
        minute: reportMinute(normalized.sourceDate),
        inspector: normalized.inspector,
        outcome: normalized.outcome,
        vinHash: review.verifiedVinHash,
        plateHash: normalized.plateHash,
        invalidVin: false,
        identityStatus: "VERIFIED_VIN",
        suffix: review.verifiedVinSuffix || "",
        payment: normalized.payment,
        retest: normalized.retest,
        completion: normalized.completion,
        sourceKind: "VIR",
        provenance: `history-window:${review.window.id};owner-verified-history:${review.id}`,
        employeeId: null,
      };
      visits.push(visit);
      byKey.set(visit.key, visit);
    } catch {
      // Keep unverifiable encrypted rows out of identity matching.
    }
  }
  saved = { key, version, expires: Date.now() + 5 * 60_000, visits };
  return visits;
}
