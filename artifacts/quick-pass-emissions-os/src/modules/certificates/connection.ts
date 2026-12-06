import { environmentStationHash, currentScope } from "@/lib/tenancy/scope";
import { CERTIFICATE_ANALYZER, CERTIFICATE_STATION } from "./portal-types";

export type CertificatePortalConnection = {
  stationId: string;
  stationLabel: string;
  analyzer: string;
};

/**
 * The environment-owned portal credentials are usable only when the current workspace and
 * selected station match that saved connection. New businesses stay disconnected by default.
 */
export async function certificatePortalConnection(): Promise<CertificatePortalConnection | null> {
  const scope = await currentScope();
  const stationId = process.env.GA_STATION_ID?.trim();
  const stationHash = environmentStationHash();
  if (
    !scope.environmentIntegrations ||
    !scope.certificateAccess ||
    !stationId ||
    !stationHash ||
    scope.activeStationHash !== stationHash ||
    !scope.businessStationHashes.includes(stationHash)
  )
    return null;
  return { stationId, stationLabel: CERTIFICATE_STATION, analyzer: CERTIFICATE_ANALYZER };
}
