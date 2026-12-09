import { certificatePortalLogin } from "@/lib/tenancy/integrations";
import { cache } from "react";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit, phase2, approvalRoles, BusinessError, type Tx } from "../phase2";
import { digest } from "../station/report";
import { fetchCertificateBalance } from "./portal-source";
import { PortalSession } from "../station/portal-client";
import { businessDate } from "@/lib/time";
import type { SourceRefreshStatus } from "@/lib/source-refresh";
import {
  CERTIFICATE_ANALYZER,
  CERTIFICATE_BALANCE_TTL_MS,
  CERTIFICATE_STATION,
  resolveCertificateAlertThreshold,
  type CertificatePortalStatus,
} from "./portal-types";
import { certificatePortalConnection, certificatePortalScope } from "./connection";
import { recordGcafPortalAuthentication } from "@/modules/gcaf/connection-health";
import { isGcafAuthenticationFailure } from "@/modules/gcaf/client-contract";

import { closeRecoveredCertificateIncidents } from "../automation/certificate-email-lifecycle";

export const CERTIFICATE_PORTAL_SCOPE = digest(`${CERTIFICATE_STATION}:${CERTIFICATE_ANALYZER}`);
export const CERTIFICATE_BALANCE_ACTION = "CERTIFICATE_PORTAL_BALANCE";
export const CERTIFICATE_DAILY_START_ACTION = "CERTIFICATE_DAILY_STARTING_BALANCE";
export const CERTIFICATE_THRESHOLD_ACTION = "CERTIFICATE_ALERT_THRESHOLD_V2";
export const LEGACY_CERTIFICATE_THRESHOLD_ACTION = "CERTIFICATE_ALERT_THRESHOLD";
const START = "CERTIFICATE_PORTAL_LOOKUP_STARTED";
const FAIL = "CERTIFICATE_PORTAL_LOOKUP_FAILED";
const TTL = CERTIFICATE_BALANCE_TTL_MS;
export const certificateThresholdSchema = z
  .union([z.number(), z.string().trim().regex(/^\d+$/)])
  .transform(Number)
  .pipe(z.number().int().min(0).max(1_000_000));
function balanceSchemaFor(stationLabel: string, analyzer: string) {
  return z.object({
    balance: z.number().int().min(0).max(2_000_000_000),
    checkedAt: z.string().datetime(),
    station: z.literal(stationLabel),
    analyzer: z.literal(analyzer),
  });
}
const dailyStartSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  balance: z.number().int().min(0).max(2_000_000_000),
});

