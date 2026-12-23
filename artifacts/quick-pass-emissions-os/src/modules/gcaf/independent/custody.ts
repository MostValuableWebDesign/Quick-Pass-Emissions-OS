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
// Previous material is available ONLY to the offline verifier/rewrapper.
// Runtime use always requires the active version and current DB authorization.
function active() {
  const v = process.env.QP_GCAF_VERSION ?? "fixture-1";
  if (!/^fixture-[1-9][0-9]{0,5}$/.test(v))
    throw Error("Unknown custody version");
  return v;
}
function context(b: Binding, keyVersion: string, offline = false) {
  if (!syntheticEnabled() || b.businessId === "quick-pass")
    throw Error("Isolated custody required");
  const current = active();
  const previous =
    offline &&
    keyVersion !== current &&
    keyVersion === process.env.QP_GCAF_PREVIOUS_VERSION &&
    /^fixture-[1-9][0-9]{0,5}$/.test(keyVersion) &&
    Number(keyVersion.slice(8)) < Number(current.slice(8));
  const key =
    keyVersion === current
      ? process.env.GCAF_FIXTURE_KEY
      : previous
        ? process.env.QP_GCAF_PREVIOUS_KEY
        : undefined;
  if (
    !key ||
    !/^[0-9a-f]{64}$/.test(key) ||
    [
      process.env.QP_IDENTITY_KEY,
      process.env.QP_MAIL_KEY,
      process.env.QP_OPERATOR_KEY,
      process.env.BETTER_AUTH_SECRET,
      process.env.QP_SUBSCRIPTION_KEY,
    ].includes(key) ||
    (previous && key === process.env.GCAF_FIXTURE_KEY)
  )
    throw Error("Invalid custody key");
  return {
    key: Buffer.from(key, "hex"),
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
function open(b: Binding, sealed: Sealed, offline = false) {
  const { key, aad } = context(b, sealed.keyVersion, offline);
  if (!/^[A-Za-z0-9_-]{102}$/.test(sealed.envelope))
    throw Error("Invalid envelope");
  const bytes = Buffer.from(sealed.envelope, "base64url");
  if (bytes.toString("base64url") !== sealed.envelope)
    throw Error("Invalid envelope");
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12), {
    authTagLength: 16,
  });
  decipher.setAAD(aad);
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}

function seal(b: Binding, bytes: Buffer) {
  try {
    const keyVersion = active();
    const { key, aad } = context(b, keyVersion);
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv, {
      authTagLength: 16,
    });
    cipher.setAAD(aad);
    const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
    return {
      keyVersion,
      envelope: Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString(
        "base64url",
      ),
    };
  } finally {
    bytes.fill(0);
  }
}
// Offline only. This returns a candidate envelope, never a new grant or
// credential generation. The custodian must fence revocations before resuming.
export function rewrapFixture(b: Binding, sealed: Sealed) {
  const bytes = open(b, sealed, true);
  if (sealed.keyVersion === active()) {
    bytes.fill(0);
    return sealed;
  }
  return seal(b, bytes);
}
// Synthetic credentials are generated here. No API accepts a real password.
export const fixtureCustody: CredentialCustody = {
  issue(b) {
    return seal(b, randomBytes(48));
  },
  async use(b, sealed, operation) {
    if (process.env.QP_RECOVERY_QUARANTINE) throw Error("Recovery quarantine");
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
  const bytes = open(row, row, true);
  bytes.fill(0);
  if (bytes.length !== 48) throw Error("Invalid credential length");
}
