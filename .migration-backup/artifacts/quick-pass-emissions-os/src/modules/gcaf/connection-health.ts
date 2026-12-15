import { z } from "zod";
import { currentScope, environmentStationHash } from "@/lib/tenancy/scope";
import { audit, approvalRoles, phase2 } from "@/modules/phase2";
import { db } from "@/lib/db";
import { sharedGcafCredentialsConfigured } from "./shared-credentials";

const PORTAL_AUTH_CHECK_ACTION = "GCAF_PORTAL_AUTHENTICATION_CHECK";
const portalAuthCheckSchema = z.object({
  connected: z.boolean(),
});

/**
 * Save the latest confirmed portal sign-in result for the active business station.
 * A failed sign-in changes only this status marker; cached station data stays intact.
 */
export async function recordGcafPortalAuthentication(
  actorId: string,
  connected: boolean,
  stationHash?: string | null,
) {
  const scope = await currentScope();
  const hash = stationHash ?? scope.activeStationHash;
  if (!hash || !scope.businessStationHashes.includes(hash)) return;

  await phase2(actorId, approvalRoles, async (tx) => {
    const latest = await tx.auditLog.findFirst({
      where: { entityId: hash, action: PORTAL_AUTH_CHECK_ACTION },
      orderBy: { createdAt: "desc" },
      select: { details: true },
    });
    const previous = portalAuthCheckSchema.safeParse(latest?.details);
    if (previous.success && previous.data.connected === connected) return;

    await audit(tx, actorId, PORTAL_AUTH_CHECK_ACTION, hash, {
      connected,
      checkedAt: new Date().toISOString(),
    });
  });
}

/** Null means no live portal sign-in result has been recorded for this station yet. */
export async function readGcafPortalAuthentication(stationHash?: string | null) {
  const scope = await currentScope();
  const hash = stationHash ?? scope.activeStationHash;
  if (!hash || !scope.businessStationHashes.includes(hash)) return null;

  const latest = await db.auditLog.findFirst({
    where: { entityId: hash, action: PORTAL_AUTH_CHECK_ACTION },
    orderBy: { createdAt: "desc" },
    select: { details: true },
  });
  const parsed = portalAuthCheckSchema.safeParse(latest?.details);
  return parsed.success ? parsed.data.connected : null;
}

/**
 * Shared state used by Dashboard, Connect GCAF, and every server-side portal login gate.
 */
export async function designatedStationGcafConnected(): Promise<boolean> {
  const scope = await currentScope();
  const authentication = await readGcafPortalAuthentication(scope.activeStationHash);
  if (authentication === false) return false;

  if (scope.environmentIntegrations) {
    const envHash = environmentStationHash();
    return Boolean(
      envHash &&
      scope.activeStationHash === envHash &&
      scope.businessStationHashes.includes(envHash) &&
      process.env.GA_STATION_ID?.trim() &&
      (await sharedGcafCredentialsConfigured()),
    );
  }

  if (!scope.activeStationHash) return false;
  const connection = await db.stationGcafConnection.findFirst({
    where: { stationHash: scope.activeStationHash },
    select: {
      providerKind: true,
      verifiedAt: true,
      verifiedStationNumber: true,
      verifiedAnalyzer: true,
      sealedCredentials: true,
      station: { select: { active: true, certificatePortal: true } },
    },
  });
  if (
    !connection?.station.active ||
    !connection.station.certificatePortal ||
    !connection.verifiedAt ||
    !connection.verifiedStationNumber ||
    !connection.verifiedAnalyzer
  )
    return false;
  if (connection.providerKind === "TEST_PROVIDER") return Boolean(connection.sealedCredentials);
  return await sharedGcafCredentialsConfigured();
}
