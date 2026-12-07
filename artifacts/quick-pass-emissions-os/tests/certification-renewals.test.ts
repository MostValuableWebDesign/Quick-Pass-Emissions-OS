import { describe, expect, it } from "vitest";
import {
  daysUntil,
  filingDeadline,
  renewalDateStatus,
  renewalDateStatusLabel,
  renewalWarningDays,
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

  it("calculates Georgia filing dates and warning windows with calendar days", () => {
    expect(filingDeadline("2027-01-31", true)).toBe("2027-01-01");
    expect(filingDeadline("2027-01-25", true)).toBe("2026-12-26");
    expect(daysUntil("2027-01-25", "2026-12-07")).toBe(49);
    expect(renewalDateStatus("2027-01-25", "2026-12-07", 60, { isGeorgia: true })).toBe(
      "FILING_DEADLINE_APPROACHING",
    );
    expect(filingDeadline("2028-03-31", true)).toBe("2028-03-01");
    expect(filingDeadline("2027-01-31", false)).toBeNull();
    expect(renewalWarningDays(true, null)).toBe(60);
    expect(renewalWarningDays(true, 15)).toBe(30);
    expect(renewalWarningDays(true, 90)).toBe(90);
    expect(renewalWarningDays(false, null)).toBe(30);
  });

  it("separates approaching, passed, submitted, expired, and non-Georgia renewals", () => {
    const expiration = "2027-06-30";
    expect(filingDeadline(expiration, true)).toBe("2027-05-31");
    expect(renewalDateStatus(expiration, "2027-05-01", 60, { isGeorgia: true })).toBe(
      "FILING_DEADLINE_APPROACHING",
    );
    expect(renewalDateStatus(expiration, "2027-05-31", 60, { isGeorgia: true })).toBe(
      "FILING_DEADLINE_APPROACHING",
    );
    expect(renewalDateStatus(expiration, "2027-06-01", 60, { isGeorgia: true })).toBe(
      "FILING_DEADLINE_PASSED",
    );
    expect(
      renewalDateStatus(expiration, "2027-06-01", 60, {
        isGeorgia: true,
        applicationSubmittedOn: "2027-06-01",
      }),
    ).toBe("APPLICATION_SUBMITTED");
    expect(
      renewalDateStatus(expiration, "2027-06-02", 60, {
        isGeorgia: true,
        applicationSubmittedOn: "2027-06-01",
      }),
    ).toBe("APPLICATION_SUBMITTED");
    expect(
      renewalDateStatus(expiration, "2027-06-01", 60, {
        isGeorgia: true,
        applicationSubmittedOn: "2027-06-02",
      }),
    ).toBe("NEEDS_REVIEW");
    expect(renewalDateStatus(expiration, "2027-07-01", 60, { isGeorgia: true })).toBe("EXPIRED");
    expect(renewalDateStatus(expiration, "2027-05-01", 30)).toBe("CURRENT");
    expect(renewalDateStatusLabel("FILING_DEADLINE_APPROACHING", 60)).toBe(
      "Filing deadline approaching",
    );
    expect(renewalDateStatusLabel("FILING_DEADLINE_PASSED", 29)).toBe("Filing deadline passed");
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
