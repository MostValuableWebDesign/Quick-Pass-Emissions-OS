import { BusinessError } from "../phase2";

export function sharedGcafCredentialsConfigured() {
  return Boolean(process.env.GA_DASHBOARD_USERNAME?.trim() && process.env.GA_DASHBOARD_PASSWORD);
}

export function sharedGcafCredentials() {
  const username = process.env.GA_DASHBOARD_USERNAME?.trim() ?? "";
  const password = process.env.GA_DASHBOARD_PASSWORD ?? "";
  if (!username || !password) {
    throw new BusinessError(
      "The shared app GCAF login is not configured. Ask the app administrator to add its username and password.",
    );
  }
  return { username, password };
}
