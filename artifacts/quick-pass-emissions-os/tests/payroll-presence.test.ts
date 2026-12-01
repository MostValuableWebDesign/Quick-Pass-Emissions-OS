import { describe, expect, it } from "vitest";
import { presenceDay, presenceTotals } from "../src/modules/payroll/presence-calculations";
import { lastPayWeek } from "../src/modules/payroll/overview";

describe("presence-based daily pay", () => {
  it("counts physical testing as a full paid day, including free-only testing", () => {
    expect(presenceDay("2026-11-23", { tests: 1, shopCars: 95 }, 23000, true)).toMatchObject({
      status: "PRESENT",
      base: 23000,
      commission: 4500,
      total: 27500,
    });
    expect(presenceDay("2026-11-24", { tests: 2, shopCars: 0 }, 23000, true)).toMatchObject({
      status: "PRESENT",
      base: 23000,
      commission: 0,
    });
  });
  it("treats zero or missing employee tests as absent and unpaid", () => {
    for (const tests of [0, null]) {
      expect(presenceDay("2026-11-24", { tests, shopCars: 95 }, 23000, true)).toMatchObject({
        status: "ABSENT",
        base: 0,
        commission: 0,
        total: 0,
      });
    }
  });
  it("requires tests even with a legacy present correction and preserves absence overrides", () => {
    const correction = {
      id: "correction",
      employeeId: "employee",
      date: "2026-11-24",
      status: "PRESENT" as const,
      reason: "Worked without testing",
    };
    expect(
      presenceDay(correction.date, { tests: 0, shopCars: 95 }, 23000, true, correction),
    ).toMatchObject({ status: "ABSENT", base: 0, commission: 0, source: "No employee tests" });
    expect(
      presenceDay(correction.date, { tests: 1, shopCars: 95 }, 23000, true, {
        ...correction,
        status: "ABSENT",
      }),
    ).toMatchObject({ status: "ABSENT", base: 0, commission: 0 });
    expect(
      presenceDay(correction.date, { tests: 1, shopCars: 95 }, 23000, true, {
        ...correction,
        status: "AUTO",
      }),
    ).toMatchObject({ status: "PRESENT", source: "Testing activity" });
  });
  it("never invents commission when shop counts or eligibility are unknown", () => {
    expect(
      presenceDay("2026-11-24", { tests: 1, shopCars: null }, 23000, true).commission,
    ).toBeNull();
    expect(
      presenceDay("2026-11-24", { tests: 1, shopCars: 95 }, 23000, null).commission,
    ).toBeNull();
    expect(presenceDay("2026-11-24", { tests: 1, shopCars: null }, 23000, false).commission).toBe(
      0,
    );
  });
  it("keeps partial totals explicit and includes known base while commission is missing", () => {
    const total = presenceTotals([
      presenceDay("2026-11-23", { tests: 1, shopCars: 95 }, 23000, true),
      presenceDay("2026-11-24", { tests: 1, shopCars: null }, 23000, true),
      presenceDay("2026-11-25", undefined, 23000, true),
    ]);
    expect(total).toMatchObject({
      present: 2,
      absent: 1,
      base: 46000,
      commission: 4500,
      total: 50500,
      complete: false,
    });
    expect(
      presenceTotals([
        presenceDay("2026-11-28", undefined, 23000, true),
        presenceDay("2026-11-29", undefined, 23000, true),
      ]),
    ).toMatchObject({
      present: 0,
      absent: 1,
      closed: 1,
      base: 0,
      commission: 0,
      total: 0,
      complete: true,
    });
  });
  it("treats Sunday as closed unless actual evidence or a correction establishes work", () => {
    expect(presenceDay("2026-11-29", undefined, 23000, true)).toMatchObject({
      status: "CLOSED",
      total: 0,
    });
    expect(presenceDay("2026-11-29", { tests: 1, shopCars: 95 }, 23000, true).status).toBe(
      "PRESENT",
    );
  });
  it("uses the previous Monday–Sunday for Monday payout across year boundaries", () => {
    expect(lastPayWeek("2026-11-30")).toEqual({ start: "2026-11-23", end: "2026-11-29" });
    expect(lastPayWeek("2027-01-04")).toEqual({ start: "2026-12-28", end: "2027-01-03" });
  });
});
