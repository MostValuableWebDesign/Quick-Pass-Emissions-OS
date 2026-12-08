import { randomBytes } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";

vi.mock("@/lib/access", () => ({ currentUser: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (path: string): never => {
    throw new Error(`TEST_REDIRECT:${path}`);
  },
}));

import { finishSetup } from "@/app/setup/actions";
import { currentUser } from "@/lib/access";
import { db, systemDb } from "@/lib/db";
import { runInScope, type TenantScope } from "@/lib/tenancy/context";
import { connectAndVerifyGcafStation, retryGcafImportPart } from "@/modules/gcaf/connection-service";
import { GEORGIA_REQUIRED_STEPS } from "@/modules/setup/catalog";
import { placeholderStationHash } from "@/modules/setup/service";

const createdBusinessIds: string[] = [];

afterAll(async () => {
  for (const businessId of createdBusinessIds) {
    await systemDb.$transaction(async (tx) => {
      await tx.$executeRaw`DELETE FROM "AuditLog" WHERE "businessId" = ${businessId}`;
      await tx.$executeRaw`DELETE FROM "StationGcafConnection" WHERE "businessId" = ${businessId}`;
      await tx.$executeRaw`DELETE FROM "BusinessSetup" WHERE "businessId" = ${businessId}`;
      await tx.$executeRaw`DELETE FROM "Station" WHERE "businessId" = ${businessId}`;
      await tx.$executeRaw`DELETE FROM "User" WHERE "businessId" = ${businessId}`;
      await tx.$executeRaw`DELETE FROM "Business" WHERE "id" = ${businessId}`;
    });
  }
});

it("keeps Georgia onboarding unfinished until verification and both initial imports succeed", async () => {
  const token = randomBytes(6).toString("hex");
  const business = await systemDb.business.create({
    data: {
      slug: `gcaf-finish-${token}`,
      name: "Georgia GCAF Finish Test",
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
      name: "GCAF Finish Test Owner",
      role: "OWNER",
      active: true,
    },
  });

  const stationHash = placeholderStationHash();
  const station = await systemDb.station.create({
    data: {
      businessId: business.id,
      name: "Georgia GCAF Finish Test Station",
      address: "100 Peachtree St, Atlanta, GA 30303",
      stationHash,
      certificatePortal: true,
      emissionsProgram: "GEORGIA",
      active: true,
    },
  });

  const scope: TenantScope = {
    businessId: business.id,
    businessName: business.name,
    userId: owner.id,
    stationHashes: [stationHash],
    businessStationHashes: [stationHash],
    activeStationHash: stationHash,
    activeStationId: station.id,
    environmentIntegrations: false,
    businessWideAccess: true,
    certificateAccess: true,
    source: "request",
  };

  await runInScope(scope, async () => {
    await db.businessSetup.create({
      data: {
        businessId: business.id,
        step: "review",
        completed: [...GEORGIA_REQUIRED_STEPS],
      },
    });
  });
  vi.mocked(currentUser).mockResolvedValue({
    id: owner.id,
    role: "OWNER",
  } as Awaited<ReturnType<typeof currentUser>>);

  await runInScope(scope, async () => {
    const blockedBeforeConnection = await finishSetup();
    expect(blockedBeforeConnection).toMatchObject({ ok: false });
    expect(blockedBeforeConnection.message).toContain(
      "GCAF station verification and both initial data checks",
    );
    expect((await systemDb.business.findUniqueOrThrow({ where: { id: business.id } })).setupCompletedAt)
      .toBeNull();

    const partial = await connectAndVerifyGcafStation(owner.id, {
      stationId: station.id,
      stationNumber: "GA204810",
      analyzer: "HT220144",
      username: "test-owner",
      password: "test-password",
      providerKind: "TEST_PROVIDER",
      testScenario: "fail_insp_once",
    });
    expect(partial.verified?.stationNumber).toBe("GA204810");
    expect(partial.certificates.status).toBe("SUCCEEDED");
    expect(partial.inspections.status).toBe("FAILED");

    const blockedAfterPartialImport = await finishSetup();
    expect(blockedAfterPartialImport).toMatchObject({ ok: false });
    expect(blockedAfterPartialImport.message).toContain(
      "GCAF station verification and both initial data checks",
    );
    expect((await systemDb.business.findUniqueOrThrow({ where: { id: business.id } })).setupCompletedAt)
      .toBeNull();

    const ready = await retryGcafImportPart(owner.id, {
      stationId: station.id,
      part: "inspections",
    });
    expect(ready.status).toBe("READY");
    expect(ready.certificates.status).toBe("SUCCEEDED");
    expect(ready.inspections.status).toBe("SUCCEEDED");

    await expect(finishSetup()).rejects.toThrow("TEST_REDIRECT:/dashboard");
    expect((await systemDb.business.findUniqueOrThrow({ where: { id: business.id } })).setupCompletedAt)
      .toBeInstanceOf(Date);
  });
});
