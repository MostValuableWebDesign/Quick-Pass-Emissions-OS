import { ReplitConnectors } from "@replit/connectors-sdk";
import { db } from "../db";
import { BusinessError, requireRule } from "@/modules/phase2";
import { unsealGcafCredentials } from "@/modules/gcaf/crypto";
import { gcafTransportFor } from "@/modules/gcaf/provider";
import { previewProvisioningEnabled } from "@/modules/setup/provisioning-access";
import { currentScope, environmentStationHash, requireEnvironmentIntegrations } from "./scope";

export type PortalLoginCredentials = {
  username: string;
  password: string;
  transport?: typeof fetch;
};

/**
 * Provider connections configured for this environment (Gmail, Stripe, Resend, Google, Seam,
 * the state station portal) belong to the Quick Pass workspace. Every other business starts
 * with no connections, so these helpers refuse before any provider request is made.
 */
export async function environmentConnectors() {
  await requireEnvironmentIntegrations();
  return new ReplitConnectors();
}

async function resolveStationGcafLogin(
  requireCertificateStation: boolean,
): Promise<PortalLoginCredentials> {
  const scope = await currentScope();
  const envHash = environmentStationHash();
  if (scope.environmentIntegrations && envHash && scope.activeStationHash === envHash) {
    const override = await db.stationGcafConnection.findFirst({
      where: {
        stationHash: envHash,
        status: "READY",
        verifiedAt: { not: null },
        sealedCredentials: { not: null },
      },
      select: { stationId: true, sealedCredentials: true },
    });
    if (override?.sealedCredentials) {
      const credentials = unsealGcafCredentials(
        scope.businessId,
        override.stationId,
        override.sealedCredentials,
      );
      return { username: credentials.username, password: credentials.password };
    }
    return {
      username: process.env.GA_DASHBOARD_USERNAME ?? "",
      password: process.env.GA_DASHBOARD_PASSWORD ?? "",
    };
  }

  // Never fall back to Quick Pass environment credentials for any other business or station.
  requireRule(
    !scope.environmentIntegrations && scope.activeStationHash,
    "This station does not have a verified GCAF connection yet.",
  );

  const conn = await db.stationGcafConnection.findFirst({
    where: { stationHash: scope.activeStationHash },
    select: {
      stationId: true,
      providerKind: true,
      sealedCredentials: true,
      verifiedAt: true,
      verifiedStationNumber: true,
      verifiedAnalyzer: true,
      station: { select: { name: true, active: true, certificatePortal: true } },
    },
  });
  requireRule(
    conn &&
      conn.station.active &&
      conn.verifiedAt &&
      conn.sealedCredentials &&
      conn.verifiedStationNumber &&
      conn.verifiedAnalyzer &&
      (!requireCertificateStation || conn.station.certificatePortal),
    "This station does not have a verified GCAF connection yet.",
  );

  const creds = unsealGcafCredentials(scope.businessId, conn.stationId, conn.sealedCredentials);
  const providerKind = conn.providerKind === "TEST_PROVIDER" ? "TEST_PROVIDER" : "LIVE";
  if (providerKind === "TEST_PROVIDER" && !previewProvisioningEnabled()) {
    throw new BusinessError("Preview test provider is not available in production.");
  }

  return {
    username: creds.username,
    password: creds.password,
    transport: gcafTransportFor({
      providerKind,
      stationNumber: conn.verifiedStationNumber,
      stationName: conn.station.name,
      analyzer: conn.verifiedAnalyzer,
      testScenario: creds.testScenario,
      attemptScopeKey: `${scope.businessId}:${conn.stationId}`,
    }),
  };
}

/** State portal sign-in for the active verified station (environment for Quick Pass, per-station otherwise). */
export async function stationPortalLogin(): Promise<PortalLoginCredentials> {
  return resolveStationGcafLogin(false);
}

/** Certificate (GCAF) portal access for the active verified certificate station. */
export async function certificatePortalLogin(): Promise<PortalLoginCredentials> {
  return resolveStationGcafLogin(true);
}
