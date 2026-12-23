import { setupEnabled } from "../onboarding/boundary";
import { requireAccess } from "../identity/boundary";

export function billingEnabled() {
  const key = process.env.QP_SUBSCRIPTION_KEY;
  return (
    setupEnabled() &&
    ["synthetic", "stripe-test"].includes(process.env.QP_SUBSCRIPTIONS ?? "") &&
    !!key &&
    /^[a-f0-9]{64}$/.test(key) &&
    ![
      process.env.QP_IDENTITY_KEY,
      process.env.GCAF_FIXTURE_KEY,
      process.env.BETTER_AUTH_SECRET,
    ].includes(key)
  );
}
export function signingKey() {
  requireAccess(billingEnabled());
  return Buffer.from(process.env.QP_SUBSCRIPTION_KEY!, "hex");
}
