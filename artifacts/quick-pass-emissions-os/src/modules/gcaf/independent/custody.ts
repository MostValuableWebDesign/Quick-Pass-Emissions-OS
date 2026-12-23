import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { syntheticEnabled } from "./boundary";

type Binding = { businessId: string; permitId: string; generation: number };
type Secret = { username: string; password: string };
type Sealed = { envelope: string; keyVersion: string };
export interface CredentialCustody {
  issue(binding: Binding): Sealed;
  use<T>(
    binding: Binding,
    version: Sealed,
    operation: (secret: Secret) => Promise<T>,
  ): Promise<T>;
}
const keyVersion = "fixture-1";
function context(b: Binding) {
  if (!syntheticEnabled() || b.businessId === "quick-pass")
    throw Error("Isolated custody required");
  return {
    key: Buffer.from(process.env.GCAF_FIXTURE_KEY!, "hex"),
    aad: Buffer.from(
      JSON.stringify([
        "TEST_PROVIDER",
        keyVersion,
        b.businessId,
        b.permitId,
        b.generation,
      ]),
    ),
  };
}
function open(b: Binding, sealed: Sealed) {
  if (sealed.keyVersion !== keyVersion) throw Error("Unknown custody version");
  const { key, aad } = context(b);
  const bytes = Buffer.from(sealed.envelope, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12), {
    authTagLength: 16,
  });
  decipher.setAAD(aad);
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}

// Synthetic credentials are generated here. No API accepts a real password.
export const fixtureCustody: CredentialCustody = {
  issue(b) {
    const { key, aad } = context(b);
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv, {
      authTagLength: 16,
    });
    cipher.setAAD(aad);
    const encrypted = Buffer.concat([
      cipher.update(randomBytes(48)),
      cipher.final(),
    ]);
    return {
      keyVersion,
      envelope: Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString(
        "base64url",
      ),
    };
  },
  async use(b, sealed, operation) {
    const bytes = open(b, sealed);
    try {
      return await operation({
        username: bytes.subarray(0, 16).toString("hex"),
        password: bytes.subarray(16).toString("hex"),
      });
    } finally {
      bytes.fill(0);
    }
  },
};

// The reconciliation tool verifies the binding without logging cleartext.
export function verifyFixtureEnvelope(row: Binding & Sealed) {
  const bytes = open(row, row);
  bytes.fill(0);
  if (bytes.length !== 48) throw Error("Invalid credential length");
}
