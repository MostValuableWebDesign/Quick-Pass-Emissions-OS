import { describe, it, expect } from "vitest";
import { businessDate, dueInstant } from "../src/lib/time";
import { canAccessTask, canManageRole, canTransition, overdue } from "../src/lib/policy";
import { dateString, shiftInput } from "../src/lib/validation";
describe("Business calendar", () => {
  it("applies explicit DST gap and overlap policies", () => {
    expect(dueInstant("2026-03-08", "02:30").toISOString()).toBe("2026-03-08T07:30:00.000Z");
    expect(dueInstant("2026-11-01", "01:30").toISOString()).toBe("2026-11-01T05:30:00.000Z");
  });
  it("computes business day independent of host timezone", () => {
    expect(businessDate(new Date("2026-10-10T02:00:00Z"))).toBe("2026-10-09");
  });
});
describe("Authorization and lifecycle", () => {
  it("only management can access tasks", () => {
    expect(canAccessTask("EMPLOYEE")).toBe(false);
    expect(canAccessTask("OWNER")).toBe(true);
    expect(canAccessTask("BOOKKEEPER")).toBe(false);
    expect(canAccessTask("ADMIN")).toBe(true);
  });
  it("only owners grant privileged roles", () => {
    expect(canManageRole("ADMIN", "OWNER")).toBe(false);
    expect(canManageRole("ADMIN", "ADMIN")).toBe(false);
    expect(canManageRole("EMPLOYEE", "EMPLOYEE")).toBe(false);
    expect(canManageRole("OWNER", "ADMIN")).toBe(true);
  });
  it("employees cannot reopen terminal work or cancel", () => {
    expect(canTransition("COMPLETED", "IN_PROGRESS", false)).toBe(false);
    expect(canTransition("PENDING", "CANCELLED", false)).toBe(false);
    expect(canTransition("BLOCKED", "COMPLETED", false)).toBe(false);
    expect(canTransition("COMPLETED", "PENDING", true)).toBe(true);
  });
  it("overdue is live and excludes terminal records", () => {
    const past = new Date("2020-01-01");
    expect(overdue("PENDING", past)).toBe(true);
    expect(overdue("BLOCKED", past)).toBe(true);
    expect(overdue("COMPLETED", past)).toBe(false);
    expect(overdue("CANCELLED", past)).toBe(false);
  });
});
describe("Validation", () => {
  it("rejects impossible dates", () => {
    expect(dateString.safeParse("2026-02-30").success).toBe(false);
  });
  it("rejects backward shifts", () => {
    expect(
      shiftInput.safeParse({
        employeeId: "a",
        date: "2026-01-01",
        startTime: "17:00",
        endTime: "08:00",
        duties: "",
      }).success,
    ).toBe(false);
  });
});
