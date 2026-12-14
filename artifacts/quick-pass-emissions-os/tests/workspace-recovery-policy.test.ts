import { describe, expect, it } from "vitest";
import {
  canStartQuickPassRecoverySession,
  isQuickPassRecoveryWorkspaceEligible,
} from "../src/modules/tenancy/workspace-recovery";

const inactiveOwner = { role: "OWNER", active: false, businessId: null };

describe("Quick Pass workspace recovery policy", () => {
  it("permits only a production owner while no other business exists", () => {
    expect(
      canStartQuickPassRecoverySession({
        isProduction: true,
        user: inactiveOwner,
        businessIds: [],
      }),
    ).toBe(true);
    expect(
      canStartQuickPassRecoverySession({
        isProduction: true,
        user: inactiveOwner,
        businessIds: ["quick-pass"],
      }),
    ).toBe(true);
  });

  it("denies preview, non-owner, active, other-business and multi-business access", () => {
    expect(
      canStartQuickPassRecoverySession({
        isProduction: false,
        user: inactiveOwner,
        businessIds: [],
      }),
    ).toBe(false);
    expect(
      canStartQuickPassRecoverySession({
        isProduction: true,
        user: { ...inactiveOwner, role: "ADMIN" },
        businessIds: [],
      }),
    ).toBe(false);
    expect(
      canStartQuickPassRecoverySession({
        isProduction: true,
        user: { ...inactiveOwner, active: true },
        businessIds: [],
      }),
    ).toBe(false);
    expect(
      isQuickPassRecoveryWorkspaceEligible({
        isProduction: true,
        user: inactiveOwner,
        businessIds: ["cedar-lane"],
      }),
    ).toBe(false);
    expect(
      isQuickPassRecoveryWorkspaceEligible({
        isProduction: true,
        user: inactiveOwner,
        businessIds: ["quick-pass", "cedar-lane"],
      }),
    ).toBe(false);
  });
});
