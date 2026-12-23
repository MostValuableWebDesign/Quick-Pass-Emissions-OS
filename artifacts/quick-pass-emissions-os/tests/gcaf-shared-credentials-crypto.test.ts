import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sealSharedGcafCredentials, unsealSharedGcafCredentials } from "../src/modules/gcaf/crypto";

describe("shared GCAF credential encryption", () => {
  beforeEach(() => {
    vi.stubEnv("BETTER_AUTH_SECRET", "gcaf-credential-test-secret-long-enough");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("round-trips credentials without storing readable values", () => {
    const credentials = {
      username: "gcaf-user-fixture",
      password: "gcaf-password-fixture",
    };
    const sealed = sealSharedGcafCredentials(credentials);

    expect(sealed).not.toContain(credentials.username);
    expect(sealed).not.toContain(credentials.password);
    expect(unsealSharedGcafCredentials(sealed)).toEqual(credentials);
  });

  it("rejects modified encrypted data", () => {
    const sealed = sealSharedGcafCredentials({
      username: "gcaf-user-fixture",
      password: "gcaf-password-fixture",
    });
    // Modify an actual byte. Replacing the last encoding character can leave
    // the decoded input unchanged and make this test intermittent.
    const parts = sealed.split(".");
    const body = Buffer.from(parts[3], "base64url");
    body[0] ^= 1;
    parts[3] = body.toString("base64url");
    const tampered = parts.join(".");

    expect(() => unsealSharedGcafCredentials(tampered)).toThrow();
  });
});
