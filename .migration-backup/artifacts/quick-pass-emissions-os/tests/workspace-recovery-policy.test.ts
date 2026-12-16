import { describe, expect, it } from "vitest";
import { isQuickPassRecoveryWorkspaceEligible } from "../src/modules/tenancy/workspace-recovery";

const activeOwner = { role: "OWNER", active: true, businessId: null };

describe("Quick Pass workspace recovery policy", () => {
  it("permits only an active production owner while no other business exists", () => {
    expect(
      isQuickPassRecoveryWorkspaceEligible({
        isProduction: true,
        user: activeOwner,
        businessIds: [],
      }),
    ).toBe(true);
    expect(
      isQuickPassRecoveryWorkspaceEligible({
        isProduction: true,
        user: activeOwner,
        businessIds: ["quick-pass"],
      }),
    ).toBe(true);
  });

  it("denies preview, non-owner, inactive, other-business and multi-business access", () => {
    expect(
      isQuickPassRecoveryWorkspaceEligible({
        isProduction: false,
        user: activeOwner,
        businessIds: [],
      }),
    ).toBe(false);
    expect(
      isQuickPassRecoveryWorkspaceEligible({
        isProduction: true,
        user: { ...activeOwner, role: "ADMIN" },
        businessIds: [],
      }),
    ).toBe(false);
    expect(
      isQuickPassRecoveryWorkspaceEligible({
        isProduction: true,
        user: { ...activeOwner, active: false },
        businessIds: [],
      }),
    ).toBe(false);
    expect(
      isQuickPassRecoveryWorkspaceEligible({
        isProduction: true,
        user: activeOwner,
        businessIds: ["cedar-lane"],
      }),
    ).toBe(false);
    expect(
      isQuickPassRecoveryWorkspaceEligible({
        isProduction: true,
        user: activeOwner,
        businessIds: ["quick-pass", "cedar-lane"],
      }),
    ).toBe(false);
  });
});
