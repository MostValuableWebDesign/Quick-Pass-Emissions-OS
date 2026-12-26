import { stationPortalLogin } from "@/lib/tenancy/integrations";
import { currentBusinessId } from "@/lib/tenancy/scope";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import type {
  InspectionHistoryWindow,
  StationInspectionEvidence,
  InspectionHistoryJob,
} from "@prisma/client";
import { id, requiredInteger } from "@/lib/validation";
import { audit, requireRule, BusinessError, type Tx } from "../../phase2";
import { digest } from "../report";
import {
  withStationTestExport,
  requireActiveTestExport,
} from "../test-export-gate";
import {
  portalHistoryExport,
  PortalSession,
  PortalRetryError,
  type VirExport,
} from "../portal-client";
import {
  historyTransaction,
  authorizedStations,
  checkStations,
  configuredStation,
  databaseNow,
} from "./transaction";
import {
  historyRange,
  jobInput,
  monthWindows,
  normalizeInspection,
  normalizeVin,
  inspectionMatchKey,
  columns,
  retryDate,
  type RawInspection,
} from "./rules";
import { parseCsv, parseHistoryExport } from "./parser";
import { seal, unseal } from "./crypto";
import { sharedGcafCredentialsConfigured } from "@/modules/gcaf/shared-credentials";

type Staged = { raw: RawInspection; ambiguous: boolean };
const active = ["PENDING", "RUNNING"];
/** Row decisions per database transaction. Each transaction must finish well inside the
 * history transaction timeout, even on a slower production database. */
export const HISTORY_ROWS_PER_TRANSACTION = 20;
/** Leave time after inline history work for the Performance count itself to be saved. */
const REFRESH_COUNT_RESERVE_MS = 12_000;
async function findJob(tx: Tx, jobId: string) {
  const job = await tx.inspectionHistoryJob.findUnique({
    where: { id: id.parse(jobId) },
  });
  requireRule(job, "Historical import was not found.");
  await checkStations(tx, job.stationHashes);
  return job;
}
async function ownedWindow(tx: Tx, jobId: string, windowId: string) {
  const job = await findJob(tx, jobId);
  const window = await tx.inspectionHistoryWindow.findFirst({
    where: { id: id.parse(windowId), jobId },
  });
  requireRule(window, "Choose a window in this authorized import.");
  requireRule(
    !window.superseded,
    "This source attempt was replaced. Choose the current window.",
  );
  return { job, window };
}
export function listHistory(
  actorId: string,
  jobId?: string,
  requestedPage = 1,
) {
  requiredInteger(1, 100000).parse(requestedPage);
  return historyTransaction(actorId, async (tx) => {
    const stations = await authorizedStations(tx);
    const hashes = stations.map((s) => s.stationHash);
    const [total] = await tx.$queryRaw<
      { count: number }[]
    >`SELECT count(*)::int AS count FROM "InspectionHistoryJob" WHERE "businessId" = ${await currentBusinessId()} AND "stationHashes" <@ ${hashes}::text[] AND cardinality("stationHashes") > 0`;
    const jobPages = Math.max(1, Math.ceil(total.count / 15)),
      jobPage = Math.min(requestedPage, jobPages);
    const jobs = await tx.$queryRaw<
      InspectionHistoryJob[]
    >`SELECT * FROM "InspectionHistoryJob" WHERE "businessId" = ${await currentBusinessId()} AND "stationHashes" <@ ${hashes}::text[] AND cardinality("stationHashes") > 0 ORDER BY "createdAt" DESC, id DESC LIMIT 15 OFFSET ${(jobPage - 1) * 15}`;
    const selected = jobId ? await findJob(tx, jobId) : (jobs[0] ?? null);
    if (selected) await checkStations(tx, selected.stationHashes);
    const windows = selected
      ? await tx.inspectionHistoryWindow.findMany({
          where: { jobId: selected.id, superseded: false },
          orderBy: [{ startDate: "asc" }, { stationHash: "asc" }],
        })
      : [];
    const snapshotTime = await databaseNow(tx);
    const publicWindow = windows.map(
      ({ leaseToken: _token, reportPayload: _payload, ...w }) => {
        void _token;
        void _payload;
        return {
          ...w,
          leaseExpired: !!w.leaseUntil && w.leaseUntil <= snapshotTime,
          stagedAt: w.stagedAt?.toISOString() || null,
          retrievedAt: w.retrievedAt?.toISOString() || null,
          nextAttemptAt: w.nextAttemptAt?.toISOString() || null,
          leaseUntil: w.leaseUntil?.toISOString() || null,
          checkpointAt: w.checkpointAt?.toISOString() || null,
        };
      },
    );
    return {
      jobPage,
      jobPages,
      stations,
      jobs: jobs.map((j) => ({ ...j, createdAt: j.createdAt.toISOString() })),
      selected: selected
        ? { ...selected, createdAt: selected.createdAt.toISOString() }
        : null,
      windows: publicWindow,
      portalReady:
        (await sharedGcafCredentialsConfigured()) &&
        Boolean(await configuredStation()),
    };
  });
}
export function createHistory(actorId: string, input: unknown) {
  const data = jobInput.parse(input);
  historyRange(data.start, data.end);
  requireRule(
    data.start >=
      Temporal.PlainDate.from(data.end).subtract({ months: 24 }).toString(),
    "Retrieve at most 24 months per job; saved older history remains available.",
  );
  return historyTransaction(actorId, async (tx) => {
    await checkStations(tx, data.stations);
    const configured = await configuredStation();
    if (data.mode === "PORTAL") {
      requireRule(
        data.stations.every((h) => h === configured?.hash),
        "Live VIR retrieval is configured for one station only. Configure authorized portal access before collecting other registered stations.",
      );
      requireRule(
        await sharedGcafCredentialsConfigured(),
        "The shared GCAF login has not been configured.",
      );
      requireRule(
        data.source === "GA_DASHBOARD",
        "Use GA_DASHBOARD for the existing portal integration.",
      );
    }
    if (data.mode === "PORTAL") {
      const overlap = await tx.inspectionHistoryJob.findFirst({
        where: {
          mode: "PORTAL",
          status: { in: ["PAUSED", "RUNNING"] },
          stationHashes: { hasSome: data.stations },
          startDate: { lte: data.end },
          endDate: { gte: data.start },
        },
      });
      requireRule(
        !overlap,
        "An overlapping VIR retrieval is already saved. Select that job and Start / Resume instead.",
      );
    }
    const job = await tx.inspectionHistoryJob.create({
      data: {
        createdBy: actorId,
        startDate: data.start,
        endDate: data.end,
        stationHashes: data.stations,
        mode: data.mode,
        source: data.source,
        recordLimit: data.recordLimit,
      },
    });
    await tx.inspectionHistoryWindow.createMany({
      data: data.stations.flatMap((stationHash) =>
        monthWindows(data.start, data.end).map((w) => ({
          jobId: job.id,
          stationHash,
          startDate: w.start,
          endDate: w.end,
        })),
      ),
    });
    await audit(tx, actorId, "INSPECTION_HISTORY_CREATED", job.id, {
      ...data,
      timezone: "America/New_York",
    });
    return job.id;
  });
}
export function controlHistory(
  actorId: string,
  jobId: string,
  command: "START" | "PAUSE",
) {
  return historyTransaction(actorId, async (tx) => {
    const job = await findJob(tx, jobId);
    const pending = await tx.inspectionHistoryWindow.count({
      where: { jobId, superseded: false, status: { in: active } },
    });
    requireRule(
      command === "PAUSE" || pending > 0,
      "All windows were processed. Retry only the failed or partial window you want to revisit.",
    );
    if (command === "PAUSE" && pending === 0) return;
    await tx.inspectionHistoryJob.update({
      where: { id: job.id },
      data: { status: command === "START" ? "RUNNING" : "PAUSED" },
    });
    await audit(tx, actorId, `INSPECTION_HISTORY_${command}`, job.id, {});
  });
}

