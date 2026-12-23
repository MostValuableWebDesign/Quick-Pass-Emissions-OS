import type { GcafReport, GcafWork, Prisma } from "@prisma/client";
import { digest } from "../../station/report";
import { reportMinute } from "../../station/inspection-cadence";
import { seal, unseal } from "../../station/history/crypto";
import { parseCsv } from "../../station/history/parser";
import {
  columns,
  normalizeInspection,
  type RawInspection,
} from "../../station/history/rules";
import type { Context } from "../independent/service";
import { ensure, station } from "./access";
import type { ResponsePage } from "./provider";

export const batchSize = 20;
export type Review = {
  row: number;
  date: string;
  reason: string;
  prior?: { job: string; page: number; row: number };
};
export type Summary = {
  candidates: number;
  duplicates: number;
  issues: Review[];
  balance?: number;
  orders?: { quantity: number; saleDate: string }[];
};
type Scope = Pick<GcafWork, "businessId" | "stationId" | "start" | "end">;

export function readCsv(body: string) {
  ensure(Buffer.byteLength(body) <= 500000);
  const rows = parseCsv(body);
  ensure(rows.length > 0 && rows.length <= 500);
  return rows;
}

// Both paths use the same inspection identity. Never match by VIN or plate alone.
export async function classify(
  ctx: Context,
  scope: Scope,
  raw: RawInspection[],
  manual: boolean,
  slice?: { first: number; last: number },
) {
  const { businessId, stationId } = scope;
  const hash = station(ctx, stationId).stationHash;
  // A later page can contradict an earlier one. Include every occurrence of
  // the current IDs in source order, but normalize and query only those IDs.
  // Never trust a preview to decide whether an ID is still safe to insert.
  const selected =
    slice &&
    new Set(
      raw.slice(slice.first, slice.last).map((r) => columns(r.fields).sourceId),
    );
  const entries = raw.flatMap((r, i) => {
    const c = columns(r.fields);
    if (selected && !selected.has(c.sourceId)) return [];
    if (manual)
      ensure(
        /^GA[0-9]{6}$/.test(c.station ?? "") && digest(c.station) === hash,
      );
    const v = normalizeInspection(r, hash, "GA_DASHBOARD");
    ensure(v.businessDate >= scope.start && v.businessDate <= scope.end);
    const identity = digest(v.sourceId ?? "");
    const signature = digest(
      JSON.stringify([
        v.sourceDate,
        v.vinHash,
        v.plateHash ?? [c.plate || "", c.state || ""],
        v.inspector,
        v.certificate,
        v.outcome,
        v.payment,
        v.retest,
        v.completion,
      ]),
    );
    return { v, identity, signature, row: i + 1 };
  });
  const prior = await ctx.tx.gcafVisit.findMany({
    where: {
      businessId,
      stationId,
      identity: { in: [...new Set(entries.map((e) => e.identity))] },
    },
    select: {
      identity: true,
      signature: true,
      jobId: true,
      page: true,
      rowNumber: true,
    },
  });
  const byId = new Map(prior.map((p) => [p.identity, p]));
  const seen = new Map(prior.map((p) => [p.identity, p.signature]));
  const variants = new Map<string, string>(),
    conflicts = new Set<string>();
  for (const { identity, signature } of entries) {
    if (variants.has(identity) && variants.get(identity) !== signature)
      conflicts.add(identity);
    variants.set(identity, signature);
  }
  const summary: Summary = { candidates: 0, duplicates: 0, issues: [] };
  const visits: Omit<Prisma.GcafVisitCreateManyInput, "jobId" | "page">[] = [];
  for (const { v, identity, signature, row } of entries) {
    const date = v.businessDate;
    if (!v.sourceId || !v.vinHash || v.completion === "UNKNOWN" || !v.outcome) {
      summary.issues.push({
        row,
        date,
        reason: "Incomplete identity or status",
      });
      continue;
    }
    if (
      conflicts.has(identity) ||
      (seen.has(identity) && seen.get(identity) !== signature)
    ) {
      const priorRow = byId.get(identity);
      summary.issues.push({
        row,
        date,
        ...(priorRow
          ? {
              prior: {
                job: priorRow.jobId,
                page: priorRow.page,
                row: priorRow.rowNumber,
              },
            }
          : {}),
        reason: "Conflicting evidence for the same inspection ID",
      });
      continue;
    }
    if (seen.has(identity)) {
      summary.duplicates++;
      continue;
    }
    seen.set(identity, signature);
    summary.candidates++;
    visits.push({
      businessId,
      stationId,
      identity,
      signature,
      rowNumber: row,
      date,
      minute: reportMinute(v.sourceDate),
      vinHash: v.vinHash,
      plateHash: v.plateHash,
      outcome: v.outcome,
      payment: v.payment,
      retest: v.retest,
      completion: v.completion,
    });
  }
  return { summary, visits };
}
function context(
  r: Pick<
    GcafReport,
    "businessId" | "stationId" | "jobId" | "page" | "sourceHash"
  >,
) {
  return JSON.stringify([
    "retrieval",
    r.businessId,
    r.stationId,
    r.jobId,
    r.page,
    r.sourceHash,
  ]);
}
export async function storeReport(
  ctx: Context,
  job: GcafWork,
  body: string,
  total: number | null,
  parsed: number,
  summary: Summary,
) {
  const key = {
    businessId: job.businessId,
    stationId: job.stationId,
    jobId: job.id,
    page: job.cursor,
    sourceHash: digest(body),
  };
  return ctx.tx.gcafReport.create({
    data: {
      ...key,
      total,
      parsed,
      summary,
      envelope: seal(body, context(key)),
    },
  });
}
export function original(r: GcafReport) {
  const body = unseal<string>(r.envelope, context(r));
  ensure(digest(body) === r.sourceHash);
  return body;
}

