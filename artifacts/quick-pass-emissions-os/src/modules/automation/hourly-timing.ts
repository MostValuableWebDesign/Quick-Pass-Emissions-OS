import { allDays, dayNames, localTimeLabel } from "../schedules/calendar";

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
export const summaryZoneLabel = (id: string) => summaryZones[id as keyof typeof summaryZones] ?? id;

type ArchivedTiming = {
  frequency: string;
  weekday: number | null;
  weekdays?: readonly number[];
};
export function summaryDays(value: Pick<ArchivedTiming, "frequency" | "weekday" | "weekdays">) {
  return value.weekdays?.length
    ? value.weekdays
    : value.frequency === "WEEKLY"
      ? [value.weekday ?? 1]
      : allDays;
}

export function summaryCadence(time: string, days: readonly number[], zone: string) {
  const daysLabel =
    days.length === 7 ? "Every day" : `Every ${days.map((day) => dayNames[day - 1]).join(", ")}`;
  return `${daysLabel} at ${localTimeLabel(time)} ${summaryZoneLabel(zone)}`;
}
