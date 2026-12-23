import { addDays } from "@/lib/time";

// Keep shared URLs, the calendar and the server on the same Eastern business dates.
export function presetDates(period: string, today: string) {
  if (
    ![
      "7",
      "30",
      "365",
      "past-year",
      "730",
      "1095",
      "1460",
      "1825",
      "2190",
    ].includes(period)
  )
    return null;
  const days = Number(period);
  const start =
    period === "past-year"
      ? addDays(today, -364)
      : days >= 365
        ? `${Number(today.slice(0, 4)) - days / 365 + 1}-01-01`
        : addDays(today, 1 - days);
  return { start, end: today };
}
