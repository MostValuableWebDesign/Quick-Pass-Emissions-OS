import { z } from "zod";
import { db } from "@/lib/db";
import { systemDb } from "@/lib/system-db";
import { currentScope, environmentStationHash } from "@/lib/tenancy/scope";
import { addDays, businessDate } from "@/lib/time";
import { previewProvisioningEnabled } from "@/modules/setup/provisioning-access";
import { inStation, stationNumberHash } from "@/modules/setup/service";
import { audit, BusinessError, phase2, requireRule } from "../phase2";
import { certificatePortalScope } from "../certificates/connection";
import { CERTIFICATE_BALANCE_ACTION, CERTIFICATE_DAILY_START_ACTION } from "../certificates/portal";
import { CERTIFICATE_ANALYZER } from "../certificates/portal-types";
import { fetchCertificateBalance } from "../certificates/portal-source";
import { CERTIFICATE_HISTORY_ACTION } from "../certificates/order-history";
import { fetchCertificateOrderHistory } from "../certificates/order-history-source";
import { dashboardDaySchema } from "../station/dashboard-service";
import { PortalSession, portalRangeDays } from "../station/portal-client";
import { sealGcafCredentials, sealSharedGcafCredentials, unsealGcafCredentials } from "./crypto";
import { gcafTransportFor, verifyGcafStationConnection } from "./provider";
import {
  SHARED_GCAF_CREDENTIAL_ID,
  sharedGcafCredentials,
  sharedGcafCredentialsConfigured,
} from "./shared-credentials";
import { isGcafTestScenario } from "./test-provider";
import { readGcafPortalAuthentication, recordGcafPortalAuthentication } from "./connection-health";
import {
  GCAF_STATUS_LABELS,
  type GcafImportStatus,
  type GcafProviderKind,
  type GcafSetupStatus,
  type GcafSetupView,
} from "./client-contract";
export {
  GCAF_STATUS_LABELS,
  type GcafImportStatus,
  type GcafProviderKind,
  type GcafSetupStatus,
  type GcafSetupView,
} from "./client-contract";

const SNAPSHOT_ACTION = "STATION_PERFORMANCE_DAY_CACHED";

const connectInputSchema = z.object({
  stationId: z.string().trim().min(1).max(100),
  stationNumber: z
    .string()
    .trim()
    .toUpperCase()
    .min(2, "Enter the GCAF state station number (for example GA123456).")
    .max(40)
    .regex(/^[A-Z0-9_-]+$/, "Station numbers use letters, numbers, dashes, or underscores."),
  analyzer: z
    .string()
    .trim()
    .toUpperCase()
    .min(2, "Enter the GCAF analyzer ID (for example HT111411).")
    .max(40)
    .regex(/^[A-Z0-9_-]+$/, "Analyzer IDs use letters, numbers, dashes, or underscores."),
  providerKind: z.enum(["LIVE", "TEST_PROVIDER"]).default("LIVE"),
  testScenario: z.string().trim().max(64).optional(),
});

const environmentRefreshInputSchema = z.object({
  stationId: z.string().trim().min(1).max(100),
});

const retryInputSchema = z.object({
  stationId: z.string().trim().min(1).max(100),
  part: z.enum(["certificates", "inspections", "all"]).default("all"),
});

const requestSetupInputSchema = z.object({
  stationId: z.string().trim().min(1).max(100),
  note: z.string().trim().max(500).default(""),
});

/**
 * Determine whether the active business has a Georgia station requiring GCAF setup.
 * Quick Pass (environmentIntegrations) is never sent back through onboarding.
 */
export async function businessHasGeorgiaStation(): Promise<boolean> {
  const count = await db.station.count({
    where: { active: true, emissionsProgram: "GEORGIA" },
  });
  return count > 0;
}

/**
 * Determine whether the designated GCAF station for the current business is verified and ready.
 */
