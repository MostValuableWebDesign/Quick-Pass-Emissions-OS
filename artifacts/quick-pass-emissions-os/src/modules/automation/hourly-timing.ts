import { addDays, dueInstant, TIMEZONE } from "@/lib/time";
import { allDays, dayNames, localTimeLabel, weekday } from "../schedules/calendar";

export const hourlyRunnerKind = "HOURLY_AUTOMATION";
export const hourMs = 60 * 60_000;
export const hourSlot = (now: Date) => new Date(Math.floor(now.getTime() / hourMs) * hourMs);
export const hourlyPickup = (target: Date) =>
  new Date(Math.ceil(target.getTime() / hourMs) * hourMs);
export const followingHour = (now: Date) => new Date(hourSlot(now).getTime() + hourMs);

export const summaryZones = {
  "America/New_York": "Eastern",
  "America/Chicago": "Central",
  "America/Denver": "Mountain",
  "America/Phoenix": "Arizona",
  "America/Los_Angeles": "Pacific",
  "America/Anchorage": "Alaska",
  "Pacific/Honolulu": "Hawaii",
} as const;
export const summaryZoneIds = Object.keys(summaryZones) as (keyof typeof summaryZones)[];
export const summaryZoneLabel = (id: string) => summaryZones[id as keyof typeof summaryZones] ?? id;

export const wholeHourTimes = Array.from(
  { length: 24 },
  (_, hour) => `${String(hour).padStart(2, "0")}:00`,
);
export const isWholeHour = (time: string) => wholeHourTimes.includes(time);

type Timing = {
  frequency: string;
  weekday: number | null;
  weekdays?: readonly number[];
  time: string;
  timeZone?: string;
};
export function summaryDays(value: Pick<Timing, "frequency" | "weekday" | "weekdays">) {
  return value.weekdays?.length
    ? value.weekdays
    : value.frequency === "WEEKLY"
      ? [value.weekday ?? 1]
      : allDays;
}

export function summaryOccurrence(day: string, schedule: Timing) {
  const target = dueInstant(day, schedule.time, schedule.timeZone ?? TIMEZONE);
  return { target, pickup: hourlyPickup(target) };
}

export function nextSummaryOccurrence(
  fromDay: string,
  schedule: Timing,
  calendar?: {
    openDays: readonly number[];
    closed: ReadonlySet<string>;
  },
) {
  const days = summaryDays(schedule).filter((day) => !calendar || calendar.openDays.includes(day));
  if (!days.length) return null;
  // One selected day per week is enough to outlast every recorded closure.
  const searchDays = 7 * ((calendar?.closed.size ?? 0) + 1);
  for (let offset = 0; offset < searchDays; offset++) {
    const day = addDays(fromDay, offset);
    if (days.includes(weekday(day)) && !calendar?.closed.has(day))
      return summaryOccurrence(day, schedule);
  }
  return null;
}

export function summaryCadence(time: string, days: readonly number[], zone: string) {
  const daysLabel =
    days.length === 7 ? "Every day" : `Every ${days.map((day) => dayNames[day - 1]).join(", ")}`;
  return `${daysLabel} at ${localTimeLabel(time)} ${summaryZoneLabel(zone)}`;
}

export function summaryTimeLabel(value: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" })
    .format(value)
    .replace(/AM$/, "a.m.")
    .replace(/PM$/, "p.m.");
}
