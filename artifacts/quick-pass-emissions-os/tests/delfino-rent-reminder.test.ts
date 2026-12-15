import { describe, expect, it } from "vitest";
import { pendingDelfinoRentReminderMonths } from "../src/modules/dashboard/delfino-rent-reminder";

describe("Delfino monthly rent reminders", () => {
  it("starts in December 2026 and does not show future months", () => {
    expect(pendingDelfinoRentReminderMonths("2026-11-30", [])).toEqual([]);
    expect(pendingDelfinoRentReminderMonths("2026-12-01", [])).toEqual(["2026-12"]);
    expect(pendingDelfinoRentReminderMonths("2027-01-01", [])).toEqual(["2026-12", "2027-01"]);
  });

  it("keeps each uncleared month visible across later months", () => {
    expect(
      pendingDelfinoRentReminderMonths("2027-03-01", [
        "delfino-rent:2026-12",
        "delfino-rent:2027-02",
      ]),
    ).toEqual(["2027-01", "2027-03"]);
  });
});
