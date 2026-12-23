import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, systemDb } from "@/lib/db";
import { runInScope, type TenantScope } from "@/lib/tenancy/context";
import { placeholderStationHash, stationNumberHash } from "@/modules/setup/service";
import {
  connectAndVerifyGcafStation,
  designatedStationGcafConnected,
  designatedStationGcafReady,
  refreshEnvironmentGcafConnection,
  refreshSharedGcafConnection,
  readStationGcafSetupState,
  requestManualGcafSetup,
  retryGcafImportPart,
} from "@/modules/gcaf/connection-service";
import {
  SHARED_GCAF_CREDENTIAL_ID,
  sharedGcafCredentials,
} from "@/modules/gcaf/shared-credentials";
import { CERTIFICATE_ANALYZER } from "@/modules/certificates/portal-types";
import { createGcafTestProviderTransport } from "@/modules/gcaf/test-provider";
import { certificatePortalConnection } from "@/modules/certificates/connection";
import { readCertificatePortalStatus } from "@/modules/certificates/portal";
import { readDashboard } from "@/modules/station/dashboard-service";
import { stationPortalLogin } from "@/lib/tenancy/integrations";
import { nextStep, requiredComplete, setupSteps, stepAvailable } from "@/modules/setup/catalog";
import { directory } from "@/modules/support/service";
import { recordGcafPortalAuthentication } from "@/modules/gcaf/connection-health";

type WorkspaceFixture = {
  businessId: string;
  businessName: string;
  ownerId: string;
  primaryStationId: string;
  primaryStationHash: string;
  stationHashes: string[];
  secondaryStationId?: string;
};

const createdBusinessIds: string[] = [];
const originalGcafEnv = {
  username: process.env.GA_DASHBOARD_USERNAME,
  password: process.env.GA_DASHBOARD_PASSWORD,
  stationId: process.env.GA_STATION_ID,
};
let originalSharedGcafCredential: Awaited<
  ReturnType<typeof systemDb.sharedGcafCredential.findUnique>
> = null;

async function createTestWorkspace(options: {
  name: string;
  withSecondStation?: boolean;
  managed?: boolean;
}): Promise<WorkspaceFixture> {
  const token = randomBytes(6).toString("hex");
  const slug = `gcaf-test-${token}`;
  const business = options.managed
    ? await systemDb.business.findUniqueOrThrow({ where: { id: "quick-pass" } })
    : await systemDb.business.create({
        data: {
          slug,
          name: options.name,
          environmentIntegrations: false,
          setupRequired: true,
          testPriceCents: 2500,
        },
      });
  if (!options.managed) createdBusinessIds.push(business.id);

  const owner = await systemDb.user.create({
    data: {
      businessId: business.id,
      email: `owner-${token}@gcaf-test.example`,
      name: `${options.name} Owner`,
      role: "OWNER",
      active: true,
    },
  });

  const primaryHash = options.managed
    ? stationNumberHash(process.env.GA_STATION_ID!)
    : placeholderStationHash();
  const primary = await systemDb.station.create({
    data: {
      businessId: business.id,
      name: `${options.name} Main`,
      address: "100 Peachtree St, Atlanta, GA 30303",
      stationHash: primaryHash,
      certificatePortal: true,
      emissionsProgram: "GEORGIA",
      active: true,
    },
  });

  const stationHashes = [primaryHash];
  let secondaryStationId: string | undefined;
  if (options.withSecondStation) {
    const secondaryHash = placeholderStationHash();
    const secondary = await systemDb.station.create({
      data: {
        businessId: business.id,
        name: `${options.name} North`,
        address: "200 Cobb Pkwy, Marietta, GA 30060",
        stationHash: secondaryHash,
        certificatePortal: false,
        emissionsProgram: "GEORGIA",
        active: true,
      },
    });
    secondaryStationId = secondary.id;
    stationHashes.push(secondaryHash);
  }

  return {
    businessId: business.id,
    businessName: options.name,
    ownerId: owner.id,
    primaryStationId: primary.id,
    primaryStationHash: primaryHash,
    stationHashes,
    secondaryStationId,
  };
}

