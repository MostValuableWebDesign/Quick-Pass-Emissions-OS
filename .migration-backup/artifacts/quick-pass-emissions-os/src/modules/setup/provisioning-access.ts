const QUICK_PASS_BUSINESS_ID = "quick-pass";

type ProvisioningUser = { role: string; businessId: string | null };
type ProvisioningEnvironment = {
  NODE_ENV?: string;
  REPLIT_DEPLOYMENT?: string;
};

/** Preview self-registration and workspace creation stay disabled in production until approved. */
export function previewProvisioningEnabled(env: ProvisioningEnvironment = process.env) {
  return env.NODE_ENV !== "production" && !env.REPLIT_DEPLOYMENT;
}

/** Only a signed-in Owner of the original Quick Pass workspace can provision a tenant. */
export function canProvisionBusiness(
  user: ProvisioningUser,
  env: ProvisioningEnvironment = process.env,
): user is ProvisioningUser & { role: "OWNER"; businessId: string } {
  return (
    previewProvisioningEnabled(env) &&
    user.role === "OWNER" &&
    user.businessId === QUICK_PASS_BUSINESS_ID
  );
}
