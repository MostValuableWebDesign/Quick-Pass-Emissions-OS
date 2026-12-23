import { z } from "zod";
import { BUSINESS_FEATURE_KEYS } from "./features";
import { BRAND_THEMES } from "../setup/catalog";

const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const days = z
  .array(z.int().min(1).max(7))
  .min(1)
  .max(7)
  .refine((v) => new Set(v).size === v.length);
const price = z.int().min(1).max(1000000);
const text = z.string().trim().min(1).max(160);
const count = z.int().min(0).max(100000);
const box = z.email().toLowerCase().endsWith(".test").max(254);
const terms = {
  unitCents: price,
  termsDays: z.int().min(0).max(365),
  taxBps: z.int().min(0).max(10000),
};
export const logoBytes = 160 * 64 * 4;
export const sections = {
  profile: z.strictObject({
    name: text,
    address: text,
    phone: z.string().regex(/^[+() 0-9.-]{7,32}$/),
    email: z.email().max(254),
    theme: z.enum(Object.keys(BRAND_THEMES) as (keyof typeof BRAND_THEMES)[]),
    // Only a fixed-size RGBA raster. Never accept markup, file paths or remote URLs.
    logo: z
      .base64()
      .length(4 * Math.ceil(logoBytes / 3))
      .nullable(),
  }),
  pricing: z.strictObject({ priceCents: price }),
  hours: z.strictObject({
    week: z
      .array(
        z
          .tuple([clock, clock])
          .refine(([a, b]) => a < b)
          .nullable(),
      )
      .length(7),
    holidays: z
      .array(z.iso.date())
      .max(366)
      .refine((v) => new Set(v).size === v.length),
  }),
  billing: z.strictObject({
    ...terms,
    prefix: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{1,8}$/),
  }),
  dealer: z.strictObject(terms),
  pay: z
    .strictObject({
      kind: z.enum(["DAILY", "WEEKLY", "HOURLY"]),
      amountCents: price,
      scheduledDaysPerWeek: z.int().min(1).max(7).nullable(),
      scheduledMinutesPerDay: z.int().min(1).max(1440).nullable(),
      eligible: z.boolean(),
      threshold: count,
      rateCents: count,
      volumeThreshold: count.nullable(),
      volumeIncreaseCents: count.nullable(),
    })
    .refine(
      (v) =>
        (v.kind !== "WEEKLY" || v.scheduledDaysPerWeek !== null) &&
        (v.kind !== "HOURLY" || v.scheduledMinutesPerDay !== null) &&
        (v.volumeThreshold === null
          ? v.volumeIncreaseCents === null
          : v.volumeThreshold >= v.threshold && v.volumeIncreaseCents !== null),
    ),
  assignment: z.strictObject({ assigned: z.boolean() }),
  stock: z.strictObject({
    minimumOrder: z.int().min(300).max(1000000),
    reorderPoint: z.int().min(0).max(1000000),
    leadDays: z.int().min(0).max(365),
    windowDays: z.int().min(7).max(90),
  }),
  digest: z.discriminatedUnion("enabled", [
    z.strictObject({ enabled: z.literal(false) }),
    z.strictObject({
      enabled: z.literal(true),
      sender: box,
      recipient: box,
      at: clock,
      days,
    }),
  ]),
  features: z.record(z.enum(BUSINESS_FEATURE_KEYS), z.boolean()),
};
export type Section = keyof typeof sections;
export type Values = { [K in Section]: z.infer<(typeof sections)[K]> };
export const stationSections: Section[] = [
  "hours",
  "pricing",
  "stock",
  "digest",
  "assignment",
];
export const choice = z.strictObject({
  section: z.enum(Object.keys(sections) as Section[]),
  level: z.enum(["business", "station"]),
  target: z.string().trim().max(128).default(""),
  effectiveDate: z.iso.date(),
  reason: z.string().trim().min(1).max(500),
  expected: z.int().nonnegative(),
  requestId: z.uuid(),
  settings: z.record(z.string(), z.unknown()),
  confirmManagedTerms: z.boolean().default(false),
});
export type Change = z.infer<typeof choice>;
export type Edition = {
  id: string;
  stationId: string | null;
  section: Section;
  target: string;
  effectiveDate: string;
  revision: number;
  settings: Record<string, unknown>;
  memberId: string;
  reason: string;
  createdAt: Date;
};
export type Grant = {
  kind: string;
  binding: string;
  enabled: boolean;
  revision: number;
  expiresAt: Date | null;
};
export function allowed(
  grants: Grant[],
  kind: string,
  binding: string,
  now = new Date(),
) {
  const latest = grants.find((g) => g.kind === kind && g.binding === binding);
  return !!latest?.enabled && (!latest.expiresAt || latest.expiresAt > now);
}
export function effective<K extends Section>(
  rows: Edition[],
  section: K,
  stationId: string | null,
  day: string,
  target = "",
) {
  const local = rows.find(
    (r) =>
      r.stationId === stationId &&
      r.section === section &&
      r.target === target &&
      r.effectiveDate <= day,
  );
  const row =
    local && local.settings.inherit !== true
      ? local
      : rows.find(
          (r) =>
            !r.stationId &&
            r.section === section &&
            r.target === target &&
            r.effectiveDate <= day,
        );
  if (!row) return null;
  return { row, value: sections[section].parse(row.settings) as Values[K] };
}
