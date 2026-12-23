// Pure pricing and access decisions. All prices are synthetic US cents.
import { z } from "zod";
import { BUSINESS_FEATURE_KEYS } from "@/modules/configuration/features";
import { requireAccess as check } from "@/modules/identity/boundary";

export const tier = z.enum(["Essentials", "Professional", "Multi-location"]);
export type Tier = z.infer<typeof tier>;
const cents = z.int().positive().max(10000000);
const price = z.strictObject({
  monthly: cents,
  annual: cents,
  included: z.int().min(1).max(100),
  extraMonthly: cents,
  extraAnnual: cents,
  features: z.array(z.enum(BUSINESS_FEATURE_KEYS)),
  advanced: z.boolean(),
  consolidated: z.boolean(),
});
export const catalog = z.strictObject({
  version: z.string().min(1),
  currency: z.literal("usd"),
  graceDays: z.int().min(0).max(30),
  archiveDays: z.int().min(1).max(365),
  plans: z.record(tier, price),
});
const base = ["employeeManagement", "inspectorCertification"];
const pro = [
  ...base,
  "payrollTracking",
  "commissions",
  "dealershipBilling",
  "dailyOwnerEmail",
];
export const audit = catalog.parse({
  version: "audit-1",
  currency: "usd",
  graceDays: 7,
  archiveDays: 30,
  plans: {
    Essentials: {
      monthly: 6900,
      annual: 69000,
      included: 1,
      extraMonthly: 4900,
      extraAnnual: 49000,
      features: base,
      advanced: false,
      consolidated: false,
    },
    Professional: {
      monthly: 11900,
      annual: 119000,
      included: 1,
      extraMonthly: 6900,
      extraAnnual: 69000,
      features: pro,
      advanced: true,
      consolidated: false,
    },
    "Multi-location": {
      monthly: 19900,
      annual: 199000,
      included: 2,
      extraMonthly: 6900,
      extraAnnual: 69000,
      features: pro,
      advanced: true,
      consolidated: true,
    },
  },
});
export type Catalog = z.infer<typeof catalog>;
export const selection = z.strictObject({
  tier,
  interval: z.enum(["monthly", "annual"]),
  sites: z
    .array(z.string().min(1).max(100))
    .min(1)
    .max(100)
    .refine((s) => new Set(s).size === s.length)
    .transform((s) => s.sort()),
});
export type Selection = z.infer<typeof selection>;
export const action = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("choose"), selection }),
  z.strictObject({ kind: z.literal("cancel") }),
  z.strictObject({ kind: z.literal("resume") }),
]);
export type Action = z.infer<typeof action>;
export const day = 86400000;
export function total(book: Catalog, s: Selection) {
  const p = book.plans[s.tier];
  const extras = Math.max(0, s.sites.length - p.included);
  const rate = s.interval === "annual" ? p.extraAnnual : p.extraMonthly;
  return {
    base: p[s.interval],
    extras,
    rate,
    cents: p[s.interval] + rate * extras,
  };
}

// Provider periods are UTC instants. Preserve the original billing anchor
// through February and other shorter months. Operational dates stay Eastern.
export function nextPeriod(
  start: number,
  interval: Selection["interval"],
  anchor = new Date(start).getUTCDate(),
) {
  const end = new Date(start);
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + (interval === "monthly" ? 1 : 12));
  const last = new Date(end);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  end.setUTCDate(Math.min(anchor, last.getUTCDate()));
  return end.getTime();
}
export type Status =
  "trial" | "promo" | "paid" | "ending" | "failed" | "canceled";
export type State = {
  revision: number;
  status: Status;
  current: Selection;
  start: number;
  end: number;
  anchor: number;
  free?: boolean;
  dunningClosed?: boolean;
  pending: Selection | null;
  subscription: string | null;
  // The last approved order and any paid invoice backing the snapshot.
  order: string | null;
  invoice: string | null;
};
export function cutoff(book: Catalog, s: State) {
  return (
    s.end +
    ((s.status === "failed" || s.dunningClosed) && !s.free
      ? book.graceDays * day
      : 0)
  );
}
export function access(book: Catalog, s: State, now: number) {
  const until = cutoff(book, s);
  if (now >= until || s.status === "canceled")
    return now < until + book.archiveDays * day ? "archive" : "closed";
  return s.status === "failed" ? "grace" : s.status;
}
export type Quote = {
  change: "start" | "upgrade" | "next" | "cancel" | "resume";
  nowCents: number;
  nextCents: number;
  starts: number;
  promoDays: number;
  version: string;
};
export function priceChange(
  book: Catalog,
  s: State,
  a: Action,
  now: number,
  promoDays: number,
): Quote {
  check(Number.isSafeInteger(promoDays) && promoDays >= 0 && promoDays <= 90);
  const before = total(book, s.current).cents;
  const common = { version: book.version, promoDays: 0 };
  if (a.kind === "cancel" || a.kind === "resume") {
    check(
      now < s.end &&
        (a.kind === "resume"
          ? s.status === "ending"
          : ["promo", "paid"].includes(s.status)),
    );
    return {
      ...common,
      change: a.kind,
      nowCents: 0,
      nextCents: a.kind === "cancel" ? 0 : before,
      starts: s.end,
    };
  }
  const next = a.selection;
  const amount = total(book, next).cents;
  if (s.status === "trial" || s.status === "canceled") {
    const offer = s.status === "trial" ? promoDays : 0;
    return {
      ...common,
      change: "start",
      nowCents: offer ? 0 : amount,
      nextCents: amount,
      starts: now,
      promoDays: offer,
    };
  }
  check(s.status === "paid" && now >= s.start && now < s.end && !s.pending);
  const rank = (t: Tier) => tier.options.indexOf(t);
  const previous = s.current;
  check(
    JSON.stringify(selection.parse(previous)) !==
      JSON.stringify(selection.parse(next)),
  );
  const defer =
    previous.interval !== next.interval ||
    rank(next.tier) < rank(previous.tier) ||
    previous.sites.some((id) => !next.sites.includes(id)) ||
    amount < before;
  if (defer)
    return {
      ...common,
      change: "next",
      nowCents: 0,
      nextCents: amount,
      starts: s.end,
    };
  const d = BigInt(s.end - s.start);
  const prorated = Number(
    (BigInt(amount - before) * BigInt(s.end - now) + d / 2n) / d,
  );
  return {
    ...common,
    change: "upgrade",
    nowCents: prorated,
    nextCents: amount,
    starts: now,
  };
}