// Called only under the revalidated business lock, inside the cursor transaction.
export async function savePage(
  ctx: Context,
  job: GcafWork,
  page: ResponsePage | null,
) {
  const { businessId, stationId, id: jobId } = job;
  const zero = {
    accepted: 0,
    duplicates: 0,
    held: 0,
    partial: false,
    review: [] as Review[],
  };
  if (page?.type === "certificates") {
    const orders = page.orders.map(({ quantity, saleDate }) => ({
      quantity,
      saleDate,
    }));
    await storeReport(
      ctx,
      job,
      JSON.stringify(page),
      orders.length,
      orders.length,
      {
        candidates: 0,
        duplicates: 0,
        issues: [],
        balance: page.balance,
        orders,
      },
    );
    return zero;
  }
  let raw: RawInspection[],
    total: number | null,
    first = 0,
    last = Infinity;
  if (page) {
    ensure(
      page.rows.length === page.sourceTotal &&
        page.rows.length <= 200 &&
        page.original.length <= 2000000,
    );
    raw = page.rows;
    total = page.sourceTotal;
  } else {
    const report = await ctx.tx.gcafReport.findFirstOrThrow({
      where: { businessId, stationId, jobId, page: 0 },
    });
    raw = readCsv(original(report));
    total = report.total;
    first = batchSize * job.cursor;
    last = first + batchSize;
    // Resume only from a complete prefix committed with its checkpoint.
    ensure(
      job.kind === "MANUAL" &&
        job.approvedAt &&
        job.approvedBy === job.actorId &&
        raw.length === report.parsed &&
        job.steps === Math.ceil(raw.length / batchSize) &&
        first >= 0 &&
        first < raw.length &&
        job.accepted + job.held + job.duplicates === first,
    );
  }
  const { summary, visits } = await classify(
    ctx,
    page ? { businessId, stationId, ...page } : job,
    raw,
    !page,
    page ? undefined : { first, last },
  );
  if (page)
    await storeReport(ctx, job, page.original, total, raw.length, summary);
  const inPage = (row: number) => row > first && row <= last;
  const items = visits
    .filter((v) => inPage(v.rowNumber))
    .map((v) => ({ ...v, jobId, page: job.manualId ? 0 : job.cursor }));
  if (items.length) await ctx.tx.gcafVisit.createMany({ data: items });
  const held = summary.issues.filter((v) => inPage(v.row)).length;
  return {
    accepted: items.length,
    duplicates: Math.min(last, raw.length) - first - held - items.length,
    held,
    review: page
      ? []
      : [
          ...(job.review as Review[]),
          ...summary.issues.filter((v) => inPage(v.row)),
        ],
    partial: held > 0 || total !== raw.length,
  };
}
