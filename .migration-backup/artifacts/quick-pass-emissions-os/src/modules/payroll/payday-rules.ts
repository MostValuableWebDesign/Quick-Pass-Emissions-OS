import { Temporal } from "@js-temporal/polyfill";
import { businessDate, addDays, dueInstant } from "@/lib/time";
export function paydayCalendar(now = new Date(), paydayWeekday: number | null = 1) {
  const date = businessDate(now);
  const weekday = Temporal.PlainDate.from(date).dayOfWeek;
  const validSchedule =
    paydayWeekday !== null &&
    Number.isInteger(paydayWeekday) &&
    paydayWeekday >= 1 &&
    paydayWeekday <= 7;
  const difference = validSchedule ? (paydayWeekday - weekday + 7) % 7 : null;
  const daysAway = difference !== null && difference <= 2 ? difference : null;
  return {
    date,
    nextRefreshAt: dueInstant(addDays(date, 1), "00:00").toISOString(),
    alert:
      daysAway === null
        ? null
        : {
            date,
            payDate: addDays(date, daysAway),
            daysAway,
            tone: daysAway === 2 ? "yellow" : daysAway === 1 ? "orange" : "red",
          },
  };
}
export type PaydaySnapshot = ReturnType<typeof paydayCalendar>;