async function stage(
  tx: Tx,
  actorId: string,
  window: InspectionHistoryWindow,
  source: string,
  rows: RawInspection[],
  total: number | null,
  totalBasis: string,
  provenance: string,
  original?: string,
) {
  requireRule(
    !window.stagedAt,
    "This window already has a saved source. Use Retry or a replacement file; previous decisions are retained.",
  );
  requireRule(
    rows.length <= 10000,
    "Split the source into smaller exports (maximum 10,000 rows per monthly window).",
  );
  const keys = new Map<string, number>();
  const identities = rows.map((raw) => {
    try {
      const n = normalizeInspection(raw, window.stationHash, source);
      const key = n.sourceId ? null : inspectionMatchKey(n);
      if (key) keys.set(key, (keys.get(key) || 0) + 1);
      return key;
    } catch {
      return null;
    }
  });
  const entries = rows.map((raw, index) => ({
    windowId: window.id,
    rowNumber: index + 1,
    payload: seal(
      {
        raw,
        ambiguous: !!identities[index] && keys.get(identities[index]!)! > 1,
      } satisfies Staged,
      `window:${window.id}:${index + 1}`,
    ),
  }));
  if (entries.length)
    await tx.inspectionHistoryRow.createMany({ data: entries });
  const canonicalImport = await tx.stationImport.create({
    data: {
      stationHash: window.stationHash,
      digest: digest(JSON.stringify(rows)),
      startDate: window.startDate,
      endDate: window.endDate,
      status: "HISTORY_ONLY",
      coverage: "PARTIAL",
      rows: rows.length,
      reason: provenance,
      createdBy: actorId,
    },
  });
  await tx.inspectionHistoryWindow.update({
    where: { id: window.id },
    data: {
      importId: canonicalImport.id,
      stagedAt: new Date(),
      fetched: rows.length,
      ...(original !== undefined
        ? {
            reportPayload: seal({ body: original }, `report:${window.id}`),
            reportDigest: digest(original),
            retrievedAt: new Date(),
            retrievalComplete: total !== null && total === rows.length,
          }
        : {}),
      sourceTotal: total,
      totalBasis,
      status: "PENDING",
      cursor: 0,
      error: null,
      leaseToken: null,
      leaseUntil: null,
      checkpointAt: new Date(),
    },
  });
  await audit(tx, actorId, "INSPECTION_HISTORY_STAGED", window.id, {
    source,
    rows: rows.length,
    total,
    totalBasis,
    provenance,
  });
}

export async function uploadHistory(actorId: string, input: unknown) {
  const data = z
    .object({
      jobId: id,
      windowId: id,
      body: z.string().max(2_000_000),
      format: z.enum(["CSV", "XLS"]),
      total: requiredInteger(0, 10000).nullable(),
      reference: z.string().trim().min(1).max(500),
      replace: z.boolean().default(false),
    })
    .parse(input);
  // Authenticate before parsing a potentially large source.
  const authorized = await historyTransaction(actorId, (tx) =>
    ownedWindow(tx, data.jobId, data.windowId),
  );
  let parsed: ReturnType<typeof parseHistoryExport> | null = null;
  let rows: RawInspection[];
  try {
    parsed =
      data.format === "XLS"
        ? parseHistoryExport(data.body, authorized.window.stationHash)
        : null;
    rows = parsed?.rows ?? parseCsv(data.body);
  } catch (error) {
    await historyTransaction(actorId, async (tx) => {
      const { window } = await ownedWindow(tx, data.jobId, data.windowId);
      requireRule(
        !window.leaseUntil || window.leaseUntil <= (await databaseNow(tx)),
        "A batch is running; wait for its checkpoint before uploading.",
      );
      await tx.inspectionHistoryWindow.update({
        where: { id: window.id },
        data: {
          status: window.stagedAt ? window.status : "FAILED",
          error:
            "Source file was rejected. Check its format, station, date metadata, quoting, headers and size. Previously saved evidence was retained.",
        },
      });
      await tx.inspectionHistoryJob.update({
        where: { id: data.jobId },
        data: { status: "PAUSED" },
      });
      await audit(
        tx,
        actorId,
        "INSPECTION_HISTORY_SOURCE_REJECTED",
        window.id,
        {
          format: data.format,
        },
      );
    });
    throw error instanceof BusinessError
      ? error
      : new BusinessError(
          "Source file could not be parsed; check its original format and dates.",
        );
  }
  return historyTransaction(actorId, async (tx) => {
    const { job, window } = await ownedWindow(tx, data.jobId, data.windowId);
    const now = await databaseNow(tx);
    requireRule(
      !window.leaseUntil || window.leaseUntil <= now,
      "A batch is running. Pause and wait for its checkpoint before uploading.",
    );
    if (parsed)
      requireRule(
        parsed.start === window.startDate && parsed.end === window.endDate,
        "Export dates must match this window exactly.",
      );
    // Replacement is additive: old encrypted rows and every decision remain in the database.
    if (window.stagedAt) {
      requireRule(
        data.replace,
        "Select Replace source to retain the prior attempt and upload a correction.",
      );
      await tx.inspectionHistoryWindow.update({
        where: { id: window.id },
        data: {
          status: "PARTIAL",
          superseded: true,
          error:
            "Superseded by a replacement source window; original decisions retained.",
        },
      });
      const replacement = await tx.inspectionHistoryWindow.create({
        data: {
          jobId: job.id,
          stationHash: window.stationHash,
          startDate: window.startDate,
          endDate: window.endDate,
          revision: window.revision + 1,
        },
      });
      await stage(
        tx,
        actorId,
        replacement,
        job.source,
        rows,
        data.total,
        data.total === null ? "UNVERIFIED" : "OWNER_SOURCE_TOTAL",
        data.reference,
      );
    } else
      await stage(
        tx,
        actorId,
        window,
        job.source,
        rows,
        data.total,
        data.total === null ? "UNVERIFIED" : "OWNER_SOURCE_TOTAL",
        data.reference,
      );
    await tx.inspectionHistoryJob.update({
      where: { id: job.id },
      data: { status: "PAUSED" },
    });
  });
}

