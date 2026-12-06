import { Temporal } from "@js-temporal/polyfill";
import { businessDate, dueInstant } from "@/lib/time";
import type { DashboardData } from "../station/dashboard-types";

export const LOW_VOLUME_PAID_TEST_THRESHOLD = 50;

export function lowVolumeWindow(
  now: Date,
  setting: { configured: boolean; operatingDays: number[] } | null,
  closed: boolean,
) {
  const date = businessDate(now);
  const due = dueInstant(date, "14:00");
  return {
    date,
    eligible:
      !!setting?.configured &&
      setting.operatingDays.includes(Temporal.PlainDate.from(date).dayOfWeek) &&
      !closed &&
      now >= due &&
      now.getTime() < due.getTime() + 15 * 60_000,
  };
}

export function lowVolumeCount(data: DashboardData, now: Date, testPriceCents = 2000) {
  const date = businessDate(now);
  const retrieved = data.current ? Date.parse(data.current.retrievedAt) : NaN;
  if (
    data.query.start !== date ||
    data.query.end !== date ||
    data.query.employee ||
    data.current?.date !== date ||
    !Number.isFinite(retrieved) ||
    retrieved < dueInstant(date, "14:00").getTime() ||
    retrieved > now.getTime() ||
    now.getTime() - retrieved > 5 * 60_000 ||
    data.missingDates.includes(date) ||
    data.staleDates.includes(date) ||
    data.retestMissingDates.length ||
    data.knownIncompleteDates?.length ||
    data.reportIssues?.length ||
    data.summary.cars === null ||
    data.summary.coveredDays !== 1
  )
    return null;
  // Performance's revenue excludes aborts and free retests.
  const paid = data.summary.revenueCents;
  if (
    !Number.isSafeInteger(testPriceCents) ||
    testPriceCents <= 0 ||
    paid === null ||
    paid < 0 ||
    paid % testPriceCents !== 0
  )
    return null;
  return paid / testPriceCents;
}

export type StaffingRecommendation = "REVIEW_COVERAGE" | "CONSIDER_EARLY_DEPARTURE";

export function lowVolumeMessage(
  count: number,
  checkedAt: Date,
  employeeName: string,
  recommendation: StaffingRecommendation = "REVIEW_COVERAGE",
) {
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
  }).format(checkedAt);
  const nextStep =
    recommendation === "CONSIDER_EARLY_DEPARTURE"
      ? `Consider sending ${employeeName} home to reduce employee costs.`
      : `Review coverage for ${employeeName} under this business’s staffing policy.`;
  return `${count} paid tests through 2:00 PM Eastern (checked ${time}). ${nextStep}`;
}
