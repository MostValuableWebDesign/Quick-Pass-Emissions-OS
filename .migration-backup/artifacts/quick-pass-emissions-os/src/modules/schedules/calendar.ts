import { Temporal } from "@js-temporal/polyfill";
import { addDays, businessDate, dueInstant, TIMEZONE } from "@/lib/time";

export const allDays = [1, 2, 3, 4, 5, 6, 7];
export const dayNames = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
export const weekday = (day: string) => Temporal.PlainDate.from(day).dayOfWeek;
export const weekOf = (day: string) => addDays(day, 1 - weekday(day));

export function nextLocalRun(from: Date, time: string, days: readonly number[], inclusive = false) {
  const first = businessDate(from);
  for (let offset = 0; offset < 8; offset++) {
    const day = addDays(first, offset);
    if (!days.includes(weekday(day))) continue;
    const due = dueInstant(day, time);
    if (inclusive ? due >= from : due > from) return due;
  }
  throw new Error("Choose at least one day for the schedule.");
}

export function localTimeLabel(time: string) {
  const [hour, minute] = time.split(":").map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "a.m." : "p.m."}`;
}

export function cadenceLabel(time: string, days: readonly number[]) {
  return `${days.length === 7 ? "Every day" : "Every " + days.map((day) => dayNames[day - 1]).join(", ")} at ${localTimeLabel(time)} Eastern`;
}

export const timestampLabel = (value: Date, timeZone = TIMEZONE) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(value);
