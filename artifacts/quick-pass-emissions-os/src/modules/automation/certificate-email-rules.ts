import { Temporal } from "@js-temporal/polyfill";
import { readBusinessHours } from "@/lib/business-hours";
import { TIMEZONE } from "@/lib/time";
import { certificateVerifiedAt, type CertificatePortalStatus } from "../certificates/portal-types";
import type { CertificateActionableAlert } from "../certificates/actionable-alert";
import { escapeEmail } from "./owner-email-render";

export const CERTIFICATE_EMAIL_POLICY = "CERTIFICATE_EMAIL";
export const CERTIFICATE_EMAIL_REVIEW_WINDOW_MS = 23 * 60 * 60_000;
export const CERTIFICATE_EMAIL_REVIEW_DELAY_MS = 5 * 60_000;

/** Fixed owner-approved window for automatic GCAF refresh and alert processing. */
export function certificateMonitorWindowOpen(now: Date, closed: boolean) {
  if (closed) return false;
  const local = Temporal.Instant.from(now.toISOString()).toZonedDateTimeISO(TIMEZONE);
  if (local.dayOfWeek === 7) return false;
  const opensAt = "08:00";
  const closesAt = local.dayOfWeek === 6 ? "17:00" : "18:00";
  const time = local.toPlainTime().toString().slice(0, 5);
  return opensAt <= time && time < closesAt;
}

export function certificateBusinessOpen(
  business: { configured: boolean; operatingDays: number[]; operatingHours: unknown } | null,
  closed: boolean,
  now: Date,
) {
  if (!business?.configured || closed) return false;
  const local = Temporal.Instant.from(now.toISOString()).toZonedDateTimeISO(TIMEZONE);
  if (!business.operatingDays.includes(local.dayOfWeek)) return false;
  const hours = readBusinessHours(business.operatingHours)[String(local.dayOfWeek)];
  if (!hours) return false;
  const time = local.toPlainTime().toString().slice(0, 5);
  return hours.open <= time && time < hours.close;
}

export function certificateEmailBody(
  alert: CertificateActionableAlert,
  status: CertificatePortalStatus,
  appUrl: string,
  now: Date,
) {
  const subject = `Quick Pass Emissions — ${alert.title}`;
  const link = new URL(alert.href, appUrl).href;
  const lines = [
    subject,
    `Station: ${status.station}`,
    `Analyzer: ${status.analyzer}`,
    `${alert.title === "Verify certificate stock" ? "Last known" : "Verified"} balance: ${status.balance ?? "Stock unavailable"}`,
    `Reorder threshold: ${status.threshold}`,
    `Last verified: ${certificateVerifiedAt(status.checkedAt, now)}`,
    alert.detail,
    `Certificates: ${link}`,
    "Certificate purchases remain user-initiated in the official GCAF portal.",
  ];
  return {
    subject,
    text: lines.join("\n"),
    html: `<!doctype html><html lang="en"><body><h1>${escapeEmail(alert.title)}</h1>${lines
      .slice(1, -2)
      .map((line) => `<p>${escapeEmail(line)}</p>`)
      .join(
        "",
      )}<p><a href="${escapeEmail(link)}">Review Certificates</a></p><p>${escapeEmail(lines.at(-1)!)}</p></body></html>`,
  };
}
