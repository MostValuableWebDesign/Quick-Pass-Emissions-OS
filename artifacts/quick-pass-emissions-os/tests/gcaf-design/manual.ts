import { digest } from "@/modules/station/report";
import { parseCsv } from "@/modules/station/history/parser";
import { columns, normalizeInspection } from "@/modules/station/history/rules";
import type { SyntheticBroker } from "./connections";

// A dry-run review against immutable prior evidence, never a canonical writer.
export function previewCsv(
  broker: SyntheticBroker,
  actor: string,
  stationId: string,
  window: { start: string; end: string; reported: number | null },
  body: string,
  previous: ReadonlyMap<string, string>,
) {
  const station = broker.station(actor, stationId, true);
  if (Buffer.byteLength(body) > 2_000_000) throw Error("Split source");
  const rows = parseCsv(body);
  if (!rows.length || rows.length > 10000) throw Error("Invalid source size");
  const seen = new Map(previous);
  const outcomes = rows.map((raw) => {
    if (columns(raw.fields).station !== station.number)
      throw Error("Check station evidence");
    const row = normalizeInspection(raw, digest(station.number), "CSV");
    if (row.businessDate < window.start || row.businessDate > window.end)
      throw Error("Check dates");
    if (!row.sourceId || row.identityStatus === "NEEDS_REVIEW") return "review";
    // Stable inspection IDs share a namespace across upload and later sync.
    const key = JSON.stringify([station.business, station.id, row.sourceId]);
    const prior = seen.get(key);
    if (prior) return prior === row.signature ? "duplicate" : "conflict";
    seen.set(key, row.signature);
    return "candidate";
  });
  return {
    digest: digest(body),
    outcomes,
    coverage:
      window.reported === rows.length &&
      !outcomes.some((o) => o === "conflict" || o === "review")
        ? "awaiting-review"
        : "partial",
  };
}
