import { syntheticEnabled } from "../gcaf/independent/boundary";

export const identityModels = [
  "AccessIdentity",
  "AccessToken",
  "AccessCode",
  "AccessLogin",
  "AccessMember",
  "AccessStation",
  "AccessInvite",
  "AccessEvent",
  "AccessBinding",
  "AccessAuthority",
];
export function enabled() {
  return (
    (process.env.BETTER_AUTH_SECRET?.length ?? 0) >= 32 &&
    process.env.QP_IDENTITY_MODE === "isolated" &&
    syntheticEnabled() &&
    !process.env.QP_RECOVERY_QUARANTINE &&
    (!process.env.TENANT_DATABASE_URL ||
      process.env.QP_SERVICE_MODE === "restricted") &&
    /^\/drill_[0-9a-f]{32}_test$/.test(
      new URL(process.env.DATABASE_URL!).pathname,
    ) &&
    /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.BETTER_AUTH_URL ?? "") &&
    /^[a-f0-9]{64}$/.test(process.env.QP_IDENTITY_KEY ?? "") &&
    process.env.QP_IDENTITY_KEY !== process.env.GCAF_FIXTURE_KEY &&
    process.env.QP_IDENTITY_KEY !== process.env.BETTER_AUTH_SECRET
  );
}
export class Denied extends Error {
  constructor() {
    super("Workspace access denied");
  }
}
export function requireAccess(v: unknown): asserts v {
  if (!v) throw new Denied();
}
export function operationsEnabled() {
  return enabled() && process.env.QP_OPERATIONS === "1";
}
