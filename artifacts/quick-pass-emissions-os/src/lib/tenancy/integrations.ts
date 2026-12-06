import { ReplitConnectors } from "@replit/connectors-sdk";
import { requireEnvironmentIntegrations } from "./scope";

/**
 * Provider connections configured for this environment (Gmail, Stripe, Resend, Google, Seam,
 * the state station portal) belong to the Quick Pass workspace. Every other business starts
 * with no connections, so these helpers refuse before any provider request is made.
 */
export async function environmentConnectors() {
  await requireEnvironmentIntegrations();
  return new ReplitConnectors();
}

/** State portal sign-in for the environment's own station only. */
export async function stationPortalLogin() {
  await requireEnvironmentIntegrations({ station: true });
  return {
    username: process.env.GA_DASHBOARD_USERNAME ?? "",
    password: process.env.GA_DASHBOARD_PASSWORD ?? "",
  };
}

/** Certificate (GCAF) portal access is tied to the environment's business, not one station. */
export async function certificatePortalLogin() {
  await requireEnvironmentIntegrations({ station: true });
  return {
    username: process.env.GA_DASHBOARD_USERNAME ?? "",
    password: process.env.GA_DASHBOARD_PASSWORD ?? "",
  };
}
