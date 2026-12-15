import { describe, expect, it } from "vitest";
import {
  canProvisionBusiness,
  previewProvisioningEnabled,
} from "@/modules/setup/provisioning-access";

describe("preview business provisioning access", () => {
  const owner = { role: "OWNER", businessId: "quick-pass" };

  it("allows only an Owner of the original Quick Pass workspace in preview", () => {
    expect(canProvisionBusiness(owner, { NODE_ENV: "development" })).toBe(true);
    expect(canProvisionBusiness({ ...owner, role: "ADMIN" }, { NODE_ENV: "development" })).toBe(
      false,
    );
    expect(
      canProvisionBusiness(
        { ...owner, businessId: "another-business" },
        { NODE_ENV: "development" },
      ),
    ).toBe(false);
  });

  it("fails closed in production and Replit deployments", () => {
    expect(previewProvisioningEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(previewProvisioningEnabled({ NODE_ENV: "development", REPLIT_DEPLOYMENT: "1" })).toBe(
      false,
    );
    expect(canProvisionBusiness(owner, { NODE_ENV: "production" })).toBe(false);
  });
});