function inWorkspace<T>(fixture: WorkspaceFixture, work: () => Promise<T>): Promise<T> {
  const scope: TenantScope = {
    businessId: fixture.businessId,
    businessName: fixture.businessName,
    userId: fixture.ownerId,
    owner: true,
    stationHashes: fixture.stationHashes,
    businessStationHashes: fixture.stationHashes,
    activeStationHash: fixture.primaryStationHash,
    activeStationId: fixture.primaryStationId,
    environmentIntegrations: false,
    businessWideAccess: true,
    certificateAccess: true,
    source: "request",
  };
  return runInScope(scope, work);
}

let managed: WorkspaceFixture;
beforeAll(async () => {
  process.env.GA_STATION_ID = "GA" + randomBytes(4).toString("hex").toUpperCase();
  managed = await createTestWorkspace({ name: "Quick Pass", managed: true });
  originalSharedGcafCredential = await systemDb.sharedGcafCredential.findUnique({
    where: { id: SHARED_GCAF_CREDENTIAL_ID },
  });
  process.env.BETTER_AUTH_SECRET =
    process.env.BETTER_AUTH_SECRET || "test-secret-for-gcaf-setup-verification-only";
  process.env.GA_DASHBOARD_USERNAME = "shared-user-fixture";
  process.env.GA_DASHBOARD_PASSWORD = "shared-password-fixture";
});

afterAll(async () => {
  if (originalSharedGcafCredential) {
    await systemDb.sharedGcafCredential.upsert({
      where: { id: SHARED_GCAF_CREDENTIAL_ID },
      create: originalSharedGcafCredential,
      update: {
        sealedCredentials: originalSharedGcafCredential.sealedCredentials,
        updatedById: originalSharedGcafCredential.updatedById,
        updatedAt: originalSharedGcafCredential.updatedAt,
      },
    });
  } else {
    await systemDb.sharedGcafCredential.deleteMany({
      where: { id: SHARED_GCAF_CREDENTIAL_ID },
    });
  }
  await systemDb.stationGcafConnection.deleteMany({
    where: { stationId: managed.primaryStationId },
  });
  await systemDb.auditLog.deleteMany({ where: { actorId: managed.ownerId } });
  await systemDb.station.delete({ where: { id: managed.primaryStationId } });
  await systemDb.user.delete({ where: { id: managed.ownerId } });
  for (const businessId of createdBusinessIds) {
    await systemDb.$transaction(async (tx) => {
      await tx.$executeRaw`DELETE FROM "AuditLog" WHERE "businessId" = ${businessId}`;
      await tx.$executeRaw`DELETE FROM "StationGcafConnection" WHERE "businessId" = ${businessId}`;
      await tx.$executeRaw`DELETE FROM "Equipment" WHERE "businessId" = ${businessId}`;
      await tx.$executeRaw`DELETE FROM "Station" WHERE "businessId" = ${businessId}`;
      await tx.$executeRaw`DELETE FROM "User" WHERE "businessId" = ${businessId}`;
      await tx.$executeRaw`DELETE FROM "Business" WHERE "id" = ${businessId}`;
    });
  }
  if (originalGcafEnv.username === undefined) delete process.env.GA_DASHBOARD_USERNAME;
  else process.env.GA_DASHBOARD_USERNAME = originalGcafEnv.username;
  if (originalGcafEnv.password === undefined) delete process.env.GA_DASHBOARD_PASSWORD;
  else process.env.GA_DASHBOARD_PASSWORD = originalGcafEnv.password;
  if (originalGcafEnv.stationId === undefined) delete process.env.GA_STATION_ID;
  else process.env.GA_STATION_ID = originalGcafEnv.stationId;
});

