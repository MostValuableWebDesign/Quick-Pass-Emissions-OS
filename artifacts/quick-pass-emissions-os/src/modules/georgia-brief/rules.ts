import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { addDays, businessDate, dueInstant, TIMEZONE } from "@/lib/time";
import { dateString } from "@/lib/validation";

export const briefPath = "/emissions/georgia-weekly-brief";
export const briefStatusPath = briefPath + "/status";
// Retain the existing workspace row identity and archive cutoff. This row is
// a visibility preference only, with no due time or executable release job.
export const briefVisibilityKind = "BRIEF_DELIVERY";
export const monday = dateString.pipe(
  z.string().refine((date) => Temporal.PlainDate.from(date).dayOfWeek === 1),
);

export function dueEdition(now: Date, timing = { weekday: 1, time: "08:00" }) {
  const day = businessDate(now);
  const week = addDays(day, 1 - Temporal.PlainDate.from(day).dayOfWeek);
  return now >= dueInstant(addDays(week, timing.weekday - 1), timing.time) ? week : null;
}

export type Coverage = { coverageStart: string; coverageEnd: string };

export function coverageFor(week: string, now: Date, previousEnd?: string): Coverage {
  // Revisit the last covered date. Sources often publish a calendar date without a time.
  return { coverageStart: previousEnd ?? addDays(week, -7), coverageEnd: businessDate(now) };
}

export function publicDate(date: string | Date) {
  if (typeof date === "string")
    return Temporal.PlainDate.from(date).toLocaleString("en-US", { dateStyle: "medium" });
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: TIMEZONE }).format(date);
}

export const briefTopics = {
  STATION: "Station licensing & renewals",
  INSPECTOR: "Inspector licensing & renewals",
  TRAINING: "Training & industry events",
  PROCEDURES: "Inspection procedures",
  CERTIFICATES: "Certificate ordering",
  PRICING: "Pricing rules",
  PORTAL: "Portal & analyzer notices",
  KIOSK: "Tag renewal kiosk only",
} as const;

export const briefPriorities = {
  DEADLINE: "Urgent deadline",
  OPERATIONS: "Operational change",
  INFORMATION: "Program update",
} as const;

const allowedGeorgiaDomains = ["georgia.gov", "ga.gov", "state.ga.us", "cleanairforce.com"];

export function officialUrl(value: string, automated = false) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    const host = url.hostname;
    return (
      allowedGeorgiaDomains.some((domain) => host === domain || host.endsWith("." + domain)) ||
      host === "cleanairforce.squarespace.com" ||
      (host === "static1.squarespace.com" &&
        url.pathname.startsWith("/static/6269ac61c64ade553d4aceed/")) ||
      (!automated && (host.endsWith(".gov") || host === "static1.squarespace.com"))
    );
  } catch {
    return false;
  }
}

const fetchable = z
  .string()
  .max(900)
  .refine((link) => officialUrl(link, true), "Use an official HTTPS URL.");
export const sourceSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,35}$/),
  name: z.string().trim().min(1).max(90),
  url: fetchable,
  expectedHeading: z.string().trim().min(3).max(120),
  kind: z
    .enum(["NOTICES", "RESOURCES", "RULES", "DOR_NEWS", "KIOSK_PAGE", "PAGE"])
    .default("NOTICES"),
  fallback: z
    .object({ url: fetchable, expectedHeading: z.string().trim().min(3).max(120) })
    .optional(),
});
export type BriefSource = z.infer<typeof sourceSchema>;

export const documentSnapshotSchema = z.object({
  url: fetchable,
  fingerprint: z.string(),
  sections: z.array(z.string()),
});
export type DocumentSnapshot = z.infer<typeof documentSnapshotSchema>;

export const sourceCheckSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string().refine((link) => officialUrl(link)),
  state: z.enum(["COMPLETE", "FAILED"]),
  checkedUrl: fetchable.optional(),
  documentCount: z.number().int().nonnegative().optional(),
  documents: z.array(documentSnapshotSchema).optional(),
  diagnostic: z.string().optional(),
});
export type SourceCheck = z.infer<typeof sourceCheckSchema>;

export const briefItemSchema = z.object({
  id: z.uuid(),
  headline: z.string().trim().min(1).max(120),
  summary: z.string().trim().min(1).max(550),
  audience: z.string().trim().min(1).max(130),
  sourceUrl: z
    .string()
    .trim()
    .max(900)
    .refine((link) => officialUrl(link), "Enter a direct official HTTPS link."),
  sourceDate: dateString.or(z.literal("")),
  effectiveDate: dateString.or(z.literal("")),
  deadline: dateString.or(z.literal("")).default(""),
  eventDate: dateString.or(z.literal("")).optional(),
  action: z.string().trim().max(260),
  topic: z.enum([
    "STATION",
    "INSPECTOR",
    "TRAINING",
    "PROCEDURES",
    "CERTIFICATES",
    "PRICING",
    "PORTAL",
    "KIOSK",
  ]),
  priority: z.enum(["DEADLINE", "OPERATIONS", "INFORMATION"]),
  evidenceKey: z.string().optional(),
});
export type BriefItem = z.infer<typeof briefItemSchema>;

const rank = { DEADLINE: 0, OPERATIONS: 1, INFORMATION: 2 };
export function orderedItems(items: BriefItem[]) {
  return [...items].sort(
    (a, b) =>
      rank[a.priority] - rank[b.priority] ||
      (a.deadline || a.effectiveDate || a.eventDate || "9999").localeCompare(
        b.deadline || b.effectiveDate || b.eventDate || "9999",
      ) ||
      a.headline.localeCompare(b.headline),
  );
}
