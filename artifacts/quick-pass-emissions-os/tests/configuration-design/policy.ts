import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { addDays } from "@/lib/time";
import {
  BUSINESS_FEATURE_KEYS,
  type BusinessFeatureKey,
} from "@/modules/business-features/policy";
import { calculateInvoiceTotals } from "@/modules/finance/invoice-math";
import {
  formatInvoiceNumber,
  nextInvoiceSequence,
} from "@/modules/finance/invoice-number";
import {
  commissionCents,
  exactCents,
  presencePeriodAmounts,
} from "@/modules/payroll/calculations";
import { BRAND_THEMES } from "@/modules/setup/catalog";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const text = z.string().trim().min(1).max(150);
const cents = z.int().positive().max(2_000_000_000);
const count = z.int().min(0).max(100000);
const shift = z.tuple([time, time]).refine(([start, end]) => start < end);
const calendar = {
  // Monday first. Null is an explicit closure. Replace each array as a whole.
  hours: z.array(shift.nullable()).length(7),
  holidays: z.array(z.iso.date()).max(366),
};
const operational = { price: cents, reorder: count, ...calendar };
export const station = z.strictObject(operational).partial();
export const company = z.strictObject({
  ...operational,
  name: text,
  logo: z.uuid(),
  theme: z.enum(
    Object.keys(BRAND_THEMES) as [
      keyof typeof BRAND_THEMES,
      ...(keyof typeof BRAND_THEMES)[],
    ],
  ),
  contact: z.strictObject({
    address: text,
    email: z.email().endsWith(".test"),
    phone: text,
  }),
  pay: z.strictObject({ daily: cents, threshold: count, rate: cents }),
  billing: z.strictObject({
    prefix: z.string().regex(/^[A-Z0-9]{1,8}$/),
    net: z.int().min(0).max(365),
    taxBps: z.int().min(0).max(10000),
    unit: cents,
  }),
  // This only records intent. It cannot create an integration, run a job or send mail.
  digest: z.strictObject({ audience: z.enum(["owners", "off"]), at: time }),
  features: z
    .array(z.enum(BUSINESS_FEATURE_KEYS))
    .max(BUSINESS_FEATURE_KEYS.length)
    .refine((keys) => new Set(keys).size === keys.length),
});
export type Company = z.infer<typeof company>;
export const change = z.discriminatedUnion("level", [
  z.strictObject({ level: z.literal("business"), value: company }),
  z.strictObject({ level: z.literal("station"), value: station }),
]);
export const publishRequest = z.strictObject({
  expected: z.int().min(0),
  effective: z.iso.date(),
  change,
});
export const source = z
  .strictObject({
    day: z.iso.date(),
    paid: count,
    personal: count,
    dealerUnits: count.min(1),
  })
  .refine((v) => v.personal <= v.paid);
export function resolve(base: unknown, override: unknown) {
  return company.parse({ ...company.parse(base), ...station.parse(override) });
}
export function hoursOn(
  value: Pick<Company, "hours" | "holidays">,
  date: string,
) {
  const day = Temporal.PlainDate.from(date);
  return value.holidays.includes(date) ? null : value.hours[day.dayOfWeek - 1];
}
export function enabledFor(
  key: BusinessFeatureKey,
  requested: Company["features"],
  eligible: string[],
  ready: boolean,
  permitted: boolean,
) {
  return (
    ready && permitted && eligible.includes(key) && requested.includes(key)
  );
}

// Independent, synthetic source counts. One personal activity day and one
// separate dealer invoice. Neither represents a receipt or a posting.
export function example(
  v: Company,
  input: z.infer<typeof source>,
  issued: string[],
) {
  const { day, paid, personal, dealerUnits } = source.parse(input);
  const { prefix, net, taxBps, unit } = v.billing;
  const year = day.slice(0, 4);
  const commission = commissionCents(
    personal,
    v.pay.threshold,
    v.pay.rate,
    true,
  );
  const payroll = presencePeriodAmounts(
    { kind: "DAILY", amountCents: v.pay.daily },
    1,
    [commission],
  );
  return {
    version: 1,
    input,
    price: v.price,
    estimateCents: exactCents(BigInt(paid) * BigInt(v.price)),
    policy: v.pay,
    payroll,
    invoice: {
      issuer: { name: v.name, logo: v.logo, theme: v.theme, ...v.contact },
      terms: v.billing,
      number: formatInvoiceNumber(
        year,
        nextInvoiceSequence(year, issued, prefix),
        prefix,
      ),
      due: addDays(day, net),
      ...calculateInvoiceTotals(
        [{ quantity: dealerUnits, unitCents: unit }],
        taxBps,
      ),
    },
  };
}
