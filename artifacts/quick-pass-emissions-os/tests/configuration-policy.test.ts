import { periodCommission } from "@/modules/configuration/compensation";
import { BUSINESS_FEATURE_KEYS } from "@/modules/configuration/features";
import { describe, it, expect } from "vitest";
import {
  type Edition,
  type Grant,
  effective,
  sections,
  choice,
} from "@/modules/configuration/contract";
import { location, summarize } from "@/modules/configuration/report";
import { featureState } from "@/modules/configuration/read";

const monday = "2026-06-01",
  tuesday = "2026-06-02",
  wednesday = "2026-06-03";
function edition(
  section: Edition["section"],
  settings: Edition["settings"],
  effectiveDate = monday,
  stationId: string | null = null,
): Edition {
  return {
    section,
    settings,
    effectiveDate,
    stationId,
    revision: 1,
    target: "",
    id: "fixture",
    createdAt: new Date(),
    reason: "Approved",
    memberId: "owner",
  };
}
const prices = [
  edition("pricing", { inherit: true }, wednesday, "a"),
  edition("pricing", { priceCents: 2300 }, tuesday, "a"),
  edition("pricing", { priceCents: 2100 }, tuesday),
  edition("pricing", { priceCents: 2000 }),
];
const entry = {
  station: "a",
  name: "First",
  tests: 3,
  paid: 2,
  unknown: 0,
  day: monday,
};
describe("dated configuration boundaries", () => {
  it("computes each location and date before consolidating, including a return to inheritance", () => {
    const lines = summarize(prices, [
      entry,
      { ...entry, day: tuesday },
      { ...entry, day: wednesday },
      { ...entry, station: "b", name: "Second", day: tuesday, paid: 1 },
    ]);
    expect(lines.map((r) => r.estimateCents)).toEqual([12800, 2100, 14900]);
    expect(lines[2]).toMatchObject({ tests: 12, paid: 7 });
    expect(effective(prices, "pricing", "a", "2026-05-31")).toBeNull();
  });
  it("withholds totals with missing prices, unknown coverage or a station without visits", () => {
    for (const d of [
      { ...entry, unknown: 1 },
      { ...entry, day: "2026-05-31" },
      { ...entry, day: null, tests: 0, paid: 0 },
    ]) {
      const lines = summarize(prices, [entry, { ...d, station: "b" }]);
      expect(lines[0].estimateCents).toBe(4000);
      expect(lines[2].estimateCents).toBeNull();
    }
  });
  it("blocks mixed commission periods and plan changes that would omit pay", () => {
    const period = { startDate: monday, endDate: wednesday };
    const disabled = Object.fromEntries(
      BUSINESS_FEATURE_KEYS.map((k) => [k, false]),
    );
    const rows = [edition("features", disabled, tuesday)];
    expect(() => periodCommission(rows, period, true, [])).toThrow("Split");
    expect(periodCommission(rows, period, false, [])).toBe(false);
    expect(() =>
      periodCommission([], period, true, [
        {
          kind: "feature",
          binding: "commissions",
          enabled: false,
          revision: 2,
          expiresAt: null,
        },
      ]),
    ).toThrow("unavailable");
    expect(periodCommission([], period, true, [])).toBe(true);
  });
  it("honors closed days and explicit holiday replacement", () => {
    const rows = [
      edition(
        "hours",
        { week: Array(7).fill(["09:00", "16:00"]), holidays: [] },
        monday,
        "a",
      ),
      edition("hours", {
        week: Array(7).fill(["08:00", "18:00"]),
        holidays: [monday],
      }),
    ];
    expect(location(rows, "a", monday).hours).toBe("09:00 – 16:00");
    expect(location(rows, "b", monday).hours).toBe("Closed");
    expect(location(rows, "b", tuesday).hours).toBe("08:00 – 18:00");
  });
  it("never turns a disabled owner preference on or falls back to access when a grant expires", () => {
    const grant: Grant = {
      binding: "dealershipBilling",
      kind: "feature",
      enabled: true,
      revision: 1,
      expiresAt: null,
    };
    expect(
      featureState({ dealershipBilling: false }, true, [grant]).features
        .dealershipBilling,
    ).toBe(false);
    expect(
      featureState({}, true, [{ ...grant, expiresAt: new Date(0) }]).features
        .dealershipBilling,
    ).toBe(false);
    expect(featureState({}, true, []).features.dealershipBilling).toBe(true);
    expect(featureState({}, true, [grant]).features.payrollTracking).toBe(
      false,
    );
  });
  it("rejects embedded authority, malformed dates, duplicate days, markup and retired modules", () => {
    expect(
      sections.pricing.safeParse({ priceCents: 10, businessId: "forged" })
        .success,
    ).toBe(false);
    expect(sections.profile.shape.logo.safeParse("<svg/>").success).toBe(false);
    expect(
      sections.hours.safeParse({
        week: Array(7).fill(null),
        holidays: ["2025-02-29"],
      }).success,
    ).toBe(false);
    expect(
      sections.digest.safeParse({
        enabled: true,
        sender: "a@a.test",
        recipient: "b@b.test",
        days: [1, 1],
        at: "08:00",
      }).success,
    ).toBe(false);
    for (const section of ["carwash", "rental", "detailing"])
      expect(choice.shape.section.safeParse(section).success).toBe(false);
  });
});
