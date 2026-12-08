import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { requireRule } from "../phase2";

export type SealedGcafCredentials = {
  username: string;
  password: string;
  stationNumber: string;
  analyzer: string;
  testScenario?: string;
};

function key() {
  const secret = process.env.BETTER_AUTH_SECRET;
  requireRule(
    secret && secret.length >= 32,
    "A stable BETTER_AUTH_SECRET is required to protect station connection credentials.",
  );
  return Buffer.from(hkdfSync("sha256", secret, "quick-pass-gcaf-v1", "gcaf-credentials", 32));
}

function aad(businessId: string, stationId: string) {
  return Buffer.from(`gcaf:${businessId}:${stationId}`);
}

export function sealGcafCredentials(
  businessId: string,
  stationId: string,
  payload: SealedGcafCredentials,
) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(aad(businessId, stationId));
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    body.toString("base64url"),
  ].join(".");
}

export function unsealGcafCredentials(
  businessId: string,
  stationId: string,
  sealed: string,
): SealedGcafCredentials {
  const [version, iv, tag, body] = sealed.split(".");
  requireRule(
    version === "v1" && body,
    "Saved station credentials are unavailable. Re-enter credentials to reconnect.",
  );
  const cipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  cipher.setAAD(aad(businessId, stationId));
  cipher.setAuthTag(Buffer.from(tag, "base64url"));
  return JSON.parse(
    Buffer.concat([cipher.update(Buffer.from(body, "base64url")), cipher.final()]).toString("utf8"),
  ) as SealedGcafCredentials;
}