async function mergeEvidence(
  tx: Tx,
  actorId: string,
  windowId: string,
  old: StationInspectionEvidence,
  n: ReturnType<typeof normalizeInspection>,
  sourceKind: string,
) {
  const result = (status: string, reason: string) => ({
    status,
    reason,
    recordId: old.recordId,
  });
  const revision = await tx.stationRevision.findUniqueOrThrow({
    where: { id: old.revisionId },
    include: { record: true },
  });
  if (
    revision.record.currentRevisionId !== revision.id ||
    revision.record.state === "SUPERSEDED" ||
    revision.fingerprint !== n.fingerprint ||
    old.source !== n.source ||
    (old.sourceId && n.sourceId && old.sourceId !== n.sourceId)
  )
    return result(
      "UNRESOLVED",
      "Source conflicts with canonical identity or a corrected revision. Original evidence was not overwritten.",
    );
  if (old.signature === n.signature) {
    if (sourceKind === "VIR" && old.sourceKind !== "VIR")
      await tx.stationInspectionEvidence.update({
        where: { id: old.id },
        data: {
          sourceKind,
          extractionMethod: n.extractionMethod,
          identityStatus: n.identityStatus,
        },
      });
    return result(
      "DUPLICATE",
      "Existing station/source inspection evidence matched.",
    );
  }
  if (sourceKind === "VIR" && old.sourceKind !== "VIR")
    return result(
      "UNRESOLVED",
      "Retrieved VIR differs from retained legacy evidence. Review required; legacy classifications were not adopted as VIR facts.",
    );
  for (const key of ["payment", "retest", "completion"] as const)
    if (old[key] !== "UNKNOWN" && n[key] !== "UNKNOWN" && old[key] !== n[key])
      return result(
        "UNRESOLVED",
        "Known payment, retest or completion evidence conflicts. Original evidence was not overwritten.",
      );
  if (
    (old.vinHash && n.vinHash && old.vinHash !== n.vinHash) ||
    (old.plateHash && n.plateHash && old.plateHash !== n.plateHash)
  )
    return result(
      "UNRESOLVED",
      "Vehicle identifiers conflict with existing evidence.",
    );
  const previous = unseal<{
    original: RawInspection;
    normalized: { vin: string | null; plate: string | null; date: string };
  }>(old.payload, `inspection:${old.recordId}`);
  const extras = (fields: Record<string, string>) =>
    new Map(
      Object.entries(fields)
        .filter(([h]) => !Object.keys(columns({ [h]: "" })).length)
        .map(([h, v]) => [h.trim().toLowerCase(), v]),
    );
  const oldExtras = extras(previous.original.fields),
    newExtras = extras(n.original.fields);
  for (const [key, value] of oldExtras)
    if (value && newExtras.get(key) && value !== newExtras.get(key))
      return result(
        "UNRESOLVED",
        "Additional source fields conflict with preserved evidence.",
      );
  const payment = old.payment === "UNKNOWN" ? n.payment : old.payment,
    retest = old.retest === "UNKNOWN" ? n.retest : old.retest,
    completion = old.completion === "UNKNOWN" ? n.completion : old.completion;
  const plateHash = old.plateHash || n.plateHash,
    sourceId = old.sourceId || n.sourceId;
  const addedFields = Object.entries(n.original.fields).some(
    ([key, value]) => value && !previous.original.fields[key],
  );
  if (
    payment === old.payment &&
    retest === old.retest &&
    completion === old.completion &&
    plateHash === old.plateHash &&
    sourceId === old.sourceId &&
    !addedFields
  )
    return result(
      "DUPLICATE",
      "Repeated inspection retained its already known evidence.",
    );
  await audit(
    tx,
    actorId,
    "INSPECTION_HISTORY_EVIDENCE_ENRICHED",
    old.recordId,
    {
      windowId,
      before: {
        payload: old.payload,
        signature: old.signature,
        payment: old.payment,
        retest: old.retest,
        completion: old.completion,
        provenance: old.provenance,
      },
      after: { payment, retest, completion },
    },
  );
  await tx.stationInspectionEvidence.update({
    where: { id: old.id },
    data: {
      payment,
      retest,
      completion,
      plateHash,
      sourceId,
      signature: n.signature,
      payload: seal(
        {
          original: n.original,
          normalized: {
            vin: n.normalized.vin || previous.normalized.vin,
            plate: n.normalized.plate || previous.normalized.plate,
            date: n.businessDate,
          },
        },
        `inspection:${old.recordId}`,
      ),
      provenance: `${old.provenance};history-window:${windowId}`,
    },
  });
  if (plateHash && old.vinHash)
    await tx.stationVehiclePlate.upsert({
      where: {
        stationHash_plateHash_vinHash: {
          stationHash: old.stationHash,
          plateHash,
          vinHash: old.vinHash,
        },
      },
      create: { stationHash: old.stationHash, plateHash, vinHash: old.vinHash },
      update: {},
    });
  return result(
    "IMPORTED",
    "Added previously missing evidence; prior encrypted source snapshot retained in audit. No financial posting.",
  );
}

