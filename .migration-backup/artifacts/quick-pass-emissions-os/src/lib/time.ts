import { Temporal } from "@js-temporal/polyfill";
export const TIMEZONE = "America/New_York";
export function businessDate(now = new Date(), timeZone: string = TIMEZONE) {
  return Temporal.Instant.from(now.toISOString())
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .toString();
}
export function dueInstant(date: string, time: string, timeZone: string = TIMEZONE) {
  // Explicit policy: spring gap moves forward; fall overlap uses the earlier instant.
  return new Date(
    Temporal.PlainDate.from(date)
      .toPlainDateTime(Temporal.PlainTime.from(time))
      .toZonedDateTime(timeZone, { disambiguation: "compatible" }).epochMilliseconds,
  );
}
export function addDays(date: string, days: number) {
  return Temporal.PlainDate.from(date).add({ days }).toString();
}
// Forecasts can exceed the calendar even for valid stock/usage inputs. Keep the
// numeric estimate, but omit dates outside the application's four-digit years.
export function forecastDate(date: string, days: number | null) {
  if (days === null || !Number.isSafeInteger(days) || days < 0) return null;
  const start = Temporal.PlainDate.from(date);
  if (days > start.until("9999-12-31").days) return null;
  return start.add({ days }).toString();
}
export function formatDate(date: Date) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}
