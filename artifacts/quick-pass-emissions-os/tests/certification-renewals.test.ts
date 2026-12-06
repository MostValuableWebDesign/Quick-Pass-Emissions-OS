import { describe, expect, it } from "vitest";
import {
  daysUntil,
  renewalDateStatus,
  renewalDateStatusLabel,
  sortRenewals,
} from "../src/modules/renewals/rules";

describe("certification renewal date status", () => {
  const today = "2026-10-10";

  it("distinguishes expired, due soon, current, missing, and invalid dates", () => {
    expect(renewalDateStatus("2026-10-09", today, 30)).toBe("EXPIRED");
    expect(renewalDateStatus(today, today, 30)).toBe("DUE_SOON");
    expect(renewalDateStatus("2026-11-09", today, 30)).toBe("DUE_SOON");
    expect(renewalDateStatus("2026-11-10", today, 30)).toBe("CURRENT");
    expect(renewalDateStatus(null, today, 30)).toBe("MISSING");
    expect(renewalDateStatus("2026-02-30", today, 30)).toBe("NEEDS_REVIEW");
  });

  it("shows understandable day counts and sorts overdue and nearest dates first", () => {
    expect(daysUntil("2026-10-12", today)).toBe(2);
    expect(renewalDateStatusLabel("EXPIRED", -1)).toBe("Expired yesterday");
    expect(renewalDateStatusLabel("DUE_SOON", 0)).toBe("Expires today");
    expect(renewalDateStatusLabel("MISSING", null)).toBe("Expiration date missing");
    const rows = [
      { title: "Missing", expirationDate: null, dateStatus: "MISSING" as const },
      {
        title: "Later due soon",
        expirationDate: "2026-10-20",
        dateStatus: "DUE_SOON" as const,
      },
      { title: "Expired", expirationDate: "2026-10-01", dateStatus: "EXPIRED" as const },
      { title: "Soonest due", expirationDate: "2026-10-11", dateStatus: "DUE_SOON" as const },
      { title: "Current", expirationDate: "2027-01-01", dateStatus: "CURRENT" as const },
    ];
    expect(sortRenewals(rows).map((row) => row.title)).toEqual([
      "Expired",
      "Soonest due",
      "Later due soon",
      "Current",
      "Missing",
    ]);
  });
});
