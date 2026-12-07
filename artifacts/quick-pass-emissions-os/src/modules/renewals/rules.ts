import { Temporal } from "@js-temporal/polyfill";

export type RenewalDateStatus = "EXPIRED" | "DUE_SOON" | "CURRENT" | "MISSING" | "NEEDS_REVIEW";

export type GeorgiaRenewalDateStatus =
  | RenewalDateStatus
  | "FILING_DEADLINE_APPROACHING"
  | "FILING_DEADLINE_PASSED"
  | "APPLICATION_SUBMITTED";

export const GEORGIA_FILING_LEAD_DAYS = 30;
export const GEORGIA_DEFAULT_WARNING_DAYS = 60;

export function daysUntil(expiration: string | null, today: string): number | null {
  if (!expiration) return null;
  try {
    return Temporal.PlainDate.from(today).until(Temporal.PlainDate.from(expiration)).days;
  } catch {
    return null;
  }
}

export function filingDeadline(expiration: string | null, isGeorgia: boolean): string | null {
  if (!expiration || !isGeorgia) return null;
  try {
    return Temporal.PlainDate.from(expiration)
      .subtract({ days: GEORGIA_FILING_LEAD_DAYS })
      .toString();
  } catch {
    return null;
  }
}

export function renewalWarningDays(isGeorgia: boolean, configuredAdvanceDays: number | null) {
  if (!isGeorgia) return configuredAdvanceDays ?? 30;
  return Math.max(
    GEORGIA_FILING_LEAD_DAYS,
    configuredAdvanceDays ?? GEORGIA_DEFAULT_WARNING_DAYS,
  );
}

export function renewalDateStatus(
  expiration: string | null,
  today: string,
  advanceDays: number,
  options: { isGeorgia?: boolean; applicationSubmittedOn?: string | null } = {},
): GeorgiaRenewalDateStatus {
  if (!expiration) return "MISSING";
  const remaining = daysUntil(expiration, today);
  if (remaining === null) return "NEEDS_REVIEW";
  if (remaining < 0) return "EXPIRED";
  if (options.isGeorgia) {
    const deadline = filingDeadline(expiration, true);
    if (!deadline) return "NEEDS_REVIEW";
    const deadlineRemaining = daysUntil(deadline, today);
    if (deadlineRemaining === null) return "NEEDS_REVIEW";
    if (options.applicationSubmittedOn) {
      const submissionIsFuture = daysUntil(today, options.applicationSubmittedOn);
      if (submissionIsFuture === null || submissionIsFuture > 0) return "NEEDS_REVIEW";
      return "APPLICATION_SUBMITTED";
    }
    if (deadlineRemaining < 0) return "FILING_DEADLINE_PASSED";
    if (remaining <= advanceDays) return "FILING_DEADLINE_APPROACHING";
    return "CURRENT";
  }
  if (remaining <= advanceDays) return "DUE_SOON";
  return "CURRENT";
}

export function renewalDateStatusLabel(
  status: GeorgiaRenewalDateStatus,
  daysRemaining: number | null,
): string {
  if (status === "EXPIRED")
    return daysRemaining === -1
      ? "Expired yesterday"
      : `Expired ${Math.abs(daysRemaining!)} days ago`;
  if (status === "DUE_SOON") {
    if (daysRemaining === 0) return "Expires today";
    if (daysRemaining === 1) return "Expires tomorrow";
    return `Expires in ${daysRemaining} days`;
  }
  if (status === "FILING_DEADLINE_APPROACHING") return "Filing deadline approaching";
  if (status === "FILING_DEADLINE_PASSED") return "Filing deadline passed";
  if (status === "APPLICATION_SUBMITTED") return "Application submitted";
  if (status === "CURRENT")
    return daysRemaining === 1 ? "1 day remaining" : `${daysRemaining} days remaining`;
  if (status === "MISSING") return "Expiration date missing";
  return "Date needs review";
}

const statusOrder: Record<GeorgiaRenewalDateStatus, number> = {
  EXPIRED: 0,
  FILING_DEADLINE_PASSED: 1,
  FILING_DEADLINE_APPROACHING: 2,
  DUE_SOON: 2,
  CURRENT: 3,
  APPLICATION_SUBMITTED: 4,
  NEEDS_REVIEW: 5,
  MISSING: 6,
};

export type SortableRenewal = {
  expirationDate: string | null;
  dateStatus: GeorgiaRenewalDateStatus;
  title: string;
};

export function sortRenewals<T extends SortableRenewal>(items: T[]): T[] {
  return [...items].sort((left, right) => {
    const status = statusOrder[left.dateStatus] - statusOrder[right.dateStatus];
    if (status) return status;
    if (left.expirationDate && right.expirationDate && left.expirationDate !== right.expirationDate)
      return left.expirationDate.localeCompare(right.expirationDate);
    return left.title.localeCompare(right.title);
  });
}