export async function readCertificatePortalStatusFrom(
  client: Pick<Tx, "auditLog">,
  now = new Date(),
): Promise<CertificatePortalStatus> {
  const connection = await certificatePortalConnection();
  if (!connection)
    return {
      connected: false,
      station: null,
      analyzer: null,
      balance: null,
      startingBalance: null,
      checkedAt: null,
      threshold: resolveCertificateAlertThreshold(null, null),
      error: "GCAF not connected.",
    };
  const portalScope = certificatePortalScope(connection);
  const today = businessDate(now);
  const [snapshot, setting, legacySetting, failure, dailyStart] = await Promise.all([
    client.auditLog.findFirst({
      where: { entityId: portalScope, action: CERTIFICATE_BALANCE_ACTION },
      orderBy: { createdAt: "desc" },
    }),
    client.auditLog.findFirst({
      where: { entityId: portalScope, action: CERTIFICATE_THRESHOLD_ACTION },
      orderBy: { createdAt: "desc" },
    }),
    client.auditLog.findFirst({
      where: { entityId: portalScope, action: LEGACY_CERTIFICATE_THRESHOLD_ACTION },
      orderBy: { createdAt: "desc" },
    }),
    client.auditLog.findFirst({
      where: { entityId: portalScope, action: FAIL },
      orderBy: { createdAt: "desc" },
    }),
    client.auditLog.findFirst({
      where: {
        entityId: portalScope,
        action: CERTIFICATE_DAILY_START_ACTION,
        details: { path: ["date"], equals: today },
      },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const parsed = balanceSchemaFor(connection.stationLabel, connection.analyzer).safeParse(
    snapshot?.details,
  );
  const parsedDailyStart = dailyStartSchema.safeParse(dailyStart?.details);
  const config = z.object({ threshold: certificateThresholdSchema }).safeParse(setting?.details);
  const legacyConfig = z
    .object({ threshold: certificateThresholdSchema })
    .safeParse(legacySetting?.details);
  const failed = failure && (!snapshot || failure.createdAt > snapshot.createdAt);
  return {
    connected: true,
    station: connection.stationLabel,
    analyzer: connection.analyzer,
    balance: parsed.success ? parsed.data.balance : null,
    startingBalance: parsedDailyStart.success ? parsedDailyStart.data.balance : null,
    checkedAt: parsed.success ? parsed.data.checkedAt : null,
    threshold: resolveCertificateAlertThreshold(
      config.success ? config.data.threshold : null,
      legacyConfig.success ? legacyConfig.data.threshold : null,
    ),
    ...(failed
      ? { error: "The last portal check failed. Any saved balance may be out of date." }
      : {}),
  };
}

/** Cache only: never performs a portal login just to render the server layout. */
export async function readCertificatePortalStatus(
  now = new Date(),
): Promise<CertificatePortalStatus> {
  return readCertificatePortalStatusFrom(db, now);
}

export const readCertificatePortalStatusForRender = cache(readCertificatePortalStatus);

export async function refreshCertificateBalance(
  actorId: string,
  force = false,
): Promise<CertificatePortalStatus & { sourceStatus: SourceRefreshStatus }> {
  const initial = await readCertificatePortalStatus();
  if (!initial.connected) return { ...initial, sourceStatus: "blocked" };
  const connection = await certificatePortalConnection();
  if (!connection)
    return {
      ...initial,
      connected: false,
      station: null,
      analyzer: null,
      balance: null,
      startingBalance: null,
      checkedAt: null,
      error: "GCAF not connected.",
      sourceStatus: "blocked",
    };
  const portalScope = certificatePortalScope(connection);
  const now = Date.now();
  const fresh = initial.checkedAt && now - Date.parse(initial.checkedAt) < TTL;
  const allowed = await phase2(actorId, approvalRoles, async (tx) => {
    const recent = await tx.auditLog.findFirst({
      where: {
        entityId: portalScope,
        action: { in: [START, CERTIFICATE_BALANCE_ACTION, FAIL] },
      },
      orderBy: { createdAt: "desc" },
    });
    if (!force && fresh && !initial.error) return false;
    // Lease covers the bounded read; do not start overlapping portal sessions.
    if (recent?.action === START && now - recent.createdAt.getTime() < 90_000) return false;
    if (recent && now - recent.createdAt.getTime() < 15_000) return false;
    if (!force && recent?.action === FAIL && now - recent.createdAt.getTime() < TTL) return false;
    await audit(tx, actorId, START, portalScope, {
      station: connection.stationLabel,
      analyzer: connection.analyzer,
    });
    return true;
  });
  if (!allowed)
    return force
      ? {
          ...initial,
          error:
            "A portal check is running or was just completed. Showing the saved balance; try again shortly.",
          sourceStatus: "blocked" as const,
        }
      : {
          ...initial,
          sourceStatus: (fresh && !initial.error ? "cached" : "blocked") as SourceRefreshStatus,
        };
  let sourceStatus: SourceRefreshStatus = "source";
  try {
    const login = await certificatePortalLogin();
    const balance = await fetchCertificateBalance(
      { username: login.username, password: login.password },
      connection,
      new PortalSession(login.transport ?? fetch, true, false),
    );
    try {
      await recordGcafPortalAuthentication(actorId, true);
    } catch (error) {
      console.error(
        "GCAF portal authentication status could not be saved",
        error instanceof Error ? error.name : "",
      );
    }
    const checkedAt = new Date().toISOString();
    const date = businessDate(new Date(checkedAt));
    await phase2(actorId, approvalRoles, async (tx) => {
      const dailyStart = await tx.auditLog.findFirst({
        where: {
          entityId: portalScope,
          action: CERTIFICATE_DAILY_START_ACTION,
          details: { path: ["date"], equals: date },
        },
        orderBy: { createdAt: "asc" },
      });
      await audit(tx, actorId, CERTIFICATE_BALANCE_ACTION, portalScope, {
        balance,
        checkedAt,
        station: connection.stationLabel,
        analyzer: connection.analyzer,
      });
      if (!dailyStart)
        await audit(tx, actorId, CERTIFICATE_DAILY_START_ACTION, portalScope, {
          date,
          balance,
          checkedAt,
          station: connection.stationLabel,
          analyzer: connection.analyzer,
        });
      await closeRecoveredCertificateIncidents(
        tx,
        portalScope,
        await readCertificatePortalStatusFrom(tx),
        new Date(),
      );
    });
  } catch (error) {
    sourceStatus = "failed";
    if (error instanceof BusinessError && isGcafAuthenticationFailure(error.message)) {
      try {
        await recordGcafPortalAuthentication(actorId, false);
      } catch (statusError) {
        console.error(
          "GCAF portal authentication status could not be saved",
          statusError instanceof Error ? statusError.name : "",
        );
      }
    }
    await phase2(actorId, approvalRoles, async (tx) => {
      await audit(tx, actorId, FAIL, portalScope, {
        message:
          error instanceof BusinessError ? error.message : "Certificate balance lookup failed.",
      });
    });
  }
  return { ...(await readCertificatePortalStatus()), sourceStatus };
}

export async function saveCertificateAlertThreshold(actorId: string, input: unknown) {
  const threshold = certificateThresholdSchema.parse(input);
  await phase2(actorId, ["OWNER"], async (tx) => {
    const connection = await certificatePortalConnection();
    if (!connection) throw new BusinessError("GCAF not connected.");
    await audit(tx, actorId, CERTIFICATE_THRESHOLD_ACTION, certificatePortalScope(connection), {
      threshold,
    });
  });
}
