import {
  CERTIFICATE_WARNING_WINDOW_DAYS,
  certificateBalanceIsCurrent,
  certificatesLow,
  certificateVerifiedAt,
  type CertificatePortalStatus,
} from "./portal-types";
import { CERTIFICATE_ANALYZER, CERTIFICATE_STATION } from "./portal-types";

type OrderForecast = {
  averageDailyRate: number | null;
  daysRemaining: number | null;
  sampleQuantity: number;
  sampleStart: string | null;
  sampleEnd: string | null;
  sampleDays: number;
};

export type CertificateActionableAlert = {
  id: string;
  title: "Reorder now" | "May run out soon" | "Verify certificate stock";
  detail: string;
  href: "/certificates#portal";
  severity: "critical" | "urgent" | "soon";
  date: string;
};

export function certificateActionableAlert(
  status: CertificatePortalStatus,
  forecast: OrderForecast,
  today: string,
  now = new Date(),
): CertificateActionableAlert | null {
  if (!status.connected) return null;
  const id = `certificate-stock:${CERTIFICATE_STATION}:${CERTIFICATE_ANALYZER}`;
  const href = "/certificates#portal" as const;
  const verified = status.checkedAt
    ? `Last verified ${certificateVerifiedAt(status.checkedAt, now)}.`
    : "No successful GCAF balance reading is available.";

  if (!certificateBalanceIsCurrent(status, now)) {
    return {
      id,
      title: "Verify certificate stock",
      detail: [
        status.balance === null ? "Stock unavailable." : `Last known balance: ${status.balance}.`,
        verified,
        status.error ?? "",
      ]
        .filter(Boolean)
        .join(" "),
      href,
      severity: "urgent",
      date: today,
    };
  }

  if (certificatesLow(status.balance, status.threshold)) {
    return {
      id,
      title: "Reorder now",
      detail: `${status.balance} certificates remain · reorder threshold ${status.threshold}. ${verified}`,
      href,
      severity: status.balance === 0 ? "critical" : "urgent",
      date: today,
    };
  }

  if (
    forecast.averageDailyRate !== null &&
    forecast.averageDailyRate > 0 &&
    forecast.daysRemaining !== null &&
    forecast.daysRemaining <= CERTIFICATE_WARNING_WINDOW_DAYS &&
    forecast.sampleStart &&
    forecast.sampleEnd &&
    forecast.sampleDays > 0
  ) {
    return {
      id,
      title: "May run out soon",
      detail: `Verified balance: ${status.balance} certificates. Estimated ${forecast.daysRemaining} day${forecast.daysRemaining === 1 ? "" : "s"} remaining. Based on historical GCAF orders: ${forecast.sampleQuantity} certificates over ${forecast.sampleDays} days (${forecast.sampleStart}–${forecast.sampleEnd}), about ${forecast.averageDailyRate.toFixed(1)} per day. Warning window: ${CERTIFICATE_WARNING_WINDOW_DAYS} days. ${verified}`,
      href,
      severity: "soon",
      date: today,
    };
  }

  return null;
}