describe("GCAF onboarding & setup flow", () => {
  it("requires Connect GCAF right after Stations for Georgia stations and skips it for non-Georgia", () => {
    const gaSteps = setupSteps([], { georgiaStation: true });
    expect(gaSteps.slice(0, 5)).toEqual(["business", "stations", "analyzers", "gcaf", "hours"]);
    expect(nextStep("stations", [], { georgiaStation: true })).toBe("analyzers");
    expect(nextStep("analyzers", [], { georgiaStation: true })).toBe("gcaf");
    expect(nextStep("gcaf", [], { georgiaStation: true })).toBe("hours");
    expect(
      stepAvailable("hours", ["business", "stations", "analyzers"], [], {
        georgiaStation: true,
      }),
    ).toBe(false);
    expect(
      requiredComplete(["business", "stations", "hours", "pricing", "extras"], {
        georgiaStation: true,
      }),
    ).toBe(false);
    expect(
      requiredComplete(
        ["business", "stations", "analyzers", "gcaf", "hours", "pricing", "extras"],
        { georgiaStation: true },
      ),
    ).toBe(true);

    // Non-Georgia keeps the original 5 required steps.
    const otherSteps = setupSteps([], { georgiaStation: false });
    expect(otherSteps).not.toContain("gcaf");
  });

  it("stores analyzer details on the right station and shows its manufacturer support", async () => {
    const fx = await createTestWorkspace({ name: "Analyzer Support Workspace" });
    const other = await createTestWorkspace({ name: "Separate Analyzer Workspace" });
    const analyzer = await systemDb.equipment.create({
      data: {
        businessId: fx.businessId,
        code: `AN-${randomBytes(6).toString("hex")}`,
        name: "Worldwide Environmental Products emissions analyzer",
        category: "ANALYZER",
        manufacturer: "Worldwide Environmental Products",
        stationId: fx.primaryStationId,
        model: "EIS 6000",
        serial: "TEST-EIS-6000",
      },
    });

    await expect(
      systemDb.equipment.create({
        data: {
          businessId: fx.businessId,
          code: `AN-${randomBytes(6).toString("hex")}`,
          name: "Cross-workspace analyzer",
          category: "ANALYZER",
          manufacturer: "Worldwide Environmental Products",
          stationId: other.primaryStationId,
          model: "EIS 6000",
        },
      }),
    ).rejects.toThrow();

    const data = await inWorkspace(fx, () => directory(fx.ownerId));
    expect(data.analyzers).toMatchObject([
      {
        id: analyzer.id,
        station: { id: fx.primaryStationId, name: `${fx.businessName} Main` },
        manufacturer: "Worldwide Environmental Products",
        model: "EIS 6000",
      },
    ]);
    expect(data.analyzerSupport.map((item) => item.key)).toContain("WEP");
    expect(data.analyzerSupport[0]?.support.phone).toBe("877-832-7664");
  });

  it("imports preview data only with credentials sealed to the independent station", async () => {
    const fx = await createTestWorkspace({ name: "Peachtree Emissions", withSecondStation: true });
    const testTransport = createGcafTestProviderTransport({
      stationNumber: "GA204810",
      stationName: `${fx.businessName} Main`,
      analyzer: "HT220144",
      scenario: "success",
      attemptScopeKey: `${fx.businessId}:${fx.primaryStationId}`,
    });

    await inWorkspace(fx, async () => {
      const initial = await readStationGcafSetupState(fx.primaryStationId);
      expect(await designatedStationGcafReady()).toBe(false);
      expect(initial.status).toBe("NOT_CONNECTED");
      expect(initial.canFinish).toBe(false);
      expect(initial.additionalStations).toHaveLength(1);
      expect(initial.additionalStations[0].status).toBe("Setup incomplete");

      const connected = await connectAndVerifyGcafStation(
        fx.ownerId,
        {
          stationId: fx.primaryStationId,
          stationNumber: "GA204810",
          analyzer: "HT220144",
          providerKind: "TEST_PROVIDER",
        },
        new Date(),
        testTransport,
      );

      expect(connected.status).toBe("READY");
      expect(connected.canFinish).toBe(true);
      expect(connected.verified?.stationNumber).toBe("GA204810");
      expect(connected.verified?.stationLabel).toContain("GA204810");
      expect(connected.verified?.analyzer).toBe("HT220144");
      expect(connected.certificates.status).toBe("SUCCEEDED");
      expect(connected.certificates.balance).toBe(42);
      expect(connected.certificates.checkedAt).toBeTruthy();
      expect(connected.inspections.status).toBe("SUCCEEDED");
      expect(connected.inspections.totalCount).toBe(5);
      expect(connected.inspections.verifiedEmpty).toBe(false);
      expect(connected.inspections.checkedAt).toBeTruthy();
      expect(await designatedStationGcafReady()).toBe(true);

      // The shared credentials must never appear in serialized UI state or audit logs.
      const serialized = JSON.stringify(connected);
      expect(serialized).not.toContain("shared-password-fixture");
      expect(serialized).not.toContain("shared-user-fixture");

      // Simulate reload / next request whose TenantScope reads the updated station hash.
      const updatedStation = await systemDb.station.findUniqueOrThrow({
        where: { id: fx.primaryStationId },
      });
      const postScope: TenantScope = {
        businessId: fx.businessId,
        businessName: fx.businessName,
        userId: fx.ownerId,
        stationHashes: [updatedStation.stationHash, ...fx.stationHashes.slice(1)],
        businessStationHashes: [updatedStation.stationHash, ...fx.stationHashes.slice(1)],
        activeStationHash: updatedStation.stationHash,
        activeStationId: fx.primaryStationId,
        environmentIntegrations: false,
        businessWideAccess: true,
        certificateAccess: true,
        source: "request",
      };

      await runInScope(postScope, async () => {
        expect(updatedStation.stationHash).toBe(fx.primaryStationHash);
        const rawRow = await db.stationGcafConnection.findUnique({
          where: { stationId: fx.primaryStationId },
        });
        expect(rawRow?.sealedCredentials).toBeTruthy();

        // Certificates & Performance read this workspace's own imported data.
        const certStatus = await readCertificatePortalStatus();
        expect(certStatus.connected).toBe(true);
        expect(certStatus.station).toContain("GA204810");
        expect(certStatus.analyzer).toBe("HT220144");
        expect(certStatus.balance).toBe(42);
        expect(await designatedStationGcafConnected()).toBe(true);

        const perf = await readDashboard(fx.ownerId, {
          start: connected.inspections.periodEnd ?? undefined,
          end: connected.inspections.periodEnd ?? undefined,
          trendDays: 7,
        });
        const login = await stationPortalLogin();
        expect(login.username).toBe("preview-test-user");
        expect(login.transport).toBeTypeOf("function");
        expect(perf.hasSavedReportData).toBe(true);
        expect(perf.summary.reportedTests).toBe(3);
        expect(perf.summary.cars).toBe(3);

        // Progress persists across reloads.
        const reloaded = await readStationGcafSetupState(fx.primaryStationId);
        expect(reloaded.status).toBe("READY");
        expect(reloaded.canFinish).toBe(true);
        expect(reloaded.certificates.balance).toBe(42);
        expect(reloaded.inspections.totalCount).toBe(5);

        await recordGcafPortalAuthentication(fx.ownerId, false);
        expect(await designatedStationGcafReady()).toBe(true);
        expect(await designatedStationGcafConnected()).toBe(false);
        const rejected = await readStationGcafSetupState(fx.primaryStationId);
        expect(rejected.status).toBe("NEEDS_ATTENTION");
        expect(rejected.certificates.balance).toBe(42);
        expect(rejected.inspections.totalCount).toBe(5);

        await recordGcafPortalAuthentication(fx.ownerId, true);
        expect(await designatedStationGcafConnected()).toBe(true);
      });
    });
  });

  it("blocks imports on wrong station and failed verification with specific next actions", async () => {
    const fx = await createTestWorkspace({ name: "Wrong Station LLC" });

    await inWorkspace(fx, async () => {
      const wrong = await connectAndVerifyGcafStation(fx.ownerId, {
        stationId: fx.primaryStationId,
        stationNumber: "GA999001",
        analyzer: "HT999001",
        providerKind: "TEST_PROVIDER",
        testScenario: "wrong_station",
      });
      expect(wrong.status).toBe("NEEDS_ATTENTION");
      expect(wrong.canFinish).toBe(false);
      expect(wrong.verified).toBeNull();
      expect(wrong.certificates.status).toBe("PENDING");
      expect(wrong.inspections.status).toBe("PENDING");
      expect(wrong.nextAction).toContain("station number");

      const badCreds = await connectAndVerifyGcafStation(fx.ownerId, {
        stationId: fx.primaryStationId,
        stationNumber: "GA999001",
        analyzer: "HT999001",
        providerKind: "TEST_PROVIDER",
        testScenario: "failed_verification",
      });
      expect(badCreds.status).toBe("NEEDS_ATTENTION");
      expect(badCreds.canFinish).toBe(false);
      expect(badCreds.certificates.status).toBe("PENDING");
      expect(badCreds.inspections.status).toBe("PENDING");
      expect(badCreds.nextAction).toContain("shared GCAF login");

      // Never falls back to Quick Pass connection.
      const certStatus = await readCertificatePortalStatus();
      expect(certStatus.connected).toBe(false);
    });
  });

  it("allows retrying a single failed import without losing progress or duplicating records", async () => {
    const fx = await createTestWorkspace({ name: "Retry Station LLC" });

    await inWorkspace(fx, async () => {
      const partial = await connectAndVerifyGcafStation(fx.ownerId, {
        stationId: fx.primaryStationId,
        stationNumber: "GA205501",
        analyzer: "HT205501",
        providerKind: "TEST_PROVIDER",
        testScenario: "fail_insp_once",
      });
      expect(partial.status).toBe("NEEDS_ATTENTION");
      expect(partial.canFinish).toBe(false);
      expect(partial.verified?.stationNumber).toBe("GA205501");
      expect(partial.verified?.stationLabel).toContain("GA205501");
      expect(partial.certificates.status).toBe("SUCCEEDED");
      expect(partial.certificates.balance).toBe(42);
      expect(partial.inspections.status).toBe("FAILED");
      expect(partial.inspections.nextAction).toContain("Retry");
      // finishSetup must remain blocked until both independent imports succeed.
      expect(await designatedStationGcafReady()).toBe(false);

      const certCheckedBefore = partial.certificates.checkedAt;
      const certLogsBefore = await db.auditLog.count({
        where: { action: "CERTIFICATE_PORTAL_BALANCE_FETCHED" },
      });

      const retried = await retryGcafImportPart(fx.ownerId, {
        stationId: fx.primaryStationId,
        part: "inspections",
      });
      expect(retried.status).toBe("READY");
      expect(retried.canFinish).toBe(true);
      expect(retried.certificates.status).toBe("SUCCEEDED");
      expect(retried.certificates.checkedAt).toBe(certCheckedBefore);
      expect(retried.inspections.status).toBe("SUCCEEDED");
      expect(retried.inspections.totalCount).toBe(5);
      expect(await designatedStationGcafReady()).toBe(true);

      // Certificate balance was NOT duplicated during inspection retry.
      const certLogsAfter = await db.auditLog.count({
        where: { action: "CERTIFICATE_PORTAL_BALANCE_FETCHED" },
      });
      expect(certLogsAfter).toBe(certLogsBefore);
    });
  });

  it("distinguishes a verified zero / empty report from a failed import and marks Ready", async () => {
    const fx = await createTestWorkspace({ name: "Brand New Station LLC" });

    await inWorkspace(fx, async () => {
      const empty = await connectAndVerifyGcafStation(fx.ownerId, {
        stationId: fx.primaryStationId,
        stationNumber: "GA206601",
        analyzer: "HT206601",
        providerKind: "TEST_PROVIDER",
        testScenario: "empty_report",
      });

      expect(empty.status).toBe("READY");
      expect(empty.canFinish).toBe(true);
      expect(empty.certificates.status).toBe("SUCCEEDED");
      expect(empty.certificates.balance).toBe(0);
      expect(empty.inspections.status).toBe("SUCCEEDED");
      expect(empty.inspections.totalCount).toBe(0);
      expect(empty.inspections.verifiedEmpty).toBe(true);
    });
  });

  it("persists a manual setup request so an owner can leave and return", async () => {
    const fx = await createTestWorkspace({ name: "Manual Request Station" });

    await inWorkspace(fx, async () => {
      const saved = await requestManualGcafSetup(fx.ownerId, {
        stationId: fx.primaryStationId,
        note: "Waiting on GCAF sub-user credentials from station owner.",
      });
      expect(saved.setupRequest?.note).toContain("sub-user credentials");
      expect(saved.setupRequest?.requestedAt).toBeTruthy();
      expect(saved.status).toBe("NOT_CONNECTED");

      const reloaded = await readStationGcafSetupState(fx.primaryStationId);
      expect(reloaded.setupRequest?.note).toContain("sub-user credentials");
    });
  });

  it("preserves Quick Pass existing connection and never sends Quick Pass back to onboarding", async () => {
    const quickPass = await systemDb.business.findFirst({
      where: { id: "quick-pass", environmentIntegrations: true },
      include: {
        stations: {
          where: { id: managed.primaryStationId, active: true },
          orderBy: { createdAt: "asc" },
        },
      },
    });
    expect(quickPass).toBeTruthy();
    if (!quickPass) return;

    // Existing Quick Pass users are never forced into onboarding.
    expect(quickPass.setupRequired).toBe(false);

    const hashes = quickPass.stations.map((s) => s.stationHash);
    await runInScope(
      {
        businessId: quickPass.id,
        businessName: quickPass.name,
        userId: null,
        stationHashes: hashes,
        businessStationHashes: hashes,
        activeStationHash: hashes[0] ?? null,
        activeStationId: quickPass.stations[0]?.id ?? null,
        environmentIntegrations: true,
        businessWideAccess: true,
        certificateAccess: true,
        source: "request",
      },
      async () => {
        const state = await readStationGcafSetupState(quickPass.stations[0]?.id);
        expect(state.isEnvironmentConnection).toBe(true);
        const connection = await certificatePortalConnection();
        expect(connection?.source).toBe("environment");
        expect(connection?.stationId).toBe(process.env.GA_STATION_ID);
        if (process.env.GA_STATION_ID) {
          expect(state.status).toBe("READY");
          expect(state.canFinish).toBe(true);
        }
      },
    );
  });

  it("verifies the shared app login for the environment station without storing it per station", async () => {
    const fx = managed;
    const stationNumber = process.env.GA_STATION_ID!;
    const stationHash = fx.primaryStationHash;
    const envScope: TenantScope = {
      owner: true,
      businessId: fx.businessId,
      businessName: fx.businessName,
      userId: fx.ownerId,
      stationHashes: [stationHash],
      businessStationHashes: [stationHash],
      activeStationHash: stationHash,
      activeStationId: fx.primaryStationId,
      environmentIntegrations: true,
      businessWideAccess: true,
      certificateAccess: true,
      source: "request",
    };
    const transport = (scenario: "success" | "failed_verification" | "failed_certificate_import") =>
      createGcafTestProviderTransport({
        stationNumber,
        stationName: `${fx.businessName} Main`,
        analyzer: CERTIFICATE_ANALYZER,
        scenario,
        attemptScopeKey: `${fx.businessId}:${fx.primaryStationId}`,
      });

    await runInScope(envScope, async () => {
      const pageState = await readStationGcafSetupState();
      expect(pageState.station?.id).toBe(fx.primaryStationId);
      expect(pageState.isEnvironmentConnection).toBe(true);

      const result = await refreshEnvironmentGcafConnection(
        fx.ownerId,
        { stationId: pageState.station!.id },
        new Date(),
        transport("success"),
      );
      expect(result.ok).toBe(true);
      expect(result.message).toContain("shared GCAF login was verified");
      expect(result.state?.status).toBe("READY");
      expect(result.state?.certificates).toMatchObject({ status: "SUCCEEDED", balance: 42 });
      expect(result.state?.inspections).toMatchObject({ status: "SUCCEEDED", totalCount: 5 });
      expect((await readCertificatePortalStatus()).balance).toBe(42);
      const performance = await readDashboard(fx.ownerId, {
        start: result.state?.inspections.periodEnd ?? undefined,
        end: result.state?.inspections.periodEnd ?? undefined,
        trendDays: 7,
      });
      expect(performance.hasSavedReportData).toBe(true);
      expect(performance.summary.reportedTests).toBe(3);

      const connection = await db.stationGcafConnection.findUnique({
        where: { stationId: fx.primaryStationId },
        select: { status: true, sealedCredentials: true, verifiedAt: true },
      });
      expect(connection?.status).toBe("READY");
      expect(connection?.verifiedAt).toBeTruthy();
      expect(connection?.sealedCredentials).toBeNull();

      const login = await stationPortalLogin();
      expect(login.username).toBe("shared-user-fixture");
      expect(login.password).toBe("shared-password-fixture");
      const state = await readStationGcafSetupState(fx.primaryStationId);
      expect(state.isEnvironmentConnection).toBe(true);
      expect(state.hasVerifiedStation).toBe(true);

      const rejectedCredentialUpdate = await refreshSharedGcafConnection(
        fx.ownerId,
        {
          stationId: fx.primaryStationId,
          username: "rejected-user-fixture",
          password: "rejected-password-fixture",
        },
        new Date(),
        transport("failed_verification"),
      );
      expect(rejectedCredentialUpdate.ok).toBe(false);
      expect(rejectedCredentialUpdate.credentialsSaved).toBeUndefined();
      const preservedBeforeUpdate = await sharedGcafCredentials();
      expect(preservedBeforeUpdate.username).toBe("shared-user-fixture");
      expect(preservedBeforeUpdate.password).toBe("shared-password-fixture");

      const acceptedCredentialUpdate = await refreshSharedGcafConnection(
        fx.ownerId,
        {
          stationId: fx.primaryStationId,
          username: "updated-user-fixture",
          password: "updated-password-fixture",
        },
        new Date(),
        transport("success"),
      );
      expect(acceptedCredentialUpdate.ok).toBe(true);
      expect(acceptedCredentialUpdate.credentialsSaved).toBe(true);
      expect(JSON.stringify(acceptedCredentialUpdate.state)).not.toContain("updated-user-fixture");
      expect(JSON.stringify(acceptedCredentialUpdate.state)).not.toContain(
        "updated-password-fixture",
      );
      const savedSharedCredential = await systemDb.sharedGcafCredential.findUniqueOrThrow({
        where: { id: SHARED_GCAF_CREDENTIAL_ID },
      });
      expect(savedSharedCredential.sealedCredentials).not.toContain("updated-user-fixture");
      expect(savedSharedCredential.sealedCredentials).not.toContain("updated-password-fixture");
      expect(await sharedGcafCredentials()).toEqual({
        username: "updated-user-fixture",
        password: "updated-password-fixture",
      });

      const failedUpdate = await refreshEnvironmentGcafConnection(
        fx.ownerId,
        { stationId: fx.primaryStationId },
        new Date(),
        transport("failed_verification"),
      );
      expect(failedUpdate.ok).toBe(false);
      expect(await designatedStationGcafConnected()).toBe(false);

      await expect(stationPortalLogin()).rejects.toThrow(
        "GCAF is not connected. A business owner must verify the shared login in Settings → Connect GCAF before refreshing station data.",
      );
      const reverifiedLogin = await refreshSharedGcafConnection(
        fx.ownerId,
        {
          stationId: fx.primaryStationId,
          username: "updated-user-fixture",
          password: "updated-password-fixture",
        },
        new Date(),
        transport("success"),
      );
      expect(reverifiedLogin.ok).toBe(true);
      expect(await designatedStationGcafConnected()).toBe(true);

      const preservedLogin = await stationPortalLogin();
      expect(preservedLogin.username).toBe("updated-user-fixture");
      expect(preservedLogin.password).toBe("updated-password-fixture");

      const failedImport = await refreshEnvironmentGcafConnection(
        fx.ownerId,
        { stationId: fx.primaryStationId },
        new Date(),
        transport("failed_certificate_import"),
      );
      expect(failedImport.ok).toBe(false);
      expect(failedImport.message).toContain("shared GCAF login was verified");
      expect(failedImport.state?.status).toBe("NEEDS_ATTENTION");
      expect(failedImport.state?.certificates.status).toBe("FAILED");
      expect(failedImport.state?.inspections.status).toBe("SUCCEEDED");
      expect(await designatedStationGcafConnected()).toBe(true);
      const failedImportLogin = await stationPortalLogin();
      expect(failedImportLogin.username).toBe("updated-user-fixture");
      expect(failedImportLogin.password).toBe("updated-password-fixture");
    });
  });

  it("blocks another owner from reading, replacing or using the managed login before transport", async () => {
    const fx = await createTestWorkspace({ name: "Independent" });
    const before = await systemDb.sharedGcafCredential.findMany();
    let calls = 0;
    const transport = async () => {
      calls++;
      throw Error("Network forbidden");
    };
    await inWorkspace(fx, async () => {
      await expect(sharedGcafCredentials()).rejects.toThrow(/no connected integration/);
      await expect(db.sharedGcafCredential.findMany()).rejects.toThrow(/access denied/);
      await expect(
        connectAndVerifyGcafStation(
          fx.ownerId,
          {
            stationId: fx.primaryStationId,
            stationNumber: "GA100000",
            analyzer: "HT220144",
            providerKind: "LIVE",
          },
          new Date(),
          transport,
        ),
      ).rejects.toThrow(/not enabled/);
      await expect(
        refreshSharedGcafConnection(
          fx.ownerId,
          { stationId: fx.primaryStationId, username: "synthetic", password: "synthetic" },
          new Date(),
          transport,
        ),
      ).rejects.toThrow(/no connected integration/);
    });
    expect(calls).toBe(0);
    expect(await systemDb.sharedGcafCredential.findMany()).toEqual(before);
  });
});
