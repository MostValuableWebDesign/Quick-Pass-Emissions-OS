import { Temporal } from "@js-temporal/polyfill";

export type RenewalDateStatus = "EXPIRED" | "DUE_SOON" | "CURRENT" | "MISSING" | "NEEDS_REVIEW";

export function daysUntil(expiration: string | null, today: string): number | null {
  if (!expiration) return null;
  try {
    return Temporal.PlainDate.from(today).until(Temporal.PlainDate.from(expiration)).days;
  } catch {
    return null;
  }
}

export function renewalDateStatus(
  expiration: string | null,
  today: string,
  advanceDays: number,
): RenewalDateStatus {
  if (!expiration) return "MISSING";
  const remaining = daysUntil(expiration, today);
  if (remaining === null) return "NEEDS_REVIEW";
  if (remaining < 0) return "EXPIRED";
  if (remaining <= advanceDays) return "DUE_SOON";
  return "CURRENT";
}

export function renewalDateStatusLabel(
  status: RenewalDateStatus,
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
  if (status === "CURRENT")
    return daysRemaining === 1 ? "1 day remaining" : `${daysRemaining} days remaining`;
  if (status === "MISSING") return "Expiration date missing";
  return "Date needs review";
}

export type SortableRenewal = {
  expirationDate: string | null;
  dateStatus: RenewalDateStatus;
  title: string;
};

const statusOrder: Record<RenewalDateStatus, number> = {
  EXPIRED: 0,
  DUE_SOON: 1,
  CURRENT: 2,
  NEEDS_REVIEW: 3,
  MISSING: 4,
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
