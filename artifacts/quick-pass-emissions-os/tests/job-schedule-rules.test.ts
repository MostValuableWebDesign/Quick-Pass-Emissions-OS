import { describe, expect, it } from "vitest";
import { nextLocalRun } from "@/modules/schedules/calendar";
import { nextIntervalRun } from "@/modules/schedules/workspace";
import { nextCertificateCheck } from "@/modules/automation/certificate-monitor-schedule";
import { lowVolumeWindow } from "@/modules/automation/low-volume-rules";
import { monthlyBillingPeriod } from "@/modules/finance/monthly-billing-calendar";
import { dueEdition } from "@/modules/georgia-brief/rules";

describe("schedule calendar and limits", () => {
  it("preserves the minute and follows Eastern daylight saving", () => {
    expect(nextLocalRun(new Date("2026-03-08T05:00Z"), "02:30", [7]).toISOString()).toBe(
      "2026-03-08T07:30:00.000Z",
    );
    expect(nextLocalRun(new Date("2026-11-01T04:00Z"), "01:30", [7]).toISOString()).toBe(
      "2026-11-01T05:30:00.000Z",
    );
    expect(nextLocalRun(new Date("2026-12-08T20:30Z"), "18:37", [2]).toISOString()).toBe(
      "2026-12-08T23:37:00.000Z",
    );
    expect(nextIntervalRun(new Date("2026-12-08T20:30Z"), 1440).toISOString()).toBe(
      "2026-12-09T05:00:00.000Z",
    );
  });
  it("uses selected monthly business days and shared source dates", () => {
    expect(monthlyBillingPeriod("2026-12").issueDate).toBe("2027-01-04");
    expect(monthlyBillingPeriod("2026-12", 5).issueDate).toBe("2027-01-08");
    expect(dueEdition(new Date("2026-12-07T18:00Z"), { weekday: 2, time: "10:37" })).toBeNull();
    expect(dueEdition(new Date("2026-12-08T15:37Z"), { weekday: 2, time: "10:37" })).toBe(
      "2026-12-07",
    );
  });
  it("rejects closed, out-of-window and off-day staffing checks", () => {
    const business = {
      configured: true,
      operatingDays: [2],
      operatingHours: { "2": { open: "08:00", close: "17:00" } },
    };
    const eligible = (time: string, closed = false, days = [2]) =>
      lowVolumeWindow(new Date(`2026-12-08T${time}Z`), business, closed, "14:37", days).eligible;
    expect(eligible("19:36")).toBe(false);
    expect(eligible("19:37")).toBe(true);
    expect(eligible("19:51")).toBe(true);
    expect(eligible("19:52")).toBe(false);
    expect(eligible("19:37", true)).toBe(false);
    expect(eligible("19:37", false, [3])).toBe(false);
  });
  it("skips closures and Sundays while preserving the certificate check minute", () => {
    expect(
      nextCertificateCheck(
        new Date("2026-12-05T22:00Z"),
        "08:37",
        4,
        new Set(["2026-12-07"]),
      ).toISOString(),
    ).toBe("2026-12-08T13:37:00.000Z");
  });
});
