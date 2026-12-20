import { describe, expect, it } from "vitest";
import {
  followingHour,
  hourlyPickup,
  hourSlot,
  summaryCadence,
  summaryDays,
} from "@/modules/automation/hourly-timing";

describe("hourly automation timing and archived report labels", () => {
  it("rounds checks to hourly slots", () => {
    const time = new Date("2026-12-09T23:30Z");
    expect(hourSlot(time).toISOString()).toBe("2026-12-09T23:00:00.000Z");
    expect(hourlyPickup(time).toISOString()).toBe("2026-12-10T00:00:00.000Z");
    expect(followingHour(hourSlot(time))).toEqual(hourlyPickup(time));
  });
  it("preserves the saved cadence of historical reports", () => {
    expect(
      summaryCadence(
        "18:30",
        summaryDays({ frequency: "DAILY", weekday: null }),
        "America/New_York",
      ),
    ).toBe("Every day at 6:30 p.m. Eastern");
    expect(summaryDays({ frequency: "WEEKLY", weekday: 3 })).toEqual([3]);
  });
});
