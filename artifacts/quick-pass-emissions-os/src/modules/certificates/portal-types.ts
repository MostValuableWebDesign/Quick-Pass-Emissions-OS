export const CERTIFICATE_STATION = "GA102539 - QUICK PASS EMISSIONS INC";
export const CERTIFICATE_ANALYZER = "HT111411";
export const DEFAULT_CERTIFICATE_THRESHOLD = 50;
export const CERTIFICATE_BALANCE_TTL_MS = 5 * 60_000;
export const CERTIFICATE_WARNING_WINDOW_DAYS = 2;
const LEGACY_DEFAULT_CERTIFICATE_THRESHOLD = 30;
export const CERTIFICATE_ORDER_URL = "https://gadashboard.com/Purchasing/Purchasing.aspx";
export const CERTIFICATE_HISTORY_PATH = "/Purchasing/TAReport.aspx";
export const CERTIFICATE_HISTORY_URL = `https://gadashboard.com${CERTIFICATE_HISTORY_PATH}`;
export type CertificatePortalStatus = {
  balance: number | null;
  startingBalance: number | null;
  checkedAt: string | null;
  threshold: number;
  station: string;
  analyzer: string;
  error?: string;
  freshnessMinutes?: number;
};
export function certificatesLow(balance: number | null, threshold: number) {
  return balance !== null && balance <= threshold;
}

export function certificateBalanceIsCurrent(status: CertificatePortalStatus, now = new Date()) {
  const checkedAt = status.checkedAt ? Date.parse(status.checkedAt) : NaN;
  return (
    status.balance !== null &&
    Number.isFinite(checkedAt) &&
    checkedAt <= now.getTime() &&
    now.getTime() - checkedAt <
      (status.freshnessMinutes ?? CERTIFICATE_BALANCE_TTL_MS / 60_000) * 60_000
  );
}

export function certificateBalanceAge(checkedAt: string | null, now = new Date()) {
  if (!checkedAt) return "never verified";
  const elapsed = Math.max(0, now.getTime() - Date.parse(checkedAt));
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return "just verified";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

export function certificateVerifiedAt(checkedAt: string | null, now = new Date()) {
  if (!checkedAt) return "never verified";
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(checkedAt));
  return `${date} ET · ${certificateBalanceAge(checkedAt, now)}`;
}

export function resolveCertificateAlertThreshold(
  currentThreshold: number | null,
  legacyThreshold: number | null,
) {
  if (currentThreshold !== null) return currentThreshold;
  if (legacyThreshold === LEGACY_DEFAULT_CERTIFICATE_THRESHOLD) {
    return DEFAULT_CERTIFICATE_THRESHOLD;
  }
  return legacyThreshold ?? DEFAULT_CERTIFICATE_THRESHOLD;
}
