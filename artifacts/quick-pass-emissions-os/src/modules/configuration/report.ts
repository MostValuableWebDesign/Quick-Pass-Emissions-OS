import { Temporal } from "@js-temporal/polyfill";
import { businessDate } from "@/lib/time";
import type { Tx } from "../phase2";
import { effective, type Edition } from "./contract";
import { historyRange } from "../station/history/rules";

export function location(rows: Edition[], s: string, day: string) {
  const calendar = effective(rows, "hours", s, day)?.value;
  const hours =
    calendar &&
    (calendar.holidays.includes(day)
      ? null
      : calendar.week[Temporal.PlainDate.from(day).dayOfWeek - 1]);
  return {
    day,
    hours:
      hours === undefined ? "Unconfigured" : (hours?.join(" – ") ?? "Closed"),
    priceCents: effective(rows, "pricing", s, day)?.value.priceCents ?? null,
  };
}

type Daily = {
  station: string;
  name: string;
  day: string | null;
  tests: number;
  paid: number;
  unknown: number;
};
export function summarize(rows: Edition[], data: Daily[]) {
  const stations = new Map<
    string,
    {
      name: string;
      tests: number;
      paid: number;
      unknown: number;
      unpriced: number;
      estimateCents: number | null;
    }
  >();
  for (const d of data) {
    const agg = stations.get(d.station) ?? {
      name: d.name,
      tests: 0,
      paid: 0,
      unknown: 0,
      unpriced: 0,
      estimateCents: 0,
    };
    agg.tests += d.tests;
    agg.paid += d.paid;
    agg.unknown += d.unknown;
    const price =
      d.day && effective(rows, "pricing", d.station, d.day)?.value.priceCents;
    if (!price) agg.unpriced += d.paid;
    else if (agg.estimateCents !== null) agg.estimateCents += price * d.paid;
    if (!Number.isSafeInteger(agg.estimateCents))
      throw Error("Estimate exceeds safe bounds");
    stations.set(d.station, agg);
  }
  const lines = Array.from(stations.values()).map((r) => ({
    ...r,
    estimateCents: r.unpriced || r.unknown || !r.tests ? null : r.estimateCents,
  }));
  const sum = (
    key: "tests" | "paid" | "unknown" | "unpriced" | "estimateCents",
  ) => {
    const value = lines.reduce((n, row) => n + (row[key] ?? 0), 0);
    if (!Number.isSafeInteger(value)) throw Error("Report exceeds safe bounds");
    return value;
  };
  return [
    ...lines,
    {
      name: "All locations",
      tests: sum("tests"),
      paid: sum("paid"),
      unknown: sum("unknown"),
      unpriced: sum("unpriced"),
      estimateCents:
        lines.length && lines.every((r) => r.estimateCents !== null)
          ? sum("estimateCents")
          : null,
    },
  ];
}

// Aggregate canonical imported visits only. Never add legacy revisions, shared
// spending, employee-days or unassigned inventory to a station by inference.
export async function rollup(
  tx: Tx,
  b: string,
  rows: Edition[],
  start: string,
  end: string,
) {
  historyRange(start, end, businessDate());
  const data = await tx.$queryRaw<Daily[]>`
 SELECT s.id AS station,s.name,v.date AS day,count(v.identity)::int AS tests,
 count(*) FILTER(WHERE v.payment='PAID' AND v.completion='COMPLETED' AND upper(v.outcome) IN ('PASS','FAIL'))::int AS paid,
 count(*) FILTER(WHERE v.payment='UNKNOWN' OR v.completion='UNKNOWN')::int AS unknown
 FROM "Station" s LEFT JOIN "GcafVisit" v ON v."businessId"=s."businessId" AND v."stationId"=s.id AND v.date BETWEEN ${start} AND ${end}
 WHERE s."businessId"=${b} AND public.qp_subscription_seat(s."businessId",s.id,true) GROUP BY s.id,s.name,v.date ORDER BY s.name,s.id,v.date`;
  return summarize(rows, data);
}
