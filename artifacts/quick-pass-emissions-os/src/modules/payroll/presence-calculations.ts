import { Temporal } from "@js-temporal/polyfill";
import { sumCents } from "./calculations";
import type { PresenceCorrection } from "./presence";

export type PresenceDay = {
  date: string;
  status: "PRESENT" | "ABSENT" | "UNCONFIRMED" | "CLOSED";
  source: "Testing activity" | "Recorded presence" | "Recorded absence" | "Unconfirmed" | "Sunday";
  tests: number | null;
  base: number | null;
  commission: number | null;
  total: number | null;
  correctionId: string;
  dailyRate: number | null;
  shopCars: number | null;
  eligible: boolean | null;
};

export function presenceDay(
  date: string,
  evidence: { tests?: number | null; shopCars?: number | null } | undefined,
  dailyBase: number | null,
  eligible: boolean | null,
  correction?: PresenceCorrection,
): PresenceDay {
  const tests = evidence?.tests ?? null;
  const manual = correction?.status === "AUTO" ? undefined : correction?.status;
  const sunday = Temporal.PlainDate.from(date).dayOfWeek === 7;
  const status = manual ?? (tests !== null && tests > 0 ? "PRESENT" : sunday ? "CLOSED" : "UNCONFIRMED");
  const base = status === "PRESENT" ? dailyBase : status === "UNCONFIRMED" ? null : 0;
  const commission = status === "PRESENT"
    ? eligible === false ? 0
      : eligible === null || evidence?.shopCars == null ? null
        : Math.max(0, evidence.shopCars - 50) * 100
    : status === "UNCONFIRMED" ? null : 0;
  return {
    date, status, tests, base, commission,
    total: base === null || commission === null ? null : sumCents([base, commission]),
    source: manual === "PRESENT" ? "Recorded presence" : manual === "ABSENT" ? "Recorded absence"
      : status === "PRESENT" ? "Testing activity" : status === "CLOSED" ? "Sunday" : "Unconfirmed",
    correctionId: correction?.id ?? "",
    dailyRate: dailyBase,
    shopCars: evidence?.shopCars ?? null,
    eligible,
  };
}

export function presenceTotals(days: PresenceDay[]) {
  const total = (key: "base" | "commission" | "total") => {
    const known = days.flatMap((day) => day.status === "CLOSED" || day[key] === null ? [] : [day[key]]);
    return known.length ? sumCents(known)
      : days.length && days.every((day) => day.status === "CLOSED") ? 0 : null;
  };
  const base = total("base");
  const commission = total("commission");
  return {
    present: days.filter((day) => day.status === "PRESENT").length,
    absent: days.filter((day) => day.status === "ABSENT").length,
    unconfirmed: days.filter((day) => day.status === "UNCONFIRMED").length,
    base, commission,
    total: base === null && commission === null ? null : sumCents([base ?? 0, commission ?? 0]),
    complete: days.every((day) => day.total !== null),
  };
}
