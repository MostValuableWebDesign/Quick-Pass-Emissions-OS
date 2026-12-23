import { ReplitConnectors } from "@replit/connectors-sdk";
import { db } from "../db";
import { BusinessError, requireRule } from "@/modules/phase2";
import { unsealGcafCredentials } from "@/modules/gcaf/crypto";
import { gcafTransportFor } from "@/modules/gcaf/provider";
import { previewProvisioningEnabled } from "@/modules/setup/provisioning-access";
import { sharedGcafCredentials } from "@/modules/gcaf/shared-credentials";
import { designatedStationGcafConnected } from "@/modules/gcaf/connection-health";
import { currentScope, environmentStationHash, requireEnvironmentIntegrations } from "./scope";

export type PortalLoginCredentials = {
  username: string;
  password: string;
  transport?: typeof fetch;
};

/**
 * Gmail, Stripe, Resend, Google and Seam connectors belong to Quick Pass. The GCAF portal login
 * is also limited to the original managed station. Preview uses tenant-bound test credentials.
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
  requireRule(
    scope.activeStationHash,
    "This station does not have a verified GCAF connection yet.",
  );

  const station = await db.station.findFirst({
    where: { stationHash: scope.activeStationHash, active: true },
    select: { id: true, certificatePortal: true },
  });
  const conn = await db.stationGcafConnection.findFirst({
    where: { stationHash: scope.activeStationHash, verifiedAt: { not: null } },
    select: {
      stationId: true,
      providerKind: true,
      sealedCredentials: true,
      verifiedAt: true,
      verifiedStationNumber: true,
      verifiedAnalyzer: true,
      station: { select: { name: true, active: true } },
    },
  });
  const environmentStation = Boolean(
    scope.environmentIntegrations && envHash && scope.activeStationHash === envHash,
  );
  requireRule(
    station &&
      (environmentStation ||
        (conn?.station.active && conn.verifiedStationNumber && conn.verifiedAnalyzer)) &&
      (!requireCertificateStation || station.certificatePortal || environmentStation),
    "This station does not have a verified GCAF connection yet.",
  );
  requireRule(
    await designatedStationGcafConnected(),
    "GCAF is not connected. A business owner must verify the shared login in Settings → Connect GCAF before refreshing station data.",
  );

  if (conn?.providerKind === "TEST_PROVIDER" && conn.sealedCredentials) {
    const creds = unsealGcafCredentials(scope.businessId, conn.stationId, conn.sealedCredentials);
    if (!previewProvisioningEnabled()) {
      throw new BusinessError("Preview test provider is not available in production.");
    }
    return {
      username: creds.username,
      password: creds.password,
      transport: gcafTransportFor({
        providerKind: "TEST_PROVIDER",
        stationNumber: conn.verifiedStationNumber!,
        stationName: conn.station.name,
        analyzer: conn.verifiedAnalyzer ?? creds.analyzer,
        testScenario: creds.testScenario,
        attemptScopeKey: `${scope.businessId}:${conn.stationId}`,
      }),
    };
  }
  requireRule(
    conn?.providerKind !== "TEST_PROVIDER",
    "The test GCAF connection is incomplete. Reconnect it in preview.",
  );
  await requireEnvironmentIntegrations({ station: true });
  return sharedGcafCredentials();
}

/** State portal sign-in uses one app-wide GCAF login for the active authorized station. */
export async function stationPortalLogin(): Promise<PortalLoginCredentials> {
  return resolveStationGcafLogin(false);
}

/** Certificate (GCAF) portal access for the active verified certificate station. */
export async function certificatePortalLogin(): Promise<PortalLoginCredentials> {
  return resolveStationGcafLogin(true);
}
