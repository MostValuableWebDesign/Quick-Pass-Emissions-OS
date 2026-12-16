import { describe, it, expect } from "vitest";
import { movementInput } from "../src/modules/chemicals/service";
import { unverifiedVendorInput, vendorInput } from "../src/modules/maintenance/validation";
describe("Phase 3 calendar, money and validation", () => {
  it("rejects missing verification contacts", () => {
    expect(
      vendorInput.safeParse({
        version: 0,
        name: "Vendor",
        contact: "Support",
        phone: "",
        email: "",
        services: "Services",
        reference: "ref",
        verifiedDate: "2026-01-01",
        active: true,
        reason: "checked",
      }).success,
    ).toBe(false);
  });
  it("allows only vendor name and phone to be required for an unverified vendor", () => {
    const minimal = { name: "New vendor", phone: "555-0100" };
    expect(unverifiedVendorInput.safeParse(minimal).success).toBe(true);
    expect(unverifiedVendorInput.safeParse({ ...minimal, phone: "555-fixture" }).success).toBe(
      false,
    );
    expect(unverifiedVendorInput.safeParse({ ...minimal, email: "not-an-email" }).success).toBe(
      false,
    );
    expect(unverifiedVendorInput.safeParse({ name: "", phone: "555-0100" }).success).toBe(false);
    expect(unverifiedVendorInput.safeParse({ name: "New vendor", phone: "" }).success).toBe(false);
    const forged = unverifiedVendorInput.parse({
      ...minimal,
      active: false,
      verifiedDate: "2026-10-01",
    });
    expect(forged).not.toHaveProperty("active");
    expect(forged).not.toHaveProperty("verifiedDate");
  });
  it("rejects fractional/overflow stock and preserves explicit zero physical counts", () => {
    const m = {
      id: "item",
      version: 0,
      kind: "RECONCILE",
      quantity: 0,
      date: "2026-10-01",
      reference: "ref",
      reason: "Count",
    };
    expect(movementInput.safeParse(m).success).toBe(true);
    expect(movementInput.safeParse({ ...m, quantity: 0.5 }).success).toBe(false);
    expect(movementInput.safeParse({ ...m, quantity: 2000000001 }).success).toBe(false);
  });
});
