import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { addDays, businessDate, dueInstant, TIMEZONE } from "@/lib/time";

export const stageNames = ["UPCOMING", "DUE", "FIRST", "SECOND", "URGENT", "FINAL"] as const;
export type StageName = (typeof stageNames)[number];

export const stageLabels: Record<StageName, string> = {
  UPCOMING: "Upcoming payment reminder",
  DUE: "Payment due notice",
  FIRST: "First overdue notice",
  SECOND: "Second overdue notice",
  URGENT: "Urgent payment notice",
  FINAL: "Final payment notice",
};

const stageText = [
  "This is a friendly reminder that payment is coming due. Please arrange payment by the due date shown below.",
  "Payment is due today. Please arrange payment of the remaining balance.",
  "Payment is past due. Please remit the remaining balance promptly. If payment has already been sent, please reply with the payment details.",
  "This is a second notice for your past-due balance. Please arrange payment or contact us with an expected payment date.",
  "Your balance requires prompt attention. Please arrange payment or contact us to discuss resolving the account.",
  "This is our final payment notice for the past-due balance. Please arrange payment promptly or contact us for assistance.",
];
export const defaultStages = stageNames.map((name, index) => ({
  name,
  enabled: true,
  days: [-3, 0, 1, 7, 14, 30][index],
  wording: stageText[index],
}));

export const notificationKinds = [
  "OVERDUE",
  "DELINQUENT",
  "HOLD",
  "PROMISE",
  "EMAIL_FAILED",
  "LIMIT",
  "LARGE_BALANCE",
] as const;
export type NotificationKind = (typeof notificationKinds)[number];

const zone = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      // Whole-hour dispatch has no minute-specific trigger, including for time zones with offsets.
      return /^[A-Za-z]/.test(value);
    } catch {
      return false;
    }
  }, "Enter a supported time zone, such as America/New_York.");
export const policySchema = z
  .object({
    timeZone: zone.default(TIMEZONE),
    hour: z.number().int().min(0).max(23).default(9),
    stages: z
      .array(
        z.object({
          name: z.enum(stageNames),
          enabled: z.boolean(),
          days: z.number().int().min(-90).max(365),
          wording: z.string().trim().min(1).max(2000),
        }),
      )
      .length(6)
      .refine(
        (stages) =>
          stages.every(
            (stage, index) =>
              stage.name === stageNames[index] &&
              (index === 0 ? stage.days < 0 : index === 1 ? stage.days === 0 : stage.days > 0) &&
              (index === 0 || stages[index - 1].days < stage.days),
          ),
        "Use distinct stages in order, with an upcoming stage before the due date, a day-zero notice, and later overdue stages.",
      )
      .default(defaultStages),
    consolidate: z.boolean().default(true),
    delinquentDays: z.number().int().min(2).max(365).default(14),
    holdDays: z.number().int().min(2).max(730).default(30),
    holdBalanceCents: z.number().int().min(1).max(2_000_000_000).nullable().default(null),
    automaticHold: z.boolean().default(false),
    requireApproval: z.boolean().default(false),
    restoreAutomaticHold: z.boolean().default(true),
    enforceLimit: z.boolean().default(false),
    warnPercent: z.number().int().min(1).max(100).default(80),
    notices: z.array(z.enum(notificationKinds)).max(notificationKinds.length).default([]),
    recipients: z.array(z.string().min(1).max(70)).max(25).default([]),
    largeBalanceCents: z.number().int().min(1).max(2_000_000_000).default(50_000),
    weekly: z.boolean().default(false),
    weeklyDay: z.number().int().min(1).max(7).default(1),
    paymentInstructions: z.string().trim().max(2500).default(""),
  })
  .refine(
    (policy) => policy.holdDays >= policy.delinquentDays,
    "Credit hold days must be on or after the delinquency threshold.",
  );

export type CollectionPolicy = z.infer<typeof policySchema>;
export const defaultPolicy = policySchema.parse({});
export type Standing = "GOOD" | "PAST_DUE" | "DELINQUENT" | "HOLD";
export const standingLabels: Record<Standing, string> = {
  GOOD: "Good standing",
  PAST_DUE: "Past due",
  DELINQUENT: "Delinquent",
  HOLD: "Credit hold",
};
export const ageLabels = [
  "Current",
  "1–7 days",
  "8–14 days",
  "15–30 days",
  "31–60 days",
  "Over 60 days",
] as const;
export const agingIndex = (days: number) =>
  days <= 0 ? 0 : days <= 7 ? 1 : days <= 14 ? 2 : days <= 30 ? 3 : days <= 60 ? 4 : 5;
export const signedDays = (from: string, to: string) =>
  Temporal.PlainDate.from(from).until(Temporal.PlainDate.from(to)).days;
export const localHour = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

export function accountStanding(
  policy: CollectionPolicy,
  account: { manualHold: boolean; standing: string } | null,
  oldestDays: number,
  outstandingCents: number,
): Standing {
  if (
    account?.manualHold ||
    (policy.automaticHold &&
      (oldestDays >= policy.holdDays ||
        (policy.holdBalanceCents !== null && outstandingCents >= policy.holdBalanceCents) ||
        (!policy.restoreAutomaticHold && account?.standing === "HOLD")))
  )
    return "HOLD";
  if (oldestDays >= policy.delinquentDays) return "DELINQUENT";
  return oldestDays > 0 ? "PAST_DUE" : "GOOD";
}

export type StageReceipt = { invoiceId: string; dueDate: string; name: StageName; days: number };

export function currentStage(
  policy: CollectionPolicy,
  dueDate: string,
  today: string,
  enabledAt: Date,
) {
  const age = signedDays(dueDate, today);
  const current = policy.stages.findLast((stage) => stage.enabled && stage.days <= age);
  if (!current) return null;
  // Require the newest eligible stage itself to fall on or after activation.
  return dueInstant(addDays(dueDate, current.days), localHour(policy.hour), policy.timeZone) >=
    enabledAt
    ? current
    : null;
}

export function nextStageDate(
  policy: CollectionPolicy,
  dueDate: string,
  now: Date,
  enabledAt: Date,
  lastDays?: number,
) {
  const today = businessDate(now, policy.timeZone);
  for (const stage of policy.stages) {
    if (!stage.enabled || (lastDays !== undefined && stage.days <= lastDays)) continue;
    const target = addDays(dueDate, stage.days);
    const date = target < today ? today : target;
    const instant = dueInstant(date, localHour(policy.hour), policy.timeZone);
    if (instant >= now && dueInstant(target, localHour(policy.hour), policy.timeZone) >= enabledAt)
      return instant;
  }
  return null;
}

export function automationHourReached(policy: CollectionPolicy, today: string, now: Date) {
  return now >= dueInstant(today, localHour(policy.hour), policy.timeZone);
}

export function collectionPaused(
  account: { paused: boolean; promisedDate: string | null; pauseUntilPromise: boolean } | null,
  today: string,
) {
  return Boolean(
    account?.paused ||
    (account?.pauseUntilPromise && account.promisedDate && today < account.promisedDate),
  );
}
