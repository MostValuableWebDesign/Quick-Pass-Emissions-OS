import { hasEnvironmentIntegrations, requireEnvironmentIntegrations } from "@/lib/tenancy/scope";
import { db } from "@/lib/db";
import { unsealSharedGcafCredentials, type SharedGcafCredentials } from "./crypto";
import { BusinessError } from "../phase2";

export const SHARED_GCAF_CREDENTIAL_ID = "app-wide";

type CredentialEnvironment = Record<string, string | undefined>;

/** The encrypted app-wide value takes precedence; environment secrets remain a fallback. */
export async function sharedGcafCredentialsConfigured(env: CredentialEnvironment = process.env) {
  if (!(await hasEnvironmentIntegrations())) return false;
  if (env.GA_DASHBOARD_USERNAME?.trim() && env.GA_DASHBOARD_PASSWORD) return true;
  const saved = await db.sharedGcafCredential.findUnique({
    where: { id: SHARED_GCAF_CREDENTIAL_ID },
    select: { id: true },
  });
  return Boolean(saved);
}

/** Resolve the app-wide portal login without exposing it to client components. */
export async function sharedGcafCredentials(
  env: CredentialEnvironment = process.env,
): Promise<SharedGcafCredentials> {
  await requireEnvironmentIntegrations();
  const saved = await db.sharedGcafCredential.findUnique({
    where: { id: SHARED_GCAF_CREDENTIAL_ID },
    select: { sealedCredentials: true },
  });
  if (saved) return unsealSharedGcafCredentials(saved.sealedCredentials);

  const username = env.GA_DASHBOARD_USERNAME?.trim() ?? "";
  const password = env.GA_DASHBOARD_PASSWORD ?? "";
  if (!username || !password) {
    throw new BusinessError(
      "The shared app GCAF login is not configured. An owner must enter its username and password.",
    );
  }
  return { username, password };
}