export async function designatedStationGcafReady(): Promise<boolean> {
  const scope = await currentScope();
  if (scope.environmentIntegrations) return true;
  const station = await db.station.findFirst({
    where: { active: true, certificatePortal: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  if (!station) return false;
  return inStation(station.id, async () => {
    const conn = await db.stationGcafConnection.findFirst({
      where: { stationId: station.id },
      select: {
        status: true,
        verifiedAt: true,
        certificateStatus: true,
        inspectionStatus: true,
      },
    });
    return Boolean(
      conn &&
      conn.status === "READY" &&
      conn.verifiedAt &&
      conn.certificateStatus === "SUCCEEDED" &&
      conn.inspectionStatus === "SUCCEEDED",
    );
  });
}

/**
 * Connection health is shared across GCAF-backed panels and reflects the latest live sign-in.
 * Import completion remains a separate setup/readiness state.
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

/**
 * Safe read-only view of the station's GCAF setup state. Never exposes credentials.
 */
export async function readStationGcafSetupState(
  preferredStationId?: string,
): Promise<GcafSetupView> {
  const scope = await currentScope();
  const sharedLoginConfigured = await sharedGcafCredentialsConfigured();
  const stations = await db.station.findMany({
    where: { active: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      address: true,
      stationHash: true,
      registeredNumber: true,
      certificatePortal: true,
      emissionsProgram: true,
    },
  });

  const envHash = environmentStationHash();
  const target =
    (preferredStationId ? stations.find((s) => s.id === preferredStationId) : null) ??
    (scope.environmentIntegrations ? stations.find((s) => s.stationHash === envHash) : null) ??
    stations.find((s) => s.certificatePortal) ??
    stations.find((s) => s.id === scope.activeStationId) ??
    stations[0] ??
    null;

  const additionalStations = stations
    .filter((s) => target && s.id !== target.id && !s.certificatePortal)
    .map((s) => ({
      id: s.id,
      name: s.name,
      status: "Setup incomplete" as const,
    }));

  const isEnv = Boolean(
    scope.environmentIntegrations && target && envHash && target.stationHash === envHash,
  );

  if (!target) {
    return {
      previewTestProviderAvailable: previewProvisioningEnabled(),
      isEnvironmentConnection: false,
      sharedLoginConfigured,
      hasVerifiedStation: false,
      station: null,
      additionalStations: [],
      status: "NOT_CONNECTED",
      statusLabel: GCAF_STATUS_LABELS.NOT_CONNECTED,
      providerKind: "LIVE",
      verified: null,
      certificates: {
        status: "PENDING",
        balance: null,
        checkedAt: null,
        error: null,
        nextAction: null,
      },
      inspections: {
        status: "PENDING",
        periodStart: null,
        periodEnd: null,
        totalCount: null,
        verifiedEmpty: false,
        checkedAt: null,
        error: null,
        nextAction: null,
      },
      lastError: null,
      nextAction: "Add a station first before connecting GCAF.",
      setupRequest: null,
      canFinish: false,
    };
  }

  if (isEnv) {
    const savedConnection = await inStation(target.id, () =>
      db.stationGcafConnection.findUnique({
        where: { stationId: target.id },
        select: {
          status: true,
          verifiedAt: true,
          verifiedStationNumber: true,
          verifiedStationLabel: true,
          verifiedAnalyzer: true,
          certificateStatus: true,
          certificateBalance: true,
          certificateCheckedAt: true,
          certificateError: true,
          certificateNextAction: true,
          inspectionStatus: true,
          inspectionPeriodStart: true,
          inspectionPeriodEnd: true,
          inspectionTotalCount: true,
          inspectionVerifiedEmpty: true,
          inspectionCheckedAt: true,
          inspectionError: true,
          inspectionNextAction: true,
          lastError: true,
          nextAction: true,
        },
      }),
    );
    const hasVerifiedStation = Boolean(
      savedConnection?.verifiedAt &&
      savedConnection.verifiedStationNumber &&
      savedConnection.verifiedAnalyzer,
    );
    const authenticationFailed = (await readGcafPortalAuthentication(target.stationHash)) === false;
    const status = authenticationFailed
      ? "NEEDS_ATTENTION"
      : hasVerifiedStation
        ? (savedConnection?.status as GcafSetupStatus)
        : "READY";
    const certificateStatus = hasVerifiedStation
      ? (savedConnection?.certificateStatus as GcafImportStatus)
      : "SUCCEEDED";
    const inspectionStatus = hasVerifiedStation
      ? (savedConnection?.inspectionStatus as GcafImportStatus)
      : "SUCCEEDED";
    const verified =
      hasVerifiedStation &&
      savedConnection?.verifiedAt &&
      savedConnection.verifiedStationNumber &&
      savedConnection.verifiedStationLabel &&
      savedConnection.verifiedAnalyzer
        ? {
            at: savedConnection.verifiedAt.toISOString(),
            stationNumber: savedConnection.verifiedStationNumber,
            stationLabel: savedConnection.verifiedStationLabel,
            analyzer: savedConnection.verifiedAnalyzer,
          }
        : {
            at: new Date().toISOString(),
            stationNumber: process.env.GA_STATION_ID?.trim() ?? "",
            stationLabel: target.name,
            analyzer: "Environment connection",
          };
    return {
      previewTestProviderAvailable: previewProvisioningEnabled(),
      isEnvironmentConnection: true,
      sharedLoginConfigured,
      hasVerifiedStation,
      station: {
        id: target.id,
        name: target.name,
        address: target.address,
        registeredNumber: target.registeredNumber,
        certificatePortal: target.certificatePortal,
        emissionsProgram: target.emissionsProgram,
      },
      additionalStations,
      status,
      statusLabel: GCAF_STATUS_LABELS[status],
      providerKind: "LIVE",
      verified,
      certificates: {
        status: certificateStatus,
        balance: hasVerifiedStation ? (savedConnection?.certificateBalance ?? null) : null,
        checkedAt: savedConnection?.certificateCheckedAt?.toISOString() ?? null,
        error: savedConnection?.certificateError ?? null,
        nextAction: savedConnection?.certificateNextAction ?? null,
      },
      inspections: {
        status: inspectionStatus,
        periodStart: savedConnection?.inspectionPeriodStart ?? null,
        periodEnd: savedConnection?.inspectionPeriodEnd ?? null,
        totalCount: hasVerifiedStation ? (savedConnection?.inspectionTotalCount ?? null) : null,
        verifiedEmpty: hasVerifiedStation
          ? (savedConnection?.inspectionVerifiedEmpty ?? false)
          : false,
        checkedAt: savedConnection?.inspectionCheckedAt?.toISOString() ?? null,
        error: savedConnection?.inspectionError ?? null,
        nextAction: savedConnection?.inspectionNextAction ?? null,
      },
      lastError: authenticationFailed
        ? "Unable to sign in with the shared GCAF login."
        : (savedConnection?.lastError ?? null),
      nextAction: authenticationFailed
        ? "Verify the shared GCAF login, then refresh this station."
        : (savedConnection?.nextAction ?? null),
      setupRequest: null,
      canFinish:
        !authenticationFailed &&
        (!hasVerifiedStation ||
          (status === "READY" &&
            certificateStatus === "SUCCEEDED" &&
            inspectionStatus === "SUCCEEDED")),
    };
  }

  const conn = await inStation(target.id, () =>
    db.stationGcafConnection.findFirst({
      where: { stationId: target.id },
      select: {
        status: true,
        providerKind: true,
        verifiedAt: true,
        verifiedStationNumber: true,
        verifiedStationLabel: true,
        verifiedAnalyzer: true,
        certificateStatus: true,
        certificateBalance: true,
        certificateCheckedAt: true,
        certificateError: true,
        certificateNextAction: true,
        inspectionStatus: true,
        inspectionPeriodStart: true,
        inspectionPeriodEnd: true,
        inspectionTotalCount: true,
        inspectionVerifiedEmpty: true,
        inspectionCheckedAt: true,
        inspectionError: true,
        inspectionNextAction: true,
        lastError: true,
        nextAction: true,
        setupRequestedAt: true,
        setupRequestNote: true,
      },
    }),
  );

  const authenticationFailed = (await readGcafPortalAuthentication(target.stationHash)) === false;
  const status = authenticationFailed
    ? "NEEDS_ATTENTION"
    : ((conn?.status ?? "NOT_CONNECTED") as GcafSetupStatus);
  const certStatus = (conn?.certificateStatus ?? "PENDING") as GcafImportStatus;
  const inspStatus = (conn?.inspectionStatus ?? "PENDING") as GcafImportStatus;
  const verified =
    conn?.verifiedAt &&
    conn.verifiedStationNumber &&
    conn.verifiedStationLabel &&
    conn.verifiedAnalyzer
      ? {
          at: conn.verifiedAt.toISOString(),
          stationNumber: conn.verifiedStationNumber,
          stationLabel: conn.verifiedStationLabel,
          analyzer: conn.verifiedAnalyzer,
        }
      : null;

  return {
    previewTestProviderAvailable: previewProvisioningEnabled(),
    isEnvironmentConnection: false,
    sharedLoginConfigured,
    hasVerifiedStation: Boolean(verified),
    station: {
      id: target.id,
      name: target.name,
      address: target.address,
      registeredNumber: target.registeredNumber,
      certificatePortal: target.certificatePortal,
      emissionsProgram: target.emissionsProgram,
    },
    additionalStations,
    status,
    statusLabel: GCAF_STATUS_LABELS[status],
    providerKind: conn?.providerKind === "TEST_PROVIDER" ? "TEST_PROVIDER" : "LIVE",
    verified,
    certificates: {
      status: certStatus,
      balance: conn?.certificateBalance ?? null,
      checkedAt: conn?.certificateCheckedAt?.toISOString() ?? null,
      error: conn?.certificateError ?? null,
      nextAction: conn?.certificateNextAction ?? null,
    },
    inspections: {
      status: inspStatus,
      periodStart: conn?.inspectionPeriodStart ?? null,
      periodEnd: conn?.inspectionPeriodEnd ?? null,
      totalCount: conn?.inspectionTotalCount ?? null,
      verifiedEmpty: conn?.inspectionVerifiedEmpty ?? false,
      checkedAt: conn?.inspectionCheckedAt?.toISOString() ?? null,
      error: conn?.inspectionError ?? null,
      nextAction: conn?.inspectionNextAction ?? null,
    },
    lastError: authenticationFailed
      ? "Unable to sign in with the shared GCAF login."
      : (conn?.lastError ?? null),
    nextAction: authenticationFailed
      ? "Verify the shared GCAF login, then refresh this station."
      : (conn?.nextAction ?? null),
    setupRequest: conn?.setupRequestedAt
      ? {
          requestedAt: conn.setupRequestedAt.toISOString(),
          note: conn.setupRequestNote ?? "",
        }
      : null,
    canFinish: Boolean(
      !authenticationFailed &&
      verified &&
      certStatus === "SUCCEEDED" &&
      inspStatus === "SUCCEEDED" &&
      status === "READY",
    ),
  };
}

async function runCertificateInitialImport(
  actorId: string,
  stationId: string,
  stationHash: string,
  creds: {
    username: string;
    password: string;
    stationId: string;
    stationLabel: string;
    analyzer: string;
    transport: typeof fetch;
  },
  now = new Date(),
) {
  try {
    const balance = await fetchCertificateBalance(
      { username: creds.username, password: creds.password },
      {
        stationId: creds.stationId,
        stationLabel: creds.stationLabel,
        analyzer: creds.analyzer,
      },
      new PortalSession(creds.transport, true, false),
    );
    const checkedAt = now.toISOString();
    const today = businessDate(now);
    const portalScope = certificatePortalScope({
      stationLabel: creds.stationLabel,
      analyzer: creds.analyzer,
    });

    // Also try fetching order history best-effort so Certificates page has order context when available.
    let ordersSnapshot: Awaited<ReturnType<typeof fetchCertificateOrderHistory>> | null = null;
    try {
      ordersSnapshot = await fetchCertificateOrderHistory(
        { username: creds.username, password: creds.password },
        { stationId: creds.stationId },
        new PortalSession(creds.transport, false, true),
      );
    } catch {
      ordersSnapshot = null;
    }

    await inStation(stationId, () =>
      phase2(actorId, ["OWNER"], async (tx) => {
        const existingDaily = await tx.auditLog.findFirst({
          where: {
            entityId: portalScope,
            action: CERTIFICATE_DAILY_START_ACTION,
            details: { path: ["date"], equals: today },
          },
          orderBy: { createdAt: "asc" },
        });
        await audit(tx, actorId, CERTIFICATE_BALANCE_ACTION, portalScope, {
          balance,
          checkedAt,
          station: creds.stationLabel,
          analyzer: creds.analyzer,
        });
        if (!existingDaily) {
          await audit(tx, actorId, CERTIFICATE_DAILY_START_ACTION, portalScope, {
            date: today,
            balance,
            checkedAt,
            station: creds.stationLabel,
            analyzer: creds.analyzer,
          });
        }
        if (ordersSnapshot) {
          await audit(tx, actorId, CERTIFICATE_HISTORY_ACTION, portalScope, ordersSnapshot);
        }
        await tx.stationGcafConnection.update({
          where: { stationId },
          data: {
            stationHash,
            certificateStatus: "SUCCEEDED",
            certificateBalance: balance,
            certificateCheckedAt: now,
            certificateError: null,
            certificateNextAction: null,
          },
        });
      }),
    );
    return { ok: true as const, balance, checkedAt };
  } catch (error) {
    const message =
      error instanceof BusinessError
        ? error.message
        : "Certificate balance could not be imported from GCAF.";
    const nextAction =
      "Retry the certificate balance check. Your verified station details are saved.";
    await inStation(stationId, () =>
      phase2(actorId, ["OWNER"], async (tx) => {
        await tx.stationGcafConnection.update({
          where: { stationId },
          data: {
            certificateStatus: "FAILED",
            certificateCheckedAt: now,
            certificateError: message,
            certificateNextAction: nextAction,
          },
        });
      }),
    );
    return { ok: false as const, error: message, nextAction };
  }
}

async function runInspectionInitialImport(
  actorId: string,
  stationId: string,
  stationHash: string,
  creds: {
    username: string;
    password: string;
    stationId: string;
    transport: typeof fetch;
  },
  now = new Date(),
) {
  const periodEnd = businessDate(now);
  // Dashboard paid-car totals require a complete 30-day lookback before each displayed date.
  // Import 30 prior days plus today so the first populated dashboard can classify retests safely.
  const periodStart = addDays(periodEnd, -30);
  try {
    const days = await portalRangeDays(
      periodStart,
      periodEnd,
      { username: creds.username, password: creds.password, station: creds.stationId },
      new PortalSession(creds.transport, false, false),
    );

    const validatedDays = days.map((day) => dashboardDaySchema.parse(day));
    const byDate = new Map(validatedDays.map((d) => [d.date, d]));
    // Record a verified-empty snapshot for any date in the imported 7-day window that had zero rows,
    // so Dashboard & Performance recognize the entire imported period as verified (not missing).
    const daysToSave: ReturnType<typeof dashboardDaySchema.parse>[] = [];
    for (let cursor = periodStart; cursor <= periodEnd; cursor = addDays(cursor, 1)) {
      daysToSave.push(
        byDate.get(cursor) ??
          dashboardDaySchema.parse({
            date: cursor,
            total: 0,
            passed: 0,
            failed: 0,
            aborted: 0,
            other: 0,
            inspectors: [],
            testTimes: [],
            retrievedAt: now.toISOString(),
            verifiedEmpty: true,
          }),
      );
    }

    const totalCount = daysToSave.reduce((sum, d) => sum + d.total, 0);
    const verifiedEmpty = totalCount === 0;

    await inStation(stationId, () =>
      phase2(actorId, ["OWNER"], async (tx) => {
        for (const day of daysToSave) {
          // Deduplicate: skip inserting an identical date+total+verifiedEmpty snapshot if already stored from setup.
          const existing = await tx.auditLog.findFirst({
            where: {
              entityId: stationHash,
              action: SNAPSHOT_ACTION,
              details: { path: ["date"], equals: day.date },
            },
            orderBy: { createdAt: "desc" },
          });
          const existingParsed = existing ? dashboardDaySchema.safeParse(existing.details) : null;
          const isDuplicate =
            existingParsed?.success &&
            existingParsed.data.total === day.total &&
            existingParsed.data.passed === day.passed &&
            existingParsed.data.failed === day.failed &&
            existingParsed.data.verifiedEmpty === day.verifiedEmpty;
          if (!isDuplicate) {
            await audit(tx, actorId, SNAPSHOT_ACTION, stationHash, day);
          }
        }
        await tx.stationGcafConnection.update({
          where: { stationId },
          data: {
            stationHash,
            inspectionStatus: "SUCCEEDED",
            inspectionPeriodStart: periodStart,
            inspectionPeriodEnd: periodEnd,
            inspectionTotalCount: totalCount,
            inspectionVerifiedEmpty: verifiedEmpty,
            inspectionCheckedAt: now,
            inspectionError: null,
            inspectionNextAction: null,
          },
        });
      }),
    );

    return { ok: true as const, periodStart, periodEnd, totalCount, verifiedEmpty };
  } catch (error) {
    const message =
      error instanceof BusinessError
        ? error.message
        : "Recent inspection data could not be imported from GCAF.";
    const nextAction =
      "Retry the inspection report import. Your verified station and certificate balance are preserved.";
    await inStation(stationId, () =>
      phase2(actorId, ["OWNER"], async (tx) => {
        await tx.stationGcafConnection.update({
          where: { stationId },
          data: {
            inspectionStatus: "FAILED",
            inspectionPeriodStart: periodStart,
            inspectionPeriodEnd: periodEnd,
            inspectionCheckedAt: now,
            inspectionError: message,
            inspectionNextAction: nextAction,
          },
        });
      }),
    );
    return { ok: false as const, error: message, nextAction };
  }
}

async function finalizeGcafConnectionStatus(actorId: string, stationId: string) {
  return inStation(stationId, () =>
    phase2(actorId, ["OWNER"], async (tx) => {
      const conn = await tx.stationGcafConnection.findUnique({ where: { stationId } });
      if (!conn) return;
      const bothSucceeded =
        Boolean(conn.verifiedAt) &&
        conn.certificateStatus === "SUCCEEDED" &&
        conn.inspectionStatus === "SUCCEEDED";
      if (bothSucceeded) {
        await tx.stationGcafConnection.update({
          where: { stationId },
          data: {
            status: "READY",
            lastError: null,
            nextAction: null,
          },
        });
        await audit(tx, actorId, "STATION_GCAF_CONNECTION_READY", conn.stationHash, {
          stationId,
          verifiedStationLabel: conn.verifiedStationLabel,
          verifiedAnalyzer: conn.verifiedAnalyzer,
          certificateBalance: conn.certificateBalance,
          inspectionTotalCount: conn.inspectionTotalCount,
          inspectionVerifiedEmpty: conn.inspectionVerifiedEmpty,
        });
      } else {
        const failedParts: string[] = [];
        if (conn.certificateStatus === "FAILED") failedParts.push("certificate balance");
        if (conn.inspectionStatus === "FAILED") failedParts.push("recent inspection report");
        await tx.stationGcafConnection.update({
          where: { stationId },
          data: {
            status: "NEEDS_ATTENTION",
            lastError: failedParts.length
              ? `Initial import did not complete for ${failedParts.join(" and ")}.`
              : (conn.lastError ?? "GCAF setup needs attention."),
            nextAction: failedParts.length
              ? "Retry the failed import below without re-verifying your station."
              : (conn.nextAction ?? "Review your GCAF details and retry."),
          },
        });
      }
    }),
  );
}

/**
 * Verify a station with the shared GCAF login, confirm station + analyzer before importing,
 * and run the read-only initial imports for certificate balance and recent inspections.
 */
export async function connectAndVerifyGcafStation(
  actorId: string,
  rawInput: unknown,
  now = new Date(),
  liveTransport: typeof fetch = fetch,
): Promise<GcafSetupView> {
  const input = connectInputSchema.parse(rawInput);
  if (input.providerKind === "TEST_PROVIDER" && !previewProvisioningEnabled()) {
    throw new BusinessError("Preview test provider is not available in production.");
  }
  const credentials =
    input.providerKind === "TEST_PROVIDER"
      ? { username: "preview-test-user", password: "preview-test-password" }
      : await sharedGcafCredentials();
  const scope = await currentScope();
  requireRule(
    !scope.environmentIntegrations,
    "This workspace already uses the managed environment GCAF connection.",
  );

  const station = await db.station.findUnique({
    where: { id: input.stationId },
    select: {
      id: true,
      name: true,
      stationHash: true,
      active: true,
      certificatePortal: true,
    },
  });
  requireRule(station && station.active, "That station is not available in this business.");
  requireRule(
    station.certificatePortal,
    "This release supports one connected GCAF station per business. Connect your designated GCAF station first.",
  );

  const targetHash = stationNumberHash(input.stationNumber);
  if (targetHash !== station.stationHash) {
    const existingOwner = await systemDb.station.findUnique({
      where: { stationHash: targetHash },
      select: { id: true },
    });
    requireRule(
      !existingOwner || existingOwner.id === station.id,
      "That state station number is already registered to another workspace.",
    );
    await db.station.update({
      where: { id: station.id },
      data: {
        stationHash: targetHash,
        registeredNumber: true,
        emissionsProgram: "GEORGIA",
      },
    });
  } else {
    await db.station.update({
      where: { id: station.id },
      data: {
        registeredNumber: true,
        emissionsProgram: "GEORGIA",
      },
    });
  }

  // Record VERIFYING state before contacting provider.
  await inStation(station.id, () =>
    phase2(actorId, ["OWNER"], async (tx) => {
      await tx.stationGcafConnection.upsert({
        where: { stationId: station.id },
        create: {
          stationId: station.id,
          stationHash: targetHash,
          status: "VERIFYING",
          providerKind: input.providerKind,
          lastError: null,
          nextAction: null,
        },
        update: {
          stationHash: targetHash,
          status: "VERIFYING",
          providerKind: input.providerKind,
          lastError: null,
          nextAction: null,
        },
      });
    }),
  );

  const transport =
    input.providerKind === "TEST_PROVIDER"
      ? gcafTransportFor({
          providerKind: input.providerKind,
          stationNumber: input.stationNumber,
          stationName: station.name,
          analyzer: input.analyzer,
          testScenario: input.testScenario,
          attemptScopeKey: `${scope.businessId}:${station.id}`,
        })
      : liveTransport;

  const verification = await verifyGcafStationConnection({
    ...credentials,
    stationNumber: input.stationNumber,
    analyzer: input.analyzer,
    transport,
  });

  if (!verification.ok) {
    if (verification.failure.code === "INVALID_CREDENTIALS") {
      await recordGcafPortalAuthentication(actorId, false, targetHash);
    }
    await inStation(station.id, () =>
      phase2(actorId, ["OWNER"], async (tx) => {
        await tx.stationGcafConnection.update({
          where: { stationId: station.id },
          data: {
            status: "NEEDS_ATTENTION",
            verifiedAt: null,
            verifiedStationNumber: null,
            verifiedStationLabel: null,
            verifiedAnalyzer: null,
            lastError: verification.failure.message,
            nextAction: verification.failure.nextAction,
          },
        });
        await audit(tx, actorId, "STATION_GCAF_VERIFICATION_FAILED", targetHash, {
          stationId: station.id,
          code: verification.failure.code,
        });
      }),
    );
    return readStationGcafSetupState(station.id);
  }
  await recordGcafPortalAuthentication(actorId, true, targetHash);

  // Store only synthetic test-provider metadata. Live GCAF credentials always come from Secrets.
  const sealed =
    input.providerKind === "TEST_PROVIDER"
      ? sealGcafCredentials(scope.businessId, station.id, {
          username: credentials.username,
          password: credentials.password,
          stationNumber: verification.verified.stationNumber,
          analyzer: verification.verified.analyzer,
          ...(isGcafTestScenario(input.testScenario) ? { testScenario: input.testScenario } : {}),
        })
      : null;

  await inStation(station.id, () =>
    phase2(actorId, ["OWNER"], async (tx) => {
      await tx.stationGcafConnection.update({
        where: { stationId: station.id },
        data: {
          stationHash: targetHash,
          status: "IMPORTING",
          providerKind: input.providerKind,
          sealedCredentials: sealed,
          verifiedAt: now,
          verifiedStationNumber: verification.verified.stationNumber,
          verifiedStationLabel: verification.verified.stationLabel,
          verifiedAnalyzer: verification.verified.analyzer,
          certificateStatus: "IMPORTING",
          certificateError: null,
          certificateNextAction: null,
          inspectionStatus: "IMPORTING",
          inspectionError: null,
          inspectionNextAction: null,
          lastError: null,
          nextAction: null,
        },
      });
      await audit(tx, actorId, "STATION_GCAF_VERIFIED", targetHash, {
        stationId: station.id,
        stationLabel: verification.verified.stationLabel,
        analyzer: verification.verified.analyzer,
      });
    }),
  );

  // Run both read-only initial imports.
  await runCertificateInitialImport(
    actorId,
    station.id,
    targetHash,
    {
      ...credentials,
      stationId: verification.verified.stationNumber,
      stationLabel: verification.verified.stationLabel,
      analyzer: verification.verified.analyzer,
      transport,
    },
    now,
  );

  await runInspectionInitialImport(
    actorId,
    station.id,
    targetHash,
    {
      ...credentials,
      stationId: verification.verified.stationNumber,
      transport,
    },
    now,
  );

  await finalizeGcafConnectionStatus(actorId, station.id);
  return readStationGcafSetupState(station.id);
}

const sharedRefreshInputSchema = environmentRefreshInputSchema
  .extend({
    username: z.string().trim().min(1).max(320).optional(),
    password: z.string().min(1).max(1000).optional(),
    stationNumber: connectInputSchema.shape.stationNumber.optional(),
    analyzer: connectInputSchema.shape.analyzer.optional(),
  })
  .refine((input) => Boolean(input.username) === Boolean(input.password), {
    message: "Enter both the shared GCAF username and password.",
    path: ["password"],
  })
  .refine((input) => Boolean(input.stationNumber) === Boolean(input.analyzer), {
    message: "Enter both the GCAF station number and analyzer ID.",
    path: ["analyzer"],
  });

type SharedRefreshResult = {
  ok: boolean;
  message: string;
  state?: GcafSetupView;
  credentialsSaved?: boolean;
};

async function saveVerifiedGcafRefresh(
  actorId: string,
  station: { id: string; name: string; stationHash: string },
  targetStationHash: string,
  credentials: { username: string; password: string },
  verification: Extract<Awaited<ReturnType<typeof verifyGcafStationConnection>>, { ok: true }>,
  now: Date,
  transport: typeof fetch,
  saveSharedCredentials: boolean,
): Promise<SharedRefreshResult> {
  await inStation(station.id, () =>
    phase2(actorId, ["OWNER"], async (tx) => {
      if (targetStationHash !== station.stationHash) {
        await tx.station.update({
          where: { id: station.id },
          data: {
            stationHash: targetStationHash,
            registeredNumber: true,
            emissionsProgram: "GEORGIA",
          },
        });
      }
      if (saveSharedCredentials) {
        await tx.sharedGcafCredential.upsert({
          where: { id: SHARED_GCAF_CREDENTIAL_ID },
          create: {
            id: SHARED_GCAF_CREDENTIAL_ID,
            sealedCredentials: sealSharedGcafCredentials(credentials),
            updatedById: actorId,
          },
          update: {
            sealedCredentials: sealSharedGcafCredentials(credentials),
            updatedById: actorId,
          },
        });
      }
      await tx.stationGcafConnection.upsert({
        where: { stationId: station.id },
        create: {
          stationId: station.id,
          stationHash: targetStationHash,
          status: "IMPORTING",
          providerKind: "LIVE",
          sealedCredentials: null,
          verifiedAt: now,
          verifiedStationNumber: verification.verified.stationNumber,
          verifiedStationLabel: verification.verified.stationLabel,
          verifiedAnalyzer: verification.verified.analyzer,
          certificateStatus: "IMPORTING",
          certificateError: null,
          certificateNextAction: null,
          inspectionStatus: "IMPORTING",
          inspectionError: null,
          inspectionNextAction: null,
        },
        update: {
          stationHash: targetStationHash,
          status: "IMPORTING",
          providerKind: "LIVE",
          sealedCredentials: null,
          verifiedAt: now,
          verifiedStationNumber: verification.verified.stationNumber,
          verifiedStationLabel: verification.verified.stationLabel,
          verifiedAnalyzer: verification.verified.analyzer,
          lastError: null,
          nextAction: null,
          certificateStatus: "IMPORTING",
          certificateError: null,
          certificateNextAction: null,
          inspectionStatus: "IMPORTING",
          inspectionError: null,
          inspectionNextAction: null,
        },
      });
      await audit(
        tx,
        actorId,
        saveSharedCredentials
          ? "STATION_GCAF_SHARED_LOGIN_UPDATED"
          : "STATION_GCAF_SHARED_LOGIN_VERIFIED",
        targetStationHash,
        {
          stationId: station.id,
          stationLabel: verification.verified.stationLabel,
          analyzer: verification.verified.analyzer,
        },
      );
    }),
  );

  await runCertificateInitialImport(
    actorId,
    station.id,
    targetStationHash,
    {
      ...credentials,
      stationId: verification.verified.stationNumber,
      stationLabel: verification.verified.stationLabel,
      analyzer: verification.verified.analyzer,
      transport,
    },
    now,
  );
  await runInspectionInitialImport(
    actorId,
    station.id,
    targetStationHash,
    {
      ...credentials,
      stationId: verification.verified.stationNumber,
      transport,
    },
    now,
  );

  await finalizeGcafConnectionStatus(actorId, station.id);
  const state = await readStationGcafSetupState(station.id);
  const importsReady =
    state.certificates.status === "SUCCEEDED" && state.inspections.status === "SUCCEEDED";
  return {
    ok: state.status === "READY",
    state,
    credentialsSaved: saveSharedCredentials,
    message:
      state.status === "READY"
        ? saveSharedCredentials
          ? "The new shared GCAF login was verified and saved. Certificate and inspection data were refreshed."
          : "The shared GCAF login was verified. Certificate and inspection data were refreshed."
        : saveSharedCredentials
          ? `The new shared GCAF login was verified and saved, but ${importsReady ? "GCAF setup still needs attention" : "one or more data imports did not complete"}. Review the status below and retry the failed source.`
          : "The shared GCAF login was verified, but one or more data imports did not complete. Review the status below and retry the failed source.",
  };
}

async function performSharedGcafRefresh(
  actorId: string,
  rawInput: unknown,
  now = new Date(),
  transport: typeof fetch = fetch,
  requireEnvironmentConnection = false,
): Promise<SharedRefreshResult> {
  const input = sharedRefreshInputSchema.parse(rawInput);
  const scope = await currentScope();
  const envHash = environmentStationHash();
  if (requireEnvironmentConnection) {
    requireRule(
      scope.environmentIntegrations && envHash,
      "This workspace does not use the managed environment GCAF connection.",
    );
  }

  const station = await phase2(actorId, ["OWNER"], (tx) =>
    tx.station.findUnique({
      where: { id: input.stationId },
      select: { id: true, name: true, stationHash: true, active: true, certificatePortal: true },
    }),
  );
  requireRule(
    station?.active &&
      (station.certificatePortal ||
        (scope.environmentIntegrations && station.stationHash === envHash)),
    "The configured GCAF station is not available in this business.",
  );
  if (requireEnvironmentConnection) {
    requireRule(
      station.stationHash === envHash,
      "The configured GCAF station is not available in this business.",
    );
  }

  const existing = await inStation(station.id, () =>
    db.stationGcafConnection.findUnique({
      where: { stationId: station.id },
      select: {
        providerKind: true,
        verifiedAt: true,
        verifiedStationNumber: true,
        verifiedAnalyzer: true,
      },
    }),
  );
  requireRule(
    existing?.providerKind !== "TEST_PROVIDER",
    "The shared app login cannot replace a preview test connection.",
  );
  const existingConnectionVerified = Boolean(
    existing?.verifiedAt && existing.verifiedStationNumber,
  );
  const stationNumber =
    (existingConnectionVerified ? existing?.verifiedStationNumber : null) ??
    (scope.environmentIntegrations && station.stationHash === envHash
      ? (process.env.GA_STATION_ID?.trim() ?? "")
      : (input.stationNumber ?? ""));
  const analyzer = existingConnectionVerified
    ? (existing?.verifiedAnalyzer ?? CERTIFICATE_ANALYZER)
    : (input.analyzer ?? CERTIFICATE_ANALYZER);
  requireRule(
    stationNumber,
    "Enter this station's GCAF state station number before verifying the shared login.",
  );
  requireRule(
    existingConnectionVerified ||
      (scope.environmentIntegrations && station.stationHash === envHash) ||
      Boolean(input.analyzer),
    "Enter this station's analyzer ID before verifying the shared login.",
  );
  const targetStationHash =
    scope.environmentIntegrations && station.stationHash === envHash
      ? envHash
      : stationNumberHash(stationNumber);
  const duplicateStation = await systemDb.station.findUnique({
    where: { stationHash: targetStationHash },
    select: { id: true },
  });
  requireRule(
    !duplicateStation || duplicateStation.id === station.id,
    "That GCAF station is already connected to another business station.",
  );
  const candidate =
    input.username && input.password
      ? { username: input.username, password: input.password }
      : null;
  const credentials = candidate ?? (await sharedGcafCredentials());
  const verification = await verifyGcafStationConnection({
    ...credentials,
    stationNumber,
    analyzer,
    transport,
  });
  if (!verification.ok) {
    if (verification.failure.code === "INVALID_CREDENTIALS") {
      await recordGcafPortalAuthentication(actorId, false, targetStationHash);
    }
    return { ok: false, message: verification.failure.message };
  }
  await recordGcafPortalAuthentication(actorId, true, targetStationHash);

  return saveVerifiedGcafRefresh(
    actorId,
    station,
    targetStationHash,
    credentials,
    verification,
    now,
    transport,
    Boolean(candidate),
  );
}

/** Verify the shared app login and refresh the current business's GCAF station. */
export async function refreshSharedGcafConnection(
  actorId: string,
  rawInput: unknown,
  now = new Date(),
  transport: typeof fetch = fetch,
): Promise<SharedRefreshResult> {
  return performSharedGcafRefresh(actorId, rawInput, now, transport, false);
}

/** Backwards-compatible environment entry point used by isolated setup tests. */
export async function refreshEnvironmentGcafConnection(
  actorId: string,
  rawInput: unknown,
  now = new Date(),
  transport: typeof fetch = fetch,
): Promise<SharedRefreshResult> {
  return performSharedGcafRefresh(actorId, rawInput, now, transport, true);
}

/**
 * Retry a failed initial import part without losing verified station details, already-succeeded
 * parts, or duplicating records.
 */
export async function retryGcafImportPart(
  actorId: string,
  rawInput: unknown,
  now = new Date(),
): Promise<GcafSetupView> {
  const input = retryInputSchema.parse(rawInput);
  const scope = await currentScope();
  const station = await db.station.findUnique({
    where: { id: input.stationId },
    select: { id: true, name: true, stationHash: true, active: true, certificatePortal: true },
  });
  requireRule(station && station.active, "That station is not available in this business.");

  const conn = await inStation(station.id, () =>
    db.stationGcafConnection.findUnique({
      where: { stationId: station.id },
    }),
  );
  const providerKind: GcafProviderKind =
    conn?.providerKind === "TEST_PROVIDER" ? "TEST_PROVIDER" : "LIVE";
  requireRule(
    conn &&
      conn.verifiedAt &&
      conn.verifiedStationNumber &&
      conn.verifiedStationLabel &&
      conn.verifiedAnalyzer &&
      (providerKind === "LIVE" || conn.sealedCredentials),
    "Verify your station with the shared app GCAF login before retrying data imports.",
  );

  if (providerKind === "TEST_PROVIDER" && !previewProvisioningEnabled()) {
    throw new BusinessError("Preview test provider is not available in production.");
  }
  const testCredentials =
    providerKind === "TEST_PROVIDER"
      ? unsealGcafCredentials(scope.businessId, station.id, conn.sealedCredentials!)
      : null;
  const credentials = testCredentials ?? (await sharedGcafCredentials());

  const transport = gcafTransportFor({
    providerKind,
    stationNumber: conn.verifiedStationNumber,
    stationName: station.name,
    analyzer: conn.verifiedAnalyzer,
    testScenario: testCredentials?.testScenario,
    attemptScopeKey: `${scope.businessId}:${station.id}`,
  });

  await inStation(station.id, () =>
    phase2(actorId, ["OWNER"], async (tx) => {
      await tx.stationGcafConnection.update({
        where: { stationId: station.id },
        data: {
          status: "IMPORTING",
          ...(input.part === "certificates" || input.part === "all"
            ? {
                certificateStatus: "IMPORTING",
                certificateError: null,
                certificateNextAction: null,
              }
            : {}),
          ...(input.part === "inspections" || input.part === "all"
            ? { inspectionStatus: "IMPORTING", inspectionError: null, inspectionNextAction: null }
            : {}),
        },
      });
    }),
  );

  if (input.part === "certificates" || input.part === "all") {
    await runCertificateInitialImport(
      actorId,
      station.id,
      station.stationHash,
      {
        username: credentials.username,
        password: credentials.password,
        stationId: conn.verifiedStationNumber,
        stationLabel: conn.verifiedStationLabel,
        analyzer: conn.verifiedAnalyzer,
        transport,
      },
      now,
    );
  }

  if (input.part === "inspections" || input.part === "all") {
    await runInspectionInitialImport(
      actorId,
      station.id,
      station.stationHash,
      {
        username: credentials.username,
        password: credentials.password,
        stationId: conn.verifiedStationNumber,
        transport,
      },
      now,
    );
  }

  await finalizeGcafConnectionStatus(actorId, station.id);
  return readStationGcafSetupState(station.id);
}

/**
 * Record an explicit setup request when an owner needs manual provisioning help and wants
 * a saved status they can return to later.
 */
export async function requestManualGcafSetup(
  actorId: string,
  rawInput: unknown,
  now = new Date(),
): Promise<GcafSetupView> {
  const input = requestSetupInputSchema.parse(rawInput);
  const station = await db.station.findUnique({
    where: { id: input.stationId },
    select: { id: true, stationHash: true, active: true },
  });
  requireRule(station && station.active, "That station is not available in this business.");

  await inStation(station.id, () =>
    phase2(actorId, ["OWNER"], async (tx) => {
      await tx.stationGcafConnection.upsert({
        where: { stationId: station.id },
        create: {
          stationId: station.id,
          stationHash: station.stationHash,
          status: "NOT_CONNECTED",
          setupRequestedAt: now,
          setupRequestNote: input.note,
          nextAction:
            "Once the shared app GCAF login is configured and the analyzer ID is confirmed, return here to verify this station.",
        },
        update: {
          setupRequestedAt: now,
          setupRequestNote: input.note,
          nextAction:
            "Once the shared app GCAF login is configured and the analyzer ID is confirmed, return here to verify this station.",
        },
      });
      await audit(tx, actorId, "STATION_GCAF_SETUP_REQUESTED", station.stationHash, {
        stationId: station.id,
      });
    }),
  );

  return readStationGcafSetupState(station.id);
}
