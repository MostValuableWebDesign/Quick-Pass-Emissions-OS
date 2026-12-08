import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, systemDb } from "@/lib/db";
import { runInScope, type TenantScope } from "@/lib/tenancy/context";
import { placeholderStationHash, stationNumberHash } from "@/modules/setup/service";
import {
  connectAndVerifyGcafStation,
  designatedStationGcafReady,
  resetEnvironmentGcafCredentials,
  readStationGcafSetupState,
  requestManualGcafSetup,
  retryGcafImportPart,
  updateEnvironmentGcafCredentials,
} from "@/modules/gcaf/connection-service";
import { CERTIFICATE_ANALYZER } from "@/modules/certificates/portal-types";
import { createGcafTestProviderTransport } from "@/modules/gcaf/test-provider";
import { certificatePortalConnection } from "@/modules/certificates/connection";
import { readCertificatePortalStatus } from "@/modules/certificates/portal";
import { readDashboard } from "@/modules/station/dashboard-service";
import { stationPortalLogin } from "@/lib/tenancy/integrations";
import { nextStep, requiredComplete, setupSteps, stepAvailable } from "@/modules/setup/catalog";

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

async function createTestWorkspace(options: {
  name: string;
  withSecondStation?: boolean;
}): Promise<WorkspaceFixture> {
  const token = randomBytes(6).toString("hex");
  const slug = `gcaf-test-${token}`;
  const business = await systemDb.business.create({
    data: {
      slug,
      name: options.name,
      environmentIntegrations: false,
      setupRequired: true,
      testPriceCents: 2500,
    },
  });
  createdBusinessIds.push(business.id);

  const owner = await systemDb.user.create({
    data: {
      businessId: business.id,
      email: `owner-${token}@gcaf-test.example`,
      name: `${options.name} Owner`,
      role: "OWNER",
      active: true,
    },
  });

  const primaryHash = placeholderStationHash();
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

beforeAll(() => {
  process.env.BETTER_AUTH_SECRET =
    process.env.BETTER_AUTH_SECRET || "test-secret-for-gcaf-setup-verification-only";
});

afterAll(async () => {
  for (const businessId of createdBusinessIds) {
    await systemDb.$transaction(async (tx) => {
      await tx.$executeRaw`DELETE FROM "AuditLog" WHERE "businessId" = ${businessId}`;
      await tx.$executeRaw`DELETE FROM "StationGcafConnection" WHERE "businessId" = ${businessId}`;
      await tx.$executeRaw`DELETE FROM "Station" WHERE "businessId" = ${businessId}`;
      await tx.$executeRaw`DELETE FROM "User" WHERE "businessId" = ${businessId}`;
      await tx.$executeRaw`DELETE FROM "Business" WHERE "id" = ${businessId}`;
    });
  }
});

describe("GCAF onboarding & setup flow", () => {
  it("requires Connect GCAF right after Stations for Georgia stations and skips it for non-Georgia", () => {
    const gaSteps = setupSteps([], { georgiaStation: true });
    expect(gaSteps.slice(0, 4)).toEqual(["business", "stations", "gcaf", "hours"]);
    expect(nextStep("stations", [], { georgiaStation: true })).toBe("gcaf");
    expect(nextStep("gcaf", [], { georgiaStation: true })).toBe("hours");
    expect(stepAvailable("hours", ["business", "stations"], [], { georgiaStation: true })).toBe(
      false,
    );
    expect(
      requiredComplete(["business", "stations", "hours", "pricing", "extras"], {
        georgiaStation: true,
      }),
    ).toBe(false);
    expect(
      requiredComplete(["business", "stations", "gcaf", "hours", "pricing", "extras"], {
        georgiaStation: true,
      }),
    ).toBe(true);

    // Non-Georgia keeps the original 5 required steps.
    const otherSteps = setupSteps([], { georgiaStation: false });
    expect(otherSteps).not.toContain("gcaf");
  });

  it("verifies station, imports certificates + recent inspections, encrypts credentials, and populates workspace", async () => {
    const fx = await createTestWorkspace({ name: "Peachtree Emissions", withSecondStation: true });
    const secretPass = "SuperSecret-GCAF-Pass-991!";
    const secretUser = "peachtree.owner@example.com";

    await inWorkspace(fx, async () => {
      const initial = await readStationGcafSetupState(fx.primaryStationId);
      expect(await designatedStationGcafReady()).toBe(false);
      expect(initial.status).toBe("NOT_CONNECTED");
      expect(initial.canFinish).toBe(false);
      expect(initial.additionalStations).toHaveLength(1);
      expect(initial.additionalStations[0].status).toBe("Setup incomplete");

      const connected = await connectAndVerifyGcafStation(fx.ownerId, {
        stationId: fx.primaryStationId,
        stationNumber: "GA204810",
        analyzer: "HT220144",
        username: secretUser,
        password: secretPass,
        providerKind: "TEST_PROVIDER",
        testScenario: "success",
      });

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

      // Credentials must never appear in serialized UI state or audit logs.
      const serialized = JSON.stringify(connected);
      expect(serialized).not.toContain(secretPass);
      expect(serialized).not.toContain(secretUser);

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
        // Credentials stored encrypted in StationGcafConnection.
        const rawRow = await db.stationGcafConnection.findUnique({
          where: { stationId: fx.primaryStationId },
        });
        expect(rawRow?.sealedCredentials).toBeTruthy();
        expect(rawRow?.sealedCredentials).not.toContain(secretPass);
        expect(rawRow?.sealedCredentials).not.toContain(secretUser);

        // Certificates & Performance read this workspace's own imported data.
        const certStatus = await readCertificatePortalStatus();
        expect(certStatus.connected).toBe(true);
        expect(certStatus.station).toContain("GA204810");
        expect(certStatus.analyzer).toBe("HT220144");
        expect(certStatus.balance).toBe(42);

        const perf = await readDashboard(fx.ownerId, {
          start: connected.inspections.periodEnd ?? undefined,
          end: connected.inspections.periodEnd ?? undefined,
          trendDays: 7,
        });
        const login = await stationPortalLogin();
        expect(login.username).toBe(secretUser);
        expect(perf.hasSavedReportData).toBe(true);
        expect(perf.summary.reportedTests).toBe(3);
        expect(perf.summary.cars).toBe(3);

        // Progress persists across reloads.
        const reloaded = await readStationGcafSetupState(fx.primaryStationId);
        expect(reloaded.status).toBe("READY");
        expect(reloaded.canFinish).toBe(true);
        expect(reloaded.certificates.balance).toBe(42);
        expect(reloaded.inspections.totalCount).toBe(5);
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
        username: "wrong.user",
        password: "wrong-password-secret",
        providerKind: "TEST_PROVIDER",
        testScenario: "wrong_station",
      });
      expect(wrong.status).toBe("NEEDS_ATTENTION");
      expect(wrong.canFinish).toBe(false);
      expect(wrong.verified).toBeNull();
      expect(wrong.certificates.status).toBe("PENDING");
      expect(wrong.inspections.status).toBe("PENDING");
      expect(wrong.nextAction).toContain("station number");
      expect(JSON.stringify(wrong)).not.toContain("wrong-password-secret");

      const badCreds = await connectAndVerifyGcafStation(fx.ownerId, {
        stationId: fx.primaryStationId,
        stationNumber: "GA999001",
        analyzer: "HT999001",
        username: "bad.user",
        password: "bad-password-secret",
        providerKind: "TEST_PROVIDER",
        testScenario: "failed_verification",
      });
      expect(badCreds.status).toBe("NEEDS_ATTENTION");
      expect(badCreds.canFinish).toBe(false);
      expect(badCreds.certificates.status).toBe("PENDING");
      expect(badCreds.inspections.status).toBe("PENDING");
      expect(badCreds.nextAction).toContain("username and password");
      expect(JSON.stringify(badCreds)).not.toContain("bad-password-secret");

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
        username: "retry.owner",
        password: "retry-secret-value",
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
        username: "new.owner",
        password: "new-owner-secret",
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
      where: { environmentIntegrations: true },
      include: { stations: { where: { active: true }, orderBy: { createdAt: "asc" } } },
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

  it("verifies and saves an environment station login without changing the shared secret", async () => {
    const fx = await createTestWorkspace({ name: "Environment GCAF Credentials" });
    const stationNumber = `GA${randomBytes(3).toString("hex").toUpperCase()}`;
    const stationHash = stationNumberHash(stationNumber);
    process.env.GA_STATION_ID = stationNumber;
    process.env.GA_DASHBOARD_USERNAME = "shared-user-fixture";
    process.env.GA_DASHBOARD_PASSWORD = "shared-password-fixture";

    await systemDb.business.update({
      where: { id: fx.businessId },
      data: { environmentIntegrations: true },
    });
    await systemDb.station.update({
      where: { id: fx.primaryStationId },
      data: {
        stationHash,
        registeredNumber: true,
        emissionsProgram: "GEORGIA",
        certificatePortal: false,
      },
    });

    const envScope: TenantScope = {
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

      const result = await updateEnvironmentGcafCredentials(
        fx.ownerId,
        {
          stationId: pageState.station!.id,
          username: "station-login-fixture",
          password: "station-password-fixture",
        },
        new Date(),
        transport("success"),
      );
      expect(result.ok).toBe(true);
      expect(result.message).toContain(
        "Certificate balance and recent inspection data were refreshed",
      );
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
      expect(process.env.GA_DASHBOARD_USERNAME).toBe("shared-user-fixture");
      expect(process.env.GA_DASHBOARD_PASSWORD).toBe("shared-password-fixture");

      const connection = await db.stationGcafConnection.findUnique({
        where: { stationId: fx.primaryStationId },
        select: { status: true, sealedCredentials: true, verifiedAt: true },
      });
      expect(connection?.status).toBe("READY");
      expect(connection?.verifiedAt).toBeTruthy();
      expect(connection?.sealedCredentials).toBeTruthy();
      expect(connection?.sealedCredentials).not.toContain("station-password-fixture");

      const login = await stationPortalLogin();
      expect(login.username).toBe("station-login-fixture");
      expect(login.password).toBe("station-password-fixture");
      const state = await readStationGcafSetupState(fx.primaryStationId);
      expect(state.isEnvironmentConnection).toBe(true);
      expect(state.hasCredentialOverride).toBe(true);

      const failedUpdate = await updateEnvironmentGcafCredentials(
        fx.ownerId,
        {
          stationId: fx.primaryStationId,
          username: "replacement-fixture",
          password: "replacement-password-fixture",
        },
        new Date(),
        transport("failed_verification"),
      );
      expect(failedUpdate.ok).toBe(false);

      const preservedLogin = await stationPortalLogin();
      expect(preservedLogin.username).toBe("station-login-fixture");
      expect(preservedLogin.password).toBe("station-password-fixture");

      const failedImport = await updateEnvironmentGcafCredentials(
        fx.ownerId,
        {
          stationId: fx.primaryStationId,
          username: "refreshed-login-fixture",
          password: "refreshed-password-fixture",
        },
        new Date(),
        transport("failed_certificate_import"),
      );
      expect(failedImport.ok).toBe(false);
      expect(failedImport.message).toContain("login verified and saved");
      expect(failedImport.state?.status).toBe("NEEDS_ATTENTION");
      expect(failedImport.state?.certificates.status).toBe("FAILED");
      expect(failedImport.state?.inspections.status).toBe("SUCCEEDED");
      const failedImportLogin = await stationPortalLogin();
      expect(failedImportLogin.username).toBe("refreshed-login-fixture");
      expect(failedImportLogin.password).toBe("refreshed-password-fixture");

      const reset = await resetEnvironmentGcafCredentials(fx.ownerId, {
        stationId: fx.primaryStationId,
      });
      expect(reset.ok).toBe(true);
      const sharedLogin = await stationPortalLogin();
      expect(sharedLogin.username).toBe("shared-user-fixture");
      expect(sharedLogin.password).toBe("shared-password-fixture");
      expect((await readStationGcafSetupState(fx.primaryStationId)).hasCredentialOverride).toBe(
        false,
      );
    });
  });
});
