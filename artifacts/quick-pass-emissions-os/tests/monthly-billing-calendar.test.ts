import { describe, expect, it } from "vitest";
import { dueInstant } from "@/lib/time";
import {
  billingMonthLabel,
  federalHolidays,
  monthlyBillingPeriod,
  previousBillingMonth,
} from "@/modules/finance/monthly-billing-calendar";

describe("monthly dealership billing dates", () => {
  it.each([
    ["2026-09", "2026-10-01"],
    ["2026-10", "2026-11-02"],
    ["2026-11", "2026-12-01"],
    ["2026-12", "2027-01-04"],
    ["2025-08", "2025-09-02"],
    ["2021-12", "2022-01-03"],
    ["2028-03", "2028-04-03"],
  ])("prepares %s on the first non-holiday weekday %s", (month, issueDate) => {
    expect(monthlyBillingPeriod(month).issueDate).toBe(issueDate);
  });

  it("includes observed holidays across the year boundary and all federal holidays", () => {
    const holidays = federalHolidays(2026);
    for (const day of [
      "2026-01-01",
      "2026-01-19",
      "2026-02-16",
      "2026-05-25",
      "2026-06-19",
      "2026-07-03",
      "2026-09-07",
      "2026-10-12",
      "2026-11-11",
      "2026-11-26",
      "2026-12-25",
    ])
      expect(holidays.has(day)).toBe(true);
    expect(federalHolidays(2021).has("2021-12-31")).toBe(true);
  });

  it("keeps leap years and month/year boundaries precise", () => {
    expect(monthlyBillingPeriod("2028-02")).toMatchObject({
      start: "2028-02-01",
      end: "2028-02-29",
      nextMonth: "2028-03",
    });
    expect(previousBillingMonth("2027-01-15")).toBe("2026-12");
    expect(billingMonthLabel("2026-11")).toBe("November 2026");
  });

  it("uses 9 AM Eastern rather than a fixed UTC offset across daylight savings", () => {
    expect(dueInstant(monthlyBillingPeriod("2026-02").issueDate, "09:00").toISOString()).toBe(
      "2026-03-02T14:00:00.000Z",
    );
    expect(dueInstant(monthlyBillingPeriod("2026-03").issueDate, "09:00").toISOString()).toBe(
      "2026-04-01T13:00:00.000Z",
    );
  });
});
