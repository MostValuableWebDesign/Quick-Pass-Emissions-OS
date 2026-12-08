import { db } from "@/lib/db";
import { environmentStationHash, currentScope } from "@/lib/tenancy/scope";
import { digest } from "../station/report";
import { CERTIFICATE_ANALYZER, CERTIFICATE_STATION } from "./portal-types";

export type CertificatePortalConnection = {
  source: "environment" | "station";
  stationId: string;
  stationLabel: string;
  analyzer: string;
  stationDbId?: string;
  providerKind?: "LIVE" | "TEST_PROVIDER";
};

/** Scope key for cached certificate balance/order audit rows. Matches Quick Pass's original hash. */
export function certificatePortalScope(connection: {
  stationLabel: string;
  analyzer: string;
}): string {
  return digest(`${connection.stationLabel}:${connection.analyzer}`);
}

/**
 * Resolves the active station's verified GCAF portal connection.
 * - Quick Pass uses the environment-owned portal connection when its registered station is active.
 * - Other businesses use their own verified StationGcafConnection (READY) for their designated
 *   certificate station. They never fall back to Quick Pass's credentials or station details.
 */
export async function certificatePortalConnection(): Promise<CertificatePortalConnection | null> {
  const scope = await currentScope();
  if (!scope.certificateAccess || !scope.activeStationHash) return null;

  const envStationId = process.env.GA_STATION_ID?.trim();
  const envStationHash = environmentStationHash();
  if (
    scope.environmentIntegrations &&
    envStationId &&
    envStationHash &&
    scope.activeStationHash === envStationHash &&
    scope.businessStationHashes.includes(envStationHash)
  ) {
    const savedEnvironmentConnection = await db.stationGcafConnection.findFirst({
      where: {
        stationHash: envStationHash,
        verifiedAt: { not: null },
        sealedCredentials: { not: null },
      },
      select: {
        verifiedStationNumber: true,
        verifiedStationLabel: true,
        verifiedAnalyzer: true,
      },
    });
    return {
      source: "environment",
      stationId: savedEnvironmentConnection?.verifiedStationNumber ?? envStationId,
      stationLabel: savedEnvironmentConnection?.verifiedStationLabel ?? CERTIFICATE_STATION,
      analyzer: savedEnvironmentConnection?.verifiedAnalyzer ?? CERTIFICATE_ANALYZER,
      providerKind: "LIVE",
    };
  }

  if (scope.environmentIntegrations) return null;

  const conn = await db.stationGcafConnection.findFirst({
    where: { stationHash: scope.activeStationHash },
    select: {
      stationId: true,
      status: true,
      providerKind: true,
      verifiedAt: true,
      verifiedStationNumber: true,
      verifiedStationLabel: true,
      verifiedAnalyzer: true,
      station: {
        select: { active: true, certificatePortal: true },
      },
    },
  });
  if (
    !conn ||
    !conn.station.active ||
    !conn.station.certificatePortal ||
    conn.status !== "READY" ||
    !conn.verifiedAt ||
    !conn.verifiedStationNumber ||
    !conn.verifiedStationLabel ||
    !conn.verifiedAnalyzer
  ) {
    return null;
  }

  return {
    source: "station",
    stationId: conn.verifiedStationNumber,
    stationLabel: conn.verifiedStationLabel,
    analyzer: conn.verifiedAnalyzer,
    stationDbId: conn.stationId,
    providerKind: conn.providerKind === "TEST_PROVIDER" ? "TEST_PROVIDER" : "LIVE",
  };
}
