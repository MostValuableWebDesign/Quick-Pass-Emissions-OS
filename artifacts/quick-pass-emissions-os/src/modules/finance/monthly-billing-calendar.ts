import { Temporal } from "@js-temporal/polyfill";

/** Federal holidays, including the Friday/Monday observance of fixed-date holidays. */
export function federalHolidays(year: number) {
  const days = new Set<string>();
  for (const y of [year - 1, year, year + 1]) {
    for (const [month, day] of [
      [1, 1],
      [6, 19],
      [7, 4],
      [11, 11],
      [12, 25],
    ]) {
      const date = Temporal.PlainDate.from({ year: y, month, day });
      days.add(date.toString());
      days.add(
        date.add({ days: date.dayOfWeek === 6 ? -1 : date.dayOfWeek === 7 ? 1 : 0 }).toString(),
      );
    }
    for (const [month, weekday, occurrence] of [
      [1, 1, 3], // Martin Luther King Jr. Day
      [2, 1, 3], // Washington's Birthday
      [9, 1, 1], // Labor Day
      [10, 1, 2], // Columbus Day
      [11, 4, 4], // Thanksgiving
    ]) {
      const first = Temporal.PlainDate.from({ year: y, month, day: 1 });
      days.add(
        first
          .add({ days: ((weekday - first.dayOfWeek + 7) % 7) + 7 * (occurrence - 1) })
          .toString(),
      );
    }
    const mayEnd = Temporal.PlainDate.from({ year: y, month: 5, day: 31 });
    days.add(mayEnd.subtract({ days: (mayEnd.dayOfWeek - 1) % 7 }).toString());
  }
  return days;
}

export function monthlyBillingPeriod(month: string, businessDay = 1) {
  if (![1, 5, 10].includes(businessDay)) throw new Error("Unsupported monthly invoice draft day.");
  const first = Temporal.PlainDate.from(`${month}-01`);
  const next = first.add({ months: 1 });
  const holidays = federalHolidays(next.year);
  let issue = next;
  let eligible = 0;
  for (;;) {
    if (issue.dayOfWeek <= 5 && !holidays.has(issue.toString()) && ++eligible === businessDay)
      break;
    issue = issue.add({ days: 1 });
  }
  return {
    month,
    start: first.toString(),
    end: next.subtract({ days: 1 }).toString(),
    issueDate: issue.toString(),
    nextMonth: next.toString().slice(0, 7),
  };
}

export function previousBillingMonth(today: string) {
  return Temporal.PlainDate.from(today)
    .with({ day: 1 })
    .subtract({ months: 1 })
    .toString()
    .slice(0, 7);
}

export function billingMonthLabel(month: string) {
  return Temporal.PlainDate.from(`${month}-01`).toLocaleString("en-US", {
    month: "long",
    year: "numeric",
  });
}