async function persistRow(
  tx: Tx,
  actorId: string,
  window: InspectionHistoryWindow,
  source: string,
  staged: Staged,
) {
  const n = normalizeInspection(staged.raw, window.stationHash, source);
  requireRule(
    n.businessDate >= window.startDate && n.businessDate <= window.endDate,
    "Row date is outside the selected window.",
  );
  if (staged.ambiguous)
    return {
      status: "UNRESOLVED",
      reason:
        "Indistinguishable rows have no source ID. Obtain stable inspection IDs before importing.",
      recordId: null,
    };
  const existingId = n.sourceId
    ? await tx.stationInspectionEvidence.findUnique({
        where: {
          stationHash_source_sourceId: {
            stationHash: window.stationHash,
            source,
            sourceId: n.sourceId,
          },
        },
      })
    : null;
  if (existingId)
    return mergeEvidence(
      tx,
      actorId,
      window.id,
      existingId,
      n,
      window.reportPayload ? "VIR" : "LEGACY",
    );
  const legacy = await tx.stationRevision.findUnique({
    where: {
      stationHash_fingerprint: {
        stationHash: window.stationHash,
        fingerprint: n.fingerprint,
      },
    },
    include: { record: { include: { inspectionEvidence: true } } },
  });
  if (legacy) {
    if (
      legacy.record.currentRevisionId !== legacy.id ||
      legacy.record.state === "SUPERSEDED"
    )
      return {
        status: "UNRESOLVED",
        reason:
          "Original canonical inspection was corrected or superseded; review its history.",
        recordId: legacy.recordId,
      };
    const evidence = legacy.record.inspectionEvidence;
    if (evidence)
      return mergeEvidence(
        tx,
        actorId,
        window.id,
        evidence,
        n,
        window.reportPayload ? "VIR" : "LEGACY",
      );
  }
  if (!legacy && !n.sourceId && !n.conservativeIdentity)
    return {
      status: "UNRESOLVED",
      reason:
        "Missing stable ID or precise identifying evidence; conservative matching cannot establish a unique inspection.",
      recordId: null,
    };
  if (!legacy && !n.sourceId) {
    // A reformatted export must not create a second inspection merely because its raw fingerprint changed.
    const candidates = n.vinHash
      ? await tx.stationRevision.findMany({
          where: {
            stationHash: window.stationHash,
            vehicleHash: n.vinHash,
            businessDate: n.businessDate,
          },
          include: { record: true },
          take: 100,
        })
      : n.plateHash
        ? (
            await tx.stationInspectionEvidence.findMany({
              where: {
                stationHash: window.stationHash,
                plateHash: n.plateHash,
                businessDate: n.businessDate,
              },
              include: { revision: { include: { record: true } } },
              take: 100,
            })
          ).map((e) => e.revision)
        : [];
    const possible = candidates.find(
      (c) =>
        c.record.currentRevisionId === c.id &&
        c.record.state !== "SUPERSEDED" &&
        inspectionMatchKey({
          ...c,
          vinHash: n.vinHash,
          plateHash: n.plateHash,
        }) === inspectionMatchKey(n),
    );
    if (possible || candidates.length === 100)
      return {
        status: "UNRESOLVED",
        reason:
          "Normalized vehicle/time evidence may match an existing inspection. Obtain a stable source ID or review the original source; no duplicate was created.",
        recordId: possible?.recordId || null,
      };
  }
  let recordId = legacy?.recordId,
    revisionId = legacy?.id;
  if (!recordId) {
    const mapping = n.inspector
      ? await tx.stationMapping.findFirst({
          where: {
            stationHash: window.stationHash,
            inspector: n.inspector,
            effectiveDate: { lte: n.businessDate },
          },
          orderBy: { effectiveDate: "desc" },
        })
      : null;
    const record = await tx.stationRecord.create({
      data: {
        stationHash: window.stationHash,
        historicalOnly: true,
        employeeId: mapping?.employeeId,
        mappingId: mapping?.id,
      },
    });
    recordId = record.id;
    const revision = await tx.stationRevision.create({
      data: {
        stationHash: window.stationHash,
        fingerprint: n.fingerprint,
        recordId,
        importId: window.importId!,
        sourceDate: n.sourceDate,
        businessDate: n.businessDate,
        inspector: n.inspector,
        outcome: n.outcome,
        certificate: n.certificate,
        vehicleSuffix: n.normalized.vin?.slice(-4) || "",
        vehicleHash: n.vinHash || digest(`unmatched:${n.fingerprint}`),
      },
    });
    revisionId = revision.id;
    await tx.stationRecord.update({
      where: { id: recordId },
      data: { currentRevisionId: revisionId },
    });
  }
  await tx.stationInspectionEvidence.create({
    data: {
      recordId,
      revisionId: revisionId!,
      stationHash: window.stationHash,
      source,
      sourceId: n.sourceId,
      signature: n.signature,
      sourceKind: window.reportPayload ? "VIR" : "LEGACY",
      extractionMethod: n.extractionMethod,
      identityStatus: n.identityStatus,
      businessDate: n.businessDate,
      vinHash: n.vinHash,
      plateHash: n.plateHash,
      invalidVin: n.invalidVin,
      payment: n.payment,
      retest: n.retest,
      completion: n.completion,
      payload: seal(
        { original: n.original, normalized: n.normalized },
        `inspection:${recordId}`,
      ),
      provenance: `history-window:${window.id}`,
      createdBy: actorId,
    },
  });
  if (n.plateHash && (n.vinHash || n.invalidVin))
    await tx.stationVehiclePlate.upsert({
      where: {
        stationHash_plateHash_vinHash: {
          stationHash: window.stationHash,
          plateHash: n.plateHash,
          vinHash: n.vinHash || "INVALID",
        },
      },
      create: {
        stationHash: window.stationHash,
        plateHash: n.plateHash,
        vinHash: n.vinHash || "INVALID",
      },
      update: {},
    });
  return {
    status: "IMPORTED",
    reason: legacy
      ? "Attached source evidence to the existing canonical inspection."
      : "Created historical evidence only; no operational or financial posting.",
    recordId,
  };
}

