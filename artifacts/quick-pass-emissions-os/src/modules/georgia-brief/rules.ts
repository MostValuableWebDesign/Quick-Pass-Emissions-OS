import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { addDays, businessDate, dueInstant, TIMEZONE } from "@/lib/time";
import { dateString } from "@/lib/validation";

export const briefPath = "/emissions/georgia-weekly-brief";
export const editorialPath = briefPath + "/editor";

export const monday = dateString.pipe(
  z.string().refine((date) => Temporal.PlainDate.from(date).dayOfWeek === 1),
);

export function dueEdition(now: Date) {
  const day = businessDate(now);
  const week = addDays(day, 1 - Temporal.PlainDate.from(day).dayOfWeek);
  return now >= dueInstant(week, "08:00") ? week : null;
}

export function coverageFor(week: string, previousEnd?: string) {
  return {
    coverageStart: addDays(previousEnd ?? addDays(week, -8), 1),
    coverageEnd: addDays(week, -1),
  };
}

export function publicDate(date: string | Date) {
  if (typeof date === "string")
    return Temporal.PlainDate.from(date).toLocaleString("en-US", { dateStyle: "medium" });
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: TIMEZONE }).format(date);
}

export const briefTopics = {
  STATION: "Station licensing & renewals",
  INSPECTOR: "Inspector licensing & renewals",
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
      (!automated && (host.endsWith(".gov") || host === "cleanairforce.squarespace.com"))
    );
  } catch {
    return false;
  }
}

export const sourceSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{1,35}$/),
    name: z.string().trim().min(1).max(90),
    url: z.string().max(1000),
    mode: z.enum(["AUTO", "MANUAL"]),
    expectedHeading: z.string().trim().min(3).max(120).optional(),
  })
  .refine((source) => officialUrl(source.url, source.mode === "AUTO"), "Use an official HTTPS URL.")
  .refine(
    (source) => source.mode === "MANUAL" || !!source.expectedHeading,
    "Set the expected heading for an automatic check.",
  );

export type BriefSource = z.infer<typeof sourceSchema>;

export const sourceCheckSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string().refine((url) => officialUrl(url)),
  state: z.enum(["BASELINE", "CHANGED", "UNCHANGED", "MANUAL", "FAILED"]),
  fingerprint: z.string().nullable(),
  noticeLinks: z
    .array(
      z.object({
        title: z.string(),
        url: z.string().refine((url) => officialUrl(url)),
        listedDate: dateString,
      }),
    )
    .default([]),
  diagnostic: z.string().optional(),
  reviewedAt: z.string().optional(),
  evidence: z.string().optional(),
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
    .refine((url) => officialUrl(url), "Enter a direct official HTTPS link."),
  sourceDate: dateString.or(z.literal("")),
  effectiveDate: dateString.or(z.literal("")),
  deadline: dateString.or(z.literal("")).default(""),
  action: z.string().trim().max(260),
  topic: z.enum([
    "STATION",
    "INSPECTOR",
    "PROCEDURES",
    "CERTIFICATES",
    "PRICING",
    "PORTAL",
    "KIOSK",
  ]),
  priority: z.enum(["DEADLINE", "OPERATIONS", "INFORMATION"]),
});
export type BriefItem = z.infer<typeof briefItemSchema>;

const rank = { DEADLINE: 0, OPERATIONS: 1, INFORMATION: 2 };
export function orderedItems(items: BriefItem[]) {
  return [...items].sort(
    (a, b) =>
      rank[a.priority] - rank[b.priority] ||
      (a.deadline || a.effectiveDate || "9999").localeCompare(
        b.deadline || b.effectiveDate || "9999",
      ) ||
      a.headline.localeCompare(b.headline),
  );
}
