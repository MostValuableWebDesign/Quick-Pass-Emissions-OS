import { describe, expect, it } from "vitest";
import { nextSummaryOccurrence, summaryOccurrence } from "@/modules/automation/hourly-timing";
import { scheduleInput, scheduleOccurs } from "@/modules/automation/rules";

const schedule = {
  key: "daily",
  frequency: "DAILY",
  weekday: 1,
  weekdays: [1, 3],
  time: "18:30",
  timeZone: "America/New_York",
  openDaysOnly: true,
  active: true,
  revision: 1,
};

describe("hourly business summaries", () => {
  it("waits for the next tick without replacing a legacy saved minute", () => {
    const day = "2026-12-09";
    const { target, pickup } = summaryOccurrence(day, schedule);
    expect(target.toISOString()).toBe("2026-12-09T23:30:00.000Z");
    expect(pickup.toISOString()).toBe("2026-12-10T00:00:00.000Z");
    expect(scheduleOccurs(schedule, day, new Date("2026-12-09T23:59Z"), [3], new Set())).toBe(
      false,
    );
    expect(scheduleOccurs(schedule, day, pickup, [3], new Set())).toBe(true);
    expect(scheduleOccurs(schedule, day, pickup, [3], new Set([day]))).toBe(false);
    expect(scheduleInput.safeParse(schedule).success).toBe(false);
    expect(scheduleInput.safeParse({ ...schedule, time: "19:00" }).success).toBe(true);
  });

  it("picks selected weekdays and skips known closures in workspace local dates", () => {
    const calendar = { openDays: [1, 3, 5], closed: new Set(["2026-12-07"]) };
    const weekly = {
      ...schedule,
      frequency: "WEEKLY",
      timeZone: "America/Los_Angeles",
      time: "23:00",
    };
    const next = nextSummaryOccurrence("2026-12-07", weekly, calendar);
    expect(next?.pickup.toISOString()).toBe("2026-12-10T07:00:00.000Z");
    expect(nextSummaryOccurrence("2026-12-07", weekly, { ...calendar, openDays: [5] })).toBeNull();
  });

  it("handles a legacy midnight pickup and Eastern daylight saving changes", () => {
    expect(
      summaryOccurrence("2026-12-09", { ...schedule, time: "23:30" }).pickup.toISOString(),
    ).toBe("2026-12-10T05:00:00.000Z");
    expect(
      summaryOccurrence("2026-03-08", { ...schedule, time: "02:00" }).pickup.toISOString(),
    ).toBe("2026-03-08T07:00:00.000Z");
    expect(
      summaryOccurrence("2026-11-01", { ...schedule, time: "01:00" }).pickup.toISOString(),
    ).toBe("2026-11-01T05:00:00.000Z");
  });
});
