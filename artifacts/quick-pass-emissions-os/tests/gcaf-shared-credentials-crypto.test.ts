import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  sealSharedGcafCredentials,
  unsealSharedGcafCredentials,
} from "../src/modules/gcaf/crypto";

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
    const credentials = {
      username: "gcaf-user-fixture",
      password: "gcaf-password-fixture",
    };
    const sealed = sealSharedGcafCredentials(credentials);
    expect(unsealSharedGcafCredentials(sealed)).toEqual(credentials);

    const [version, iv, tag, encodedCiphertext] = sealed.split(".");
    expect(version).toBe("v1");
    expect(iv).toBeTruthy();
    expect(tag).toBeTruthy();
    expect(encodedCiphertext).toBeTruthy();
    const ciphertext = Buffer.from(encodedCiphertext!, "base64url");
    expect(ciphertext.length).toBeGreaterThan(0);
    ciphertext[0] = ciphertext[0]! ^ 0x01;
    const tampered = [version, iv, tag, ciphertext.toString("base64url")].join(
      ".",
    );

    expect(() => unsealSharedGcafCredentials(tampered)).toThrow();
  });
});
