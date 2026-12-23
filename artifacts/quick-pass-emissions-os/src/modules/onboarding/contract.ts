import { z } from "zod";
import { sections } from "@/modules/configuration/contract";

export const email = z.email().max(254).toLowerCase().endsWith("@example.test");
export const stationNumber = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^GA\d{6}$/);
export const mode = z.enum(["TRIAL", "DEMO"]);
const name = z.string().trim().min(1).max(100);
export const credential = z.strictObject({
  name,
  email,
  password: z.string().min(12).max(128),
  token: z.string().regex(/^[a-f0-9]{64}$/),
});
export const questions = {
  profile: sections.profile.extend({ email, logo: z.null().default(null) }),
  station: z.strictObject({ number: stationNumber, name }),
  hours: sections.hours,
  pricing: sections.pricing,
  team: z
    .strictObject({
      inspector: name.nullable(),
      contact: email.nullish(),
      manager: email.nullable(),
    })
    .refine(
      (r) => !!(r.inspector || r.manager) && (!r.contact || !!r.inspector),
    ),
  pay: sections.pay,
  billing: sections.billing,
  stock: sections.stock.extend({
    observed: z.int().min(0).max(1000000).nullable(),
  }),
  history: z.enum(["MANUAL", "LATER"]),
  gcaf: z.enum(["REQUEST_REVIEW", "OFFLINE"]),
};
export type Section = keyof typeof questions;
export const order = Object.keys(questions) as Section[];
export const step = z.enum(order);
export const optional = (s: Section) => s !== "profile" && s !== "station";
export type Answers = Partial<{
  [K in Section]: K extends "station"
    ? { name: string }
    : z.infer<(typeof questions)[K]> | null;
}>;
export const pointer = z.strictObject({
  id: z.uuid(),
  version: z.int().nonnegative(),
});
export const proof = z.string().min(6).max(64);
export const admission = z.strictObject({
  email,
  mode,
  purpose: z.enum(["REGISTER", "INVITE"]),
  code: proof,
});
export const extra = z.strictObject({
  request: z.uuid(),
  nonce: z.uuid(),
  code: proof,
});
export const decision = z.strictObject({
  claim: z.uuid(),
  number: stationNumber,
  approve: z.boolean(),
  evidence: z.uuid(),
  code: proof,
});
export const checkpoint = pointer.extend({ section: step, value: z.json() });
export const finish = pointer.extend({
  preview: z.string().regex(/^[a-f0-9]{64}$/),
  code: proof,
  confirm: z.literal(true),
});
export type Draft = {
  id: string;
  subject: string;
  business: string;
  source: string | null;
  source_revision: number | null;
  permit: string | null;
  mode: z.infer<typeof mode>;
  version: number;
  state: "SETUP" | "ACTIVE" | "EXPIRED";
  staff: string | null;
  invite_until: Date | null;
  confirmed: Date | null;
  scratch: { section?: Section; fields?: Record<string, string> };
  answers: Answers;
  expires: Date | null;
};

export function validate(section: Section, value: unknown) {
  return optional(section) && value === null
    ? null
    : questions[section].parse(value);
}
export function nextStep(answers: Answers): Section | "review" {
  return order.find((s) => !Object.hasOwn(answers, s)) ?? "review";
}
