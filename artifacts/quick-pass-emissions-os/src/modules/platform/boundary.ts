import { syntheticDatabase } from "@/modules/gcaf/independent/boundary";

export function origin() {
  const e = process.env;
  const url = e.QP_OPERATOR_URL;
  if (
    !url ||
    !syntheticDatabase(url) ||
    !/^http:\/\/localhost:\d{2,5}$/.test(e.QP_OPERATOR_ORIGIN ?? "")
  )
    return;
  const parsed = new URL(url);
  if (
    !e.QP_RECOVERY_QUARANTINE &&
    e.QP_PLATFORM === "isolated" &&
    (e.NODE_ENV === "test" || e.NODE_ENV === "development") &&
    !e.REPLIT_DEPLOYMENT &&
    !e.EXPECTED_DATABASE_ID &&
    !e.TENANT_DATABASE_URL &&
    parsed.username === "qp_console" &&
    /^\/drill_[0-9a-f]{32}_test$/.test(parsed.pathname) &&
    e.QP_OPERATOR_PIN &&
    /^[a-f0-9]{64}$/.test(e.QP_OPERATOR_KEY ?? "") &&
    ![
      e.QP_IDENTITY_KEY,
      e.QP_SUBSCRIPTION_KEY,
      e.BETTER_AUTH_SECRET,
      e.GCAF_FIXTURE_KEY,
    ].includes(e.QP_OPERATOR_KEY) &&
    (e.NODE_ENV === "test" ||
      (e.DATABASE_URL === url && !e.QP_SUBSCRIPTIONS && !e.QP_IDENTITY_MODE))
  )
    return e.QP_OPERATOR_ORIGIN;
}
export const cookie = "qp-operator";
export const stage = "qp-setup";
export const cookieOptions = {
  path: "/platform",
  httpOnly: true,
  sameSite: "strict",
  maxAge: 900,
} as const;
