import {
  catalog,
  tier,
  type Catalog,
  type Tier,
  type Status,
} from "@/modules/subscription/policy";
import { requireAccess as check } from "@/modules/identity/boundary";

export type Contract = {
  business: string;
  activated: Date;
  locations: number;
  status: Status;
  tier: Tier;
  cadence: "monthly" | "annual";
  seats: number;
  book: Catalog;
  free: boolean;
  current: boolean;
  converted: boolean;
  matched: boolean;
};

// One accepted projection per business. No amount from a charge, a proration,
// the dealer ledger, usage or a pending order can enter the recurring rate.
export function snapshot(rows: Contract[]) {
  const distribution = tier.options.map((name) => ({ name, count: 0 }));
  const seen = new Set<string>();
  let arr = 0n,
    converted = 0,
    locations = 0,
    trials = 0,
    active = 0,
    failed = 0,
    canceled = 0,
    ending = 0,
    review = 0,
    promos = 0;
  const growth: { activated: Date; businesses: number; locations: number }[] =
    [];
  for (const r of [...rows].sort((a, b) => +a.activated - +b.activated)) {
    check(
      !seen.has(r.business) &&
        r.business.startsWith("trial-") &&
        Number.isInteger(r.seats) &&
        r.seats > 0 &&
        r.seats <= r.locations &&
        r.locations <= 100,
    );
    seen.add(r.business);
    locations += r.locations;
    growth.push({ activated: r.activated, businesses: seen.size, locations });
    if (r.converted) converted++;
    if (r.status === "trial" && r.current) trials++;
    if (r.status === "promo" && r.current) promos++;
    if (r.status === "failed") failed++;
    if (r.status === "canceled") canceled++;
    if (r.status === "ending") ending++;
    if (
      !r.matched ||
      (r.status === "paid" && (!r.converted || !r.current || r.free))
    )
      review++;
    if (r.status !== "paid" || r.free || !r.current || !r.converted) continue;
    const plan = catalog.parse(r.book).plans[tier.parse(r.tier)];
    check(r.cadence === "monthly" || r.cadence === "annual");
    const monthly = r.cadence === "monthly";
    const rate = monthly ? plan.extraMonthly : plan.extraAnnual;
    arr +=
      BigInt(plan[r.cadence] + Math.max(0, r.seats - plan.included) * rate) *
      (monthly ? 12n : 1n);
    distribution.find((d) => d.name === r.tier)!.count++;
    active++;
  }
  check(arr <= BigInt(Number.MAX_SAFE_INTEGER));
  return {
    arr: Number(arr),
    mrr: Number((arr + 6n) / 12n),
    active,
    locations,
    businesses: seen.size,
    converted,
    conversion: seen.size
      ? Math.round((1000 * converted) / seen.size) / 10
      : null,
    distribution,
    growth,
    failed,
    canceled,
    ending,
    trials,
    promos,
    review,
  };
}

export type Signals = {
  failures: number;
  blocked: number;
  drift: number;
  backlog: number;
  connections: number;
  uncertain: number;
  issues: number;
  running: number;
  waiting: number;
  steps: number;
  total: number;
  delayed: number;
  setup: number;
  pending: number;
};
export type Probe = {
  at: number;
  app: boolean;
  db: boolean;
  mailFailures: number;
  workerLagSeconds: number;
  storageMiB: number;
  priorMiB: number;
  cpu: number;
};
export function monitoring(
  s: Signals,
  review: number,
  sample: Probe | undefined,
  now = Date.now(),
) {
  const p =
    sample && sample.at <= now && now - sample.at < 300000 ? sample : undefined;
  const item = (
    name: string,
    value: string,
    bad: boolean | undefined,
    next: string,
  ) => ({
    name,
    value,
    status: bad === undefined ? "Unknown" : bad ? "Review" : "Healthy",
    next,
  });
  return [
    item(
      "Subscription sync",
      s.backlog + " pending · " + review + " to reconcile",
      s.backlog + review > 0,
      "Compare processor state with the last accepted agreement.",
    ),
    item(
      "GCAF",
      s.connections
        ? s.uncertain + " of " + s.connections + " inactive"
        : "No connections",
      s.connections ? s.uncertain > 0 : undefined,
      "Check provider authorization before retrying.",
    ),
    item(
      "Imports",
      s.steps + " / " + s.total + " steps · " + s.issues + " flagged",
      s.total ? s.issues > 0 : undefined,
      "Review stalled windows before resuming.",
    ),
    item(
      "Workers",
      s.running +
        " running · " +
        s.waiting +
        " queued" +
        (p ? " · " + p.workerLagSeconds + "s lag" : ""),
      p && p.workerLagSeconds > 60,
      "Check the oldest lease and queue depth.",
    ),
    item(
      "Automations",
      s.failures +
        " failed or missed in 24h · " +
        s.blocked +
        " failed jobs · " +
        s.delayed +
        " delayed schedules",
      s.failures + s.blocked + s.delayed > 0,
      "Inspect schedule permissions and retry times.",
    ),
    item(
      "Email delivery",
      p ? p.mailFailures + " failed" : "Missing probe",
      p && p.mailFailures > 0,
      "Inspect delivery counters before resending.",
    ),
    item(
      "Application",
      p ? (p.app ? "Available" : "Unavailable") : "Missing probe",
      p && !p.app,
      "Check the last successful readiness probe.",
    ),
    item(
      "Database",
      p ? (p.db ? "Available" : "Unavailable") : "Missing probe",
      p && !p.db,
      "Check connection capacity and replica lag.",
    ),
    item(
      "CPU utilization",
      p ? p.cpu + "%" : "Missing probe",
      p && p.cpu >= 85,
      "Check worker concurrency and load.",
    ),
    item(
      "Private storage",
      p
        ? p.storageMiB +
            " MiB · " +
            (p.storageMiB >= p.priorMiB ? "+" : "") +
            (p.storageMiB - p.priorMiB) +
            " MiB / day"
        : "Missing probe",
      p && p.storageMiB > p.priorMiB * 1.25,
      "Check growth against the storage budget.",
    ),
  ];
}
