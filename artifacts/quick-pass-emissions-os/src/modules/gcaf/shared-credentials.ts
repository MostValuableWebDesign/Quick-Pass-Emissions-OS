import { BusinessError } from "../phase2";

export function sharedGcafCredentialsConfigured() {
  return Boolean(process.env.GA_DASHBOARD_USERNAME?.trim() && process.env.GA_DASHBOARD_PASSWORD);
}

export function sharedGcafCredentials() {
  const username = process.env.GA_DASHBOARD_USERNAME?.trim() ?? "";
  const password = process.env.GA_DASHBOARD_PASSWORD ?? "";
  if (!username || !password) {
    throw new BusinessError(
      "The shared app GCAF login is not configured. Add its username and password to Replit Secrets.",
    );
  }
  return { username, password };
}