async function summarize(
  tx: Tx,
  jobId: string,
  windowId: string,
  cursor: number,
) {
  const window = await tx.inspectionHistoryWindow.findUniqueOrThrow({
    where: { id: windowId },
  });
  const counts = await tx.inspectionHistoryRow.groupBy({
    by: ["status"],
    where: { windowId },
    _count: true,
  });
  const count = (status: string) =>
    counts.find((c) => c.status === status)?._count || 0;
  const identityReview = await tx.inspectionHistoryRow.count({
    where: { windowId, identityReview: true },
  });
  const pending = count("PENDING"),
    rejected = count("REJECTED"),
    unresolved = count("UNRESOLVED");
  let canonicalTotal: number | null = null;
  if (!pending && window.sourceTotal !== null) {
    const job = await tx.inspectionHistoryJob.findUniqueOrThrow({
      where: { id: jobId },
    });
    const [total] = await tx.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM "StationRevision" v
      JOIN "StationRecord" r ON r.id = v."recordId" AND r."currentRevisionId" = v.id
      LEFT JOIN "StationInspectionEvidence" e ON e."recordId" = r.id
      WHERE v."businessId" = ${await currentBusinessId()} AND v."stationHash" = ${window.stationHash} AND v."businessDate" >= ${window.startDate} AND v."businessDate" <= ${window.endDate}
        AND r."state" <> 'SUPERSEDED'
        AND (e."source" = ${job.source} OR (e.id IS NULL AND ${job.source} = 'GA_DASHBOARD'))`;
    const ownerVerifiedRows = await tx.inspectionHistoryRow.count({
      where: {
        businessId: await currentBusinessId(),
        windowId,
        status: "IMPORTED",
        recordId: null,
        verifiedVinHash: { not: null },
      },
    });
    canonicalTotal = total.count + ownerVerifiedRows;
  }
  const job = await tx.inspectionHistoryJob.findUniqueOrThrow({
    where: { id: jobId },
  });
  const reconciled =
    (job.mode === "FILE" || window.retrievalComplete) &&
    window.sourceTotal !== null &&
    window.sourceTotal === window.fetched &&
    canonicalTotal === window.sourceTotal;
  const status = pending
    ? "PENDING"
    : rejected || unresolved || identityReview || !reconciled
      ? "PARTIAL"
      : "COMPLETED";
  await tx.inspectionHistoryWindow.update({
    where: { id: windowId },
    data: {
      identityReview,
      imported: count("IMPORTED"),
      duplicates: count("DUPLICATE"),
      rejected,
      unresolved,
      cursor,
      status,
      leaseToken: null,
      leaseUntil: null,
      nextAttemptAt: null,
      checkpointAt: new Date(),
      error: pending
        ? null
        : !reconciled
          ? window.sourceTotal === null
            ? "Source totals unavailable; completeness is unverified."
            : `Source reconciliation: ${window.fetched} fetched, ${canonicalTotal} canonical inspections, ${window.sourceTotal} reported by source. Review prior records; no history was overwritten.`
          : rejected || unresolved || identityReview
            ? "Review rejected or unresolved rows before claiming completeness."
            : null,
    },
  });
  const all = await tx.inspectionHistoryWindow.findMany({
    where: { jobId, superseded: false },
    select: { status: true },
  });
  if (all.every((w) => !active.includes(w.status)))
    await tx.inspectionHistoryJob.update({
      where: { id: jobId },
      data: {
        status: all.every((w) => w.status === "COMPLETED")
          ? "COMPLETED"
          : "PARTIAL",
      },
    });
}

async function processRows(
  tx: Tx,
  actorId: string,
  job: InspectionHistoryJob,
  current: InspectionHistoryWindow,
  // Automatic refresh history uses short transactions; owner-created imports keep their chosen size.
  limit = job.mode === "REFRESH"
    ? Math.min(job.recordLimit, HISTORY_ROWS_PER_TRANSACTION)
    : job.recordLimit,
) {
  const jobId = job.id;
  const rows = await tx.inspectionHistoryRow.findMany({
    where: { windowId: current.id, status: "PENDING" },
    orderBy: { rowNumber: "asc" },
    take: limit,
  });
  let cursor = current.cursor;
  for (const row of rows) {
    let result: { status: string; reason: string; recordId: string | null };
    try {
      result = await persistRow(
        tx,
        actorId,
        current,
        job.source,
        unseal<Staged>(row.payload, `window:${current.id}:${row.rowNumber}`),
      );
    } catch (error) {
      // Never convert a database/runtime failure into a rejection after partial row writes.
      if (!(
        error instanceof BusinessError ||
        error instanceof z.ZodError ||
        error instanceof RangeError
      ))
        throw error;
      result = {
        status: "REJECTED",
        reason:
          error instanceof BusinessError
            ? error.message
            : "Invalid inspection fields or calendar date. Correct the source and replace this window.",
        recordId: null,
      };
    }
    const evidence = result.recordId
      ? await tx.stationInspectionEvidence.findUnique({
          where: { recordId: result.recordId },
          select: { identityStatus: true },
        })
      : null;
    await tx.inspectionHistoryRow.update({
      where: { id: row.id },
      data: {
        ...result,
        identityReview: evidence?.identityStatus === "NEEDS_REVIEW",
      },
    });
    await tx.inspectionHistoryDecision.create({
      data: { rowId: row.id, ...result },
    });
    cursor = Math.max(cursor, row.rowNumber);
  }
  await summarize(tx, jobId, current.id, cursor);
  await audit(tx, actorId, "INSPECTION_HISTORY_CHECKPOINT", current.id, {
    cursor,
    processed: rows.length,
  });
  return rows.length;
}

/** Persist the authenticated structured source during ordinary Performance refreshes.
 * This never approves counts or posts money, payroll or certificates. Staging and row
 * decisions use separate short transactions; rows left when the refresh's time budget is
 * spent stay PENDING and resume through the existing refresh-history drain. */
export async function captureRefreshHistory(
  actorId: string,
  run: import("../test-export-gate").TestExportRun,
  start: string,
  end: string,
  report: VirExport,
) {
  const windowId = await historyTransaction(actorId, async (tx) => {
    await requireActiveTestExport(tx, run.hash, run);
    requireRule(
      report.original !== undefined,
      "Original VIR source is required for persistent history.",
    );
    const fingerprint = digest(report.original);
    let window = await tx.inspectionHistoryWindow.findFirst({
      where: {
        stationHash: run.hash,
        startDate: start,
        endDate: end,
        reportDigest: fingerprint,
        superseded: false,
      },
    });
    let job;
    if (!window) {
      job = await tx.inspectionHistoryJob.create({
        data: {
          createdBy: actorId,
          startDate: start,
          endDate: end,
          stationHashes: [run.hash],
          mode: "REFRESH",
          source: "GA_DASHBOARD",
          recordLimit: 100,
          status: "RUNNING",
        },
      });
      window = await tx.inspectionHistoryWindow.create({
        data: {
          jobId: job.id,
          stationHash: run.hash,
          startDate: start,
          endDate: end,
        },
      });
      await stage(
        tx,
        actorId,
        window,
        job.source,
        report.rows,
        report.sourceTotal,
        "PROVIDER_ALL_PAGE_TOTAL",
        "Normal refresh: authenticated VIR report, requested scope and all-page total verified.",
        report.original,
      );
    }
    return window.id;
  });
  let processed = 0;
  while (!run.signal.aborted) {
    if (
      run.deadline !== undefined &&
      Date.now() > run.deadline - REFRESH_COUNT_RESERVE_MS
    )
      break;
    const remaining = Math.min(HISTORY_ROWS_PER_TRANSACTION, 100 - processed);
    if (remaining <= 0) break;
    const handled = await historyTransaction(actorId, async (tx) => {
      await requireActiveTestExport(tx, run.hash, run);
      const window = await tx.inspectionHistoryWindow.findUniqueOrThrow({
        where: { id: windowId },
      });
      const job = await tx.inspectionHistoryJob.findUniqueOrThrow({
        where: { id: window.jobId },
      });
      // Respect a user's pause and an in-flight lease, including another tab.
      if (
        job.status !== "RUNNING" ||
        window.superseded ||
        !active.includes(window.status) ||
        (window.leaseUntil && window.leaseUntil > (await databaseNow(tx)))
      )
        return 0;
      return processRows(
        tx,
        actorId,
        job,
        window,
        Math.min(remaining, job.recordLimit),
      );
    });
    processed += handled;
    if (handled < remaining) break;
  }
}

export async function drainRefreshHistory(actorId: string) {
  const jobId = await historyTransaction(actorId, async (tx) => {
    const hashes = (await authorizedStations(tx)).map((s) => s.stationHash);
    return (
      await tx.inspectionHistoryJob.findFirst({
        where: {
          mode: "REFRESH",
          status: "RUNNING",
          stationHashes: { hasSome: hashes },
        },
        orderBy: { createdAt: "asc" },
      })
    )?.id;
  });
  return jobId
    ? nextHistoryBatch(actorId, jobId)
    : { state: "STOPPED" as const };
}

/** One request performs one source fetch OR at most recordLimit row decisions. Nothing continues after return. */
export async function nextHistoryBatch(actorId: string, jobId: string) {
  const claim = await historyTransaction(actorId, async (tx) => {
    const job = await findJob(tx, jobId),
      now = await databaseNow(tx);
    if (job.status !== "RUNNING") return { state: "STOPPED" as const };
    const windows = await tx.inspectionHistoryWindow.findMany({
      where: { jobId, superseded: false, status: { in: active } },
      orderBy: [{ startDate: "asc" }, { id: "asc" }],
    });
    if (windows.some((w) => w.leaseUntil && w.leaseUntil > now))
      return {
        state: "WAIT" as const,
        nextAt: new Date(now.getTime() + 5000).toISOString(),
      };
    const window = windows.find(
      (w) =>
        (!w.nextAttemptAt || w.nextAttemptAt <= now) &&
        (job.mode === "PORTAL" || w.stagedAt),
    );
    if (!window) {
      if (!windows.length) return { state: "STOPPED" as const };
      const next = windows
        .filter((w) => w.nextAttemptAt && (job.mode === "PORTAL" || w.stagedAt))
        .map((w) => w.nextAttemptAt!)
        .sort((a, b) => +a - +b)[0];
      return next
        ? { state: "WAIT" as const, nextAt: next.toISOString() }
        : { state: "UPLOAD_REQUIRED" as const };
    }
    const token = randomUUID();
    await tx.inspectionHistoryWindow.update({
      where: { id: window.id },
      data: {
        status: "RUNNING",
        leaseToken: token,
        leaseUntil: new Date(now.getTime() + 120000),
      },
    });
    return { state: "CLAIMED" as const, job, window, token };
  });
  if (claim.state !== "CLAIMED") return claim;
  const { window, job, token } = claim;
  let providerStarted = false;
  const valid = async (tx: Tx) => {
    await findJob(tx, jobId);
    const current = await tx.inspectionHistoryWindow.findUniqueOrThrow({
      where: { id: window.id },
    });
    requireRule(
      current.leaseToken === token &&
        current.leaseUntil &&
        current.leaseUntil > (await databaseNow(tx)),
      "Batch lease expired. Resume from the saved checkpoint.",
    );
    return current;
  };
  try {
    if (!window.stagedAt) {
      await withStationTestExport(actorId, "HISTORY", async (run) => {
        requireRule(
          run.hash === window.stationHash,
          "This station has no configured VIR access. Check server station credentials.",
        );
        providerStarted = true;
        const exported = await portalHistoryExport(
          window.startDate,
          window.endDate,
          {
            station: run.station,
            ...(await stationPortalLogin()),
          },
          new PortalSession(fetch, false, false, run.signal),
        );
        await historyTransaction(actorId, async (tx) => {
          await valid(tx);
          await requireActiveTestExport(tx, run.hash, run);
          await stage(
            tx,
            actorId,
            window,
            job.source,
            exported.rows,
            exported.sourceTotal,
            "PROVIDER_ALL_PAGE_TOTAL",
            "Existing portal VIR report; structured rows, all-page count and requested dates verified.",
            exported.original,
          );
          await summarize(tx, jobId, window.id, 0);
        });
      });
    } else
      await historyTransaction(actorId, async (tx) => {
        const current = await valid(tx);
        await processRows(tx, actorId, job, current);
      });
    return { state: "PROGRESSED" as const };
  } catch (error) {
    const temporary =
      error instanceof PortalRetryError ||
      /unavailable|timed out|cooling down|already running|reservation|lease expired|deadlock|transaction/i.test(
        error instanceof Error ? error.message : "",
      );
    await historyTransaction(actorId, async (tx) => {
      const current = await tx.inspectionHistoryWindow.findUnique({
        where: { id: window.id },
      });
      if (current?.leaseToken !== token) return;
      const blocked = !providerStarted && !window.stagedAt && temporary;
      const gate = blocked
        ? await tx.stationTestExportState.findUnique({
            where: { stationHash: window.stationHash },
          })
        : null;
      const now = await databaseNow(tx);
      const blockedUntil = gate
        ? new Date(
            Math.max(
              +now + 1000,
              +(gate.cooldownUntil || now),
              +(gate.activeUntil || now),
            ),
          )
        : null;
      const attempts = current.attempts + (blocked ? 0 : 1),
        retry = temporary && attempts < 5;
      await tx.inspectionHistoryWindow.update({
        where: { id: window.id },
        data: {
          leaseToken: null,
          leaseUntil: null,
          status: retry
            ? "PENDING"
            : /No verified VIR export|Secrets are missing|no configured VIR access/i.test(
                  error instanceof Error ? error.message : "",
                )
              ? "UNAVAILABLE"
              : "FAILED",
          attempts,
          nextAttemptAt: retry
            ? blockedUntil ||
              retryDate(
                attempts,
                now,
                Math.max(
                  5 * 60000,
                  error instanceof PortalRetryError ? error.retryAfterMs : 0,
                ),
              )
            : null,
          error: retry
            ? "Temporary source/batch failure. Retry time is saved; keep this screen open or resume later."
            : error instanceof BusinessError
              ? error.message
              : "Batch could not be completed. Check portal access or retry a smaller window. Prior source evidence is retained.",
        },
      });
      await audit(tx, actorId, "INSPECTION_HISTORY_BATCH_FAILED", window.id, {
        attempts,
        retry,
      });
      if (!retry) {
        const unfinished = await tx.inspectionHistoryWindow.count({
          where: { jobId, superseded: false, status: { in: active } },
        });
        if (!unfinished)
          await tx.inspectionHistoryJob.update({
            where: { id: jobId },
            data: { status: "PARTIAL" },
          });
      }
    });
    if (
      !temporary &&
      window.startDate < window.endDate &&
      /2 MB|10,000|10000|exceeds.*limit|total could not be verified/i.test(
        error instanceof Error ? error.message : "",
      )
    )
      await splitHistoryWindow(actorId, jobId, window.id, true);
    return { state: "PROGRESSED" as const };
  }
}

export function retryHistoryWindow(
  actorId: string,
  jobId: string,
  windowId: string,
) {
  return historyTransaction(actorId, async (tx) => {
    const { window } = await ownedWindow(tx, jobId, windowId);
    const now = await databaseNow(tx);
    requireRule(
      !window.leaseUntil || window.leaseUntil <= now,
      "Wait for the running batch before retrying.",
    );
    requireRule(
      ["PARTIAL", "FAILED", "UNAVAILABLE"].includes(window.status),
      "Retry only a partial or failed window.",
    );
    await tx.inspectionHistoryRow.updateMany({
      where: { windowId, status: { in: ["REJECTED", "UNRESOLVED"] } },
      data: { status: "PENDING", reason: null },
    });
    await tx.inspectionHistoryWindow.update({
      where: { id: windowId },
      data: {
        status: "PENDING",
        attempts: 0,
        nextAttemptAt: null,
        error: null,
        leaseToken: null,
        leaseUntil: null,
      },
    });
    await tx.inspectionHistoryJob.update({
      where: { id: jobId },
      data: { status: "PAUSED" },
    });
    await audit(tx, actorId, "INSPECTION_HISTORY_TARGETED_RETRY", windowId, {
      previousStatus: window.status,
    });
  });
}

export function splitHistoryWindow(
  actorId: string,
  jobId: string,
  windowId: string,
  resume = false,
) {
  return historyTransaction(actorId, async (tx) => {
    const { window } = await ownedWindow(tx, jobId, windowId),
      now = await databaseNow(tx);
    requireRule(
      !window.leaseUntil || window.leaseUntil <= now,
      "Wait for the running batch before splitting this window.",
    );
    requireRule(
      window.startDate < window.endDate && window.status !== "COMPLETED",
      "Split a pending, partial or failed window spanning more than one day.",
    );
    const start = Temporal.PlainDate.from(window.startDate);
    const midpoint = start.add({
      days: Math.floor(start.until(window.endDate).days / 2),
    });
    await tx.inspectionHistoryWindow.update({
      where: { id: window.id },
      data: {
        superseded: true,
        status: "PARTIAL",
        error:
          "Replaced by smaller date windows; original rows and decisions retained.",
      },
    });
    for (const [from, end] of [
      [window.startDate, midpoint.toString()],
      [midpoint.add({ days: 1 }).toString(), window.endDate],
    ]) {
      const prior = await tx.inspectionHistoryWindow.aggregate({
        where: { jobId, stationHash: window.stationHash, startDate: from },
        _max: { revision: true },
      });
      await tx.inspectionHistoryWindow.create({
        data: {
          jobId,
          stationHash: window.stationHash,
          startDate: from,
          endDate: end,
          revision: (prior._max.revision || 0) + 1,
        },
      });
    }
    await tx.inspectionHistoryJob.update({
      where: { id: jobId },
      data: { status: resume ? "RUNNING" : "PAUSED" },
    });
    await audit(tx, actorId, "INSPECTION_HISTORY_WINDOW_SPLIT", window.id, {
      start: window.startDate,
      end: window.endDate,
      midpoint: midpoint.toString(),
    });
  });
}
export function historyErrors(actorId: string, jobId: string, page = 1) {
  return historyTransaction(actorId, async (tx) => {
    await findJob(tx, jobId);
    return tx.inspectionHistoryRow.findMany({
      where: {
        window: { jobId },
        OR: [
          { status: { in: ["REJECTED", "UNRESOLVED"] } },
          { identityReview: true },
        ],
      },
      orderBy: [{ windowId: "asc" }, { rowNumber: "asc" }],
      skip: (page - 1) * 15,
      take: 15,
      select: {
        id: true,
        windowId: true,
        rowNumber: true,
        status: true,
        reason: true,
        recordId: true,
      },
    });
  });
}

export type HistoryVinReviewRow = {
  rowId: string;
  windowId: string;
  rowNumber: number;
  businessDate: string;
  sourceDate: string;
  inspector: string;
  certificate: string;
  outcome: string;
  sourceVinStatus: string;
  sourceUrl: string;
  verified: boolean;
  verifiedVinSuffix: string | null;
};

function vinReviewCandidate(
  row: {
    id: string;
    windowId: string;
    rowNumber: number;
    payload: string;
    status: string;
    recordId: string | null;
    identityReview: boolean;
    verifiedVinHash: string | null;
    verifiedVinSuffix?: string | null;
  },
  window: InspectionHistoryWindow,
  source: string,
  includeVerified = false,
): HistoryVinReviewRow | null {
  if (
    !window.reportPayload ||
    (row.verifiedVinHash && !includeVerified) ||
    !["IMPORTED", "UNRESOLVED"].includes(row.status)
  )
    return null;
  let staged: Staged;
  try {
    staged = unseal<Staged>(
      row.payload,
      `window:${window.id}:${row.rowNumber}`,
    );
  } catch {
    return null;
  }
  if (staged.ambiguous) return null;
  let normalized: ReturnType<typeof normalizeInspection>;
  try {
    normalized = normalizeInspection(staged.raw, window.stationHash, source);
  } catch {
    return null;
  }
  if (
    normalized.vinHash ||
    !normalized.inspector.trim() ||
    !normalized.outcome.trim() ||
    !/\d{1,2}:\d{2}/.test(normalized.sourceDate)
  )
    return null;
  const sourceVin = columns(staged.raw.fields).vin;
  return {
    rowId: row.id,
    windowId: row.windowId,
    rowNumber: row.rowNumber,
    businessDate: normalized.businessDate,
    sourceDate: normalized.sourceDate,
    inspector: normalized.inspector,
    certificate: normalized.certificate,
    outcome: normalized.outcome,
    sourceVinStatus: row.verifiedVinHash
      ? `Owner verified VIN ending ${row.verifiedVinSuffix ?? "unknown"}`
      : !sourceVin
        ? "Source report has no VIN"
        : normalized.invalidVin
          ? "Source VIN failed local format/check-digit validation"
          : "Source identity needs owner confirmation",
    sourceUrl: `/api/inspection-history/source?jobId=${encodeURIComponent(window.jobId)}&windowId=${encodeURIComponent(window.id)}`,
    verified: !!row.verifiedVinHash,
    verifiedVinSuffix: row.verifiedVinHash
      ? row.verifiedVinSuffix || null
      : null,
  };
}

export function historyVinReviewRows(
  actorId: string,
  jobId: string,
  windowId: string,
) {
  return historyTransaction(actorId, async (tx) => {
    const { job, window } = await ownedWindow(tx, jobId, windowId);
    if (
      !window.reportPayload ||
      job.source !== "GA_DASHBOARD" ||
      !["PORTAL", "REFRESH"].includes(job.mode)
    )
      return [];
    const rows = await tx.inspectionHistoryRow.findMany({
      where: {
        businessId: await currentBusinessId(),
        windowId,
        status: { in: ["IMPORTED", "UNRESOLVED"] },
      },
      orderBy: { rowNumber: "asc" },
      take: 10000,
      select: {
        id: true,
        windowId: true,
        rowNumber: true,
        payload: true,
        status: true,
        recordId: true,
        identityReview: true,
        verifiedVinHash: true,
        verifiedVinSuffix: true,
      },
    });
    return rows
      .map((row) => vinReviewCandidate(row, window, job.source, true))
      .filter((row): row is HistoryVinReviewRow => row !== null);
  });
}

async function requireDistinctVerifiedHistoryInspection(
  tx: Tx,
  window: InspectionHistoryWindow,
  row: { id: string; recordId: string | null },
  normalized: ReturnType<typeof normalizeInspection>,
  verifiedVinHash: string,
) {
  const possibleMatches = await tx.stationRevision.findMany({
    where: {
      stationHash: window.stationHash,
      vehicleHash: verifiedVinHash,
      businessDate: normalized.businessDate,
      ...(row.recordId ? { recordId: { not: row.recordId } } : {}),
    },
    include: { record: true },
    take: 100,
  });
  const candidateKey = inspectionMatchKey({
    ...normalized,
    vinHash: verifiedVinHash,
  });
  const duplicate = possibleMatches.some(
    (revision) =>
      revision.record.currentRevisionId === revision.id &&
      revision.record.state !== "SUPERSEDED" &&
      inspectionMatchKey({
        ...revision,
        vinHash: verifiedVinHash,
        plateHash: normalized.plateHash,
      }) === candidateKey,
  );
  requireRule(
    possibleMatches.length < 100 && !duplicate,
    "This VIN and inspection detail may match an existing source row. It remains excluded pending duplicate review.",
  );
}

export function verifyHistoryVin(
  actorId: string,
  input: {
    jobId: string;
    windowId: string;
    rowId: string;
    vin: string;
    confirmed: boolean;
  },
) {
  const jobId = id.parse(input.jobId),
    windowId = id.parse(input.windowId),
    rowId = id.parse(input.rowId);
  const vin = normalizeVin(input.vin);
  requireRule(vin, "Enter a valid 17-character VIN with a valid check digit.");
  requireRule(
    input.confirmed === true,
    "Confirm the VIN against the original station report.",
  );
  return historyTransaction(actorId, async (tx) => {
    const { job, window } = await ownedWindow(tx, jobId, windowId);
    requireRule(
      window.reportPayload &&
        job.source === "GA_DASHBOARD" &&
        ["PORTAL", "REFRESH"].includes(job.mode),
      "A saved original station-portal report is required for VIN review.",
    );
    const row = await tx.inspectionHistoryRow.findFirst({
      where: {
        id: rowId,
        windowId,
        businessId: await currentBusinessId(),
      },
    });
    requireRule(row, "Choose a source row in this authorized window.");
    requireRule(
      !row.verifiedVinHash,
      "This source row already has a verified VIN.",
    );
    const candidate = vinReviewCandidate(row, window, job.source);
    requireRule(
      candidate,
      "This row lacks the complete, distinct source evidence needed for VIN review.",
    );
    const staged = unseal<Staged>(
      row.payload,
      `window:${window.id}:${row.rowNumber}`,
    );
    const normalized = normalizeInspection(
      staged.raw,
      window.stationHash,
      job.source,
    );
    const verifiedVinHash = digest(vin);
    await requireDistinctVerifiedHistoryInspection(
      tx,
      window,
      row,
      normalized,
      verifiedVinHash,
    );
    const reason =
      "Owner verified the VIN against the saved original station report; the existing 30-day rule determines repeat classification.";
    const now = await databaseNow(tx);
    await tx.inspectionHistoryRow.update({
      where: { id: row.id },
      data: {
        status: "IMPORTED",
        reason,
        identityReview: false,
        verifiedVinHash,
        verifiedVinSuffix: vin.slice(-4),
        verifiedVinAt: now,
        verifiedVinBy: actorId,
      },
    });
    await tx.inspectionHistoryDecision.create({
      data: {
        rowId: row.id,
        status: "VIN_VERIFIED",
        reason: `Owner verified against original report; VIN hash ${verifiedVinHash}, suffix ${vin.slice(-4)}.`,
        recordId: row.recordId,
      },
    });
    await audit(tx, actorId, "INSPECTION_HISTORY_VIN_VERIFIED", row.id, {
      windowId,
      rowNumber: row.rowNumber,
      recordId: row.recordId,
      vinHash: verifiedVinHash,
      suffix: vin.slice(-4),
    });
    await summarize(tx, job.id, window.id, window.cursor);
    return { verified: true as const };
  });
}

export function correctHistoryVin(
  actorId: string,
  input: {
    jobId: string;
    windowId: string;
    rowId: string;
    vin: string;
    confirmed: boolean;
    reason: string;
  },
) {
  const jobId = id.parse(input.jobId),
    windowId = id.parse(input.windowId),
    rowId = id.parse(input.rowId);
  const vin = normalizeVin(input.vin);
  const reason = input.reason.trim();
  requireRule(vin, "Enter a valid 17-character VIN with a valid check digit.");
  requireRule(
    input.confirmed === true,
    "Confirm the replacement VIN against the original station report.",
  );
  requireRule(
    reason.length > 0 && reason.length <= 1000,
    "Enter a correction reason between 1 and 1,000 characters.",
  );
  return historyTransaction(actorId, async (tx) => {
    const { job, window } = await ownedWindow(tx, jobId, windowId);
    requireRule(
      window.reportPayload &&
        job.source === "GA_DASHBOARD" &&
        ["PORTAL", "REFRESH"].includes(job.mode),
      "A saved original station-portal report is required for VIN correction.",
    );
    const row = await tx.inspectionHistoryRow.findFirst({
      where: {
        id: rowId,
        windowId,
        businessId: await currentBusinessId(),
      },
    });
    requireRule(row, "Choose a source row in this authorized window.");
    requireRule(!!row.verifiedVinHash, "Verify the VIN before correcting it.");
    const candidate = vinReviewCandidate(row, window, job.source, true);
    requireRule(
      candidate,
      "This row lacks the complete, distinct source evidence needed for VIN correction.",
    );
    const previousHash = row.verifiedVinHash!;
    const nextHash = digest(vin);
    requireRule(
      previousHash !== nextHash,
      "Enter a different VIN to correct this verification.",
    );
    const staged = unseal<Staged>(
      row.payload,
      `window:${window.id}:${row.rowNumber}`,
    );
    const normalized = normalizeInspection(
      staged.raw,
      window.stationHash,
      job.source,
    );
    await requireDistinctVerifiedHistoryInspection(
      tx,
      window,
      row,
      normalized,
      nextHash,
    );
    const now = await databaseNow(tx);
    await tx.inspectionHistoryRow.update({
      where: { id: row.id },
      data: {
        verifiedVinHash: nextHash,
        verifiedVinSuffix: vin.slice(-4),
        verifiedVinAt: now,
        verifiedVinBy: actorId,
      },
    });
    await tx.inspectionHistoryDecision.create({
      data: {
        rowId: row.id,
        status: "VIN_CORRECTED",
        reason: `Owner corrected VIN against original report; prior hash ${previousHash}, prior suffix ${row.verifiedVinSuffix || ""}; replacement hash ${nextHash}, suffix ${vin.slice(-4)}. Reason: ${reason}`,
        recordId: row.recordId,
      },
    });
    await audit(tx, actorId, "INSPECTION_HISTORY_VIN_CORRECTED", row.id, {
      windowId,
      rowNumber: row.rowNumber,
      recordId: row.recordId,
      previousVinHash: previousHash,
      previousSuffix: row.verifiedVinSuffix || "",
      replacementVinHash: nextHash,
      replacementSuffix: vin.slice(-4),
      reason,
    });
    await summarize(tx, job.id, window.id, window.cursor);
    return { corrected: true as const };
  });
}

export function windowErrorReport(
  actorId: string,
  jobId: string,
  windowId: string,
) {
  return historyTransaction(actorId, async (tx) => {
    await ownedWindow(tx, jobId, windowId);
    await audit(
      tx,
      actorId,
      "INSPECTION_HISTORY_ERRORS_EXPORTED",
      windowId,
      {},
    );
    return tx.inspectionHistoryRow.findMany({
      where: {
        windowId,
        OR: [
          { status: { in: ["REJECTED", "UNRESOLVED"] } },
          { identityReview: true },
        ],
      },
      orderBy: { rowNumber: "asc" },
      select: {
        rowNumber: true,
        status: true,
        reason: true,
        recordId: true,
        identityReview: true,
      },
    });
  });
}
export type HistoryView = Awaited<ReturnType<typeof listHistory>>;

export function historySourceReport(
  actorId: string,
  jobId: string,
  windowId: string,
) {
  return historyTransaction(actorId, async (tx) => {
    const { window } = await ownedWindow(tx, jobId, windowId);
    requireRule(
      window.reportPayload,
      "No original VIR report is saved for this window.",
    );
    await audit(tx, actorId, "INSPECTION_HISTORY_SOURCE_VIEWED", window.id, {});
    return unseal<{ body: string }>(window.reportPayload, `report:${window.id}`)
      .body;
  });
}
