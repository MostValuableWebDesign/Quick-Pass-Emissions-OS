import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Business workspace and station isolation, exercised through the real request-scope
 * resolution (signed-in member → business → granted stations), real route handlers and real
 * services. Only the session lookup and Next request objects are simulated. Every external
 * provider call is blocked so nothing is emailed, charged or changed outside this database.
 */
const request = vi.hoisted(() => ({
  userId: null as string | null,
  cookies: new Map<string, string>(),
  connectorCalls: 0,
  networkCalls: 0,
}));
vi.mock("next/headers", () => ({
  headers: async () => {
    const h = new Headers();
    if (request.userId) h.set("x-verify-user", request.userId);
    h.set(
      "cookie",
      [...request.cookies].map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("; "),
    );
    return h;
  },
  cookies: async () => ({
    get: (name: string) =>
      request.cookies.has(name) ? { name, value: request.cookies.get(name)! } : undefined,
    set: (name: string, value: string) => void request.cookies.set(name, value),
    delete: (name: string | { name: string }) =>
      void request.cookies.delete(typeof name === "string" ? name : name.name),
  }),
}));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async ({ headers }: { headers: Headers }) => {
        const id = headers.get("x-verify-user");
        return id ? { user: { id }, session: { userId: id } } : null;
      },
    },
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock("@replit/connectors-sdk", () => ({
  ReplitConnectors: class {
    constructor() {
      request.connectorCalls++;
      throw new Error("Provider connections are blocked in isolation tests.");
    }
  },
}));

import { seal } from "@/modules/station/history/crypto";
import { sourceVisits } from "@/modules/station/source-visits";
import { importIdentity } from "@/modules/business-import/service";
import { assertMaterialOwner } from "@/modules/marketing/material-storage";
import { inStation } from "@/modules/setup/service";
import { systemDb } from "@/lib/system-db";
import { db } from "@/lib/db";
import { setTestTenantScope, testTenantScope, type TenantScope } from "@/lib/tenancy/context";
import {
  currentScope,
  forEachBusiness,
  hasEnvironmentIntegrations,
  runInBusiness,
  STATION_COOKIE,
} from "@/lib/tenancy/scope";
import { QUICK_PASS_BUSINESS_ID } from "@/lib/tenancy/backfill";
import { saveDealer, exportFinance, invoiceDetail } from "@/modules/finance/service";
import { stationConfig } from "@/modules/station/service";
import { selectStation } from "@/app/workspace-actions";
import { GET as invoicePdf } from "@/app/api/invoices/[id]/pdf/route";
import { GET as financeExport } from "@/app/api/finance/export/route";
import { GET as materialFile } from "@/app/api/marketing/materials/[id]/route";
import { GET as payLinkGet, POST as payLinkPost } from "@/app/api/invoices/pay/[token]/route";
import { POST as stripeWebhook } from "@/app/api/invoices/stripe-webhook/route";

const run = randomUUID().slice(0, 8);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const ids = {
  alpha: `verify-alpha-${run}`,
  beta: `verify-beta-${run}`,
  alpha1: `verify-alpha-1-${run}`,
  alpha2: `verify-alpha-2-${run}`,
  beta1: `verify-beta-1-${run}`,
  alphaOwner: `verify-alpha-owner-${run}`,
  alphaManager: `verify-alpha-manager-${run}`,
  betaOwner: `verify-beta-owner-${run}`,
};
const tokens = { alpha: `${randomUUID()}${randomUUID()}`, beta: `${randomUUID()}${randomUUID()}` };
type Records = {
  alphaDealer: string;
  betaDealer: string;
  alphaInvoice: string;
  alphaInvoiceNumber: string;
  betaInvoice: string;
  betaInvoiceNumber: string;
  alphaAuth1: string;
  alphaAuth2: string;
  alphaMaterial: string;
};
const records = {} as Records;
let previousScope: TenantScope | null = null;
const previousStation = process.env.GA_STATION_ID;

function signIn(userId: string | null, stationId?: string) {
  request.userId = userId;
  request.cookies.clear();
  if (stationId) request.cookies.set(STATION_COOKIE, stationId);
}
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });

async function seedBusiness(businessId: string, ownerId: string, prefix: string) {
  return runInBusiness(businessId, async () => {
    const dealer = await saveDealer(ownerId, {
      name: `${prefix} Motors`,
      code: `${prefix}-DLR`,
      billingAddress: `${prefix} billing address`,
      version: 0,
      notes: "",
    });
    const number = `${prefix}-2026-0001`;
    const invoice = await db.dealerInvoice.create({
      data: {
        number,
        dealershipId: dealer.id,
        issueDate: "2026-11-02",
        dueDate: "2026-12-02",
        state: "SENT",
        approvedBy: "independent-fixture-reviewer",
        approvedAt: new Date("2026-11-02T15:00:00Z"),
        sentDate: "2026-11-02",
        deliveryReference: "Fixture delivery",
        subtotalCents: 4500,
        taxBps: 0,
        taxCents: 0,
        totalCents: 4500,
        snapshot: {
          code: `${prefix}-DLR`,
          name: `${prefix} Motors`,
          billingAddress: "Fixture",
          termsDays: 30,
          termsReference: "Net 30",
        },
        notes: "Isolation fixture",
        createdBy: ownerId,
        stripePaymentToken: prefix === "VA" ? tokens.alpha : tokens.beta,
      },
    });
    return { dealer: dealer.id, invoice: invoice.id, number };
  });
}

beforeAll(async () => {
  previousScope = testTenantScope();
  // Resolve every scope from the simulated signed-in request, never from the test fallback.
  setTestTenantScope(null);
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    request.networkCalls++;
    throw new Error("External network is blocked in isolation tests.");
  });
  for (const [id, name, prefix] of [
    [ids.alpha, "Verify Alpha", "VA"],
    [ids.beta, "Verify Beta", "VB"],
  ] as const)
    await systemDb.business.create({ data: { id, name, slug: id, invoicePrefix: prefix } });
  await systemDb.station.createMany({
    data: [
      { id: ids.alpha1, businessId: ids.alpha, name: "Alpha North", stationHash: hash(ids.alpha1) },
      { id: ids.alpha2, businessId: ids.alpha, name: "Alpha South", stationHash: hash(ids.alpha2) },
      { id: ids.beta1, businessId: ids.beta, name: "Beta Main", stationHash: hash(ids.beta1) },
    ],
  });
  await systemDb.user.createMany({
    data: [
      [ids.alphaOwner, ids.alpha, "OWNER", false],
      [ids.alphaManager, ids.alpha, "ADMIN", false],
      [ids.betaOwner, ids.beta, "OWNER", false],
    ].map(([id, businessId, role, allStations]) => ({
      id: id as string,
      businessId: businessId as string,
      role: role as "OWNER" | "ADMIN",
      allStations: allStations as boolean,
      name: `Verify ${id}`,
      email: `${id}@example.test`,
    })),
  });
  // The manager is restricted to Alpha North only.
  await systemDb.userStationAccess.create({
    data: { userId: ids.alphaManager, stationId: ids.alpha1 },
  });
  const alpha = await seedBusiness(ids.alpha, ids.alphaOwner, "VA");
  const beta = await seedBusiness(ids.beta, ids.betaOwner, "VB");
  Object.assign(records, {
    alphaDealer: alpha.dealer,
    alphaInvoice: alpha.invoice,
    alphaInvoiceNumber: alpha.number,
    betaDealer: beta.dealer,
    betaInvoice: beta.invoice,
    betaInvoiceNumber: beta.number,
  });
  records.alphaAuth1 = await runInBusiness(
    ids.alpha,
    async () =>
      (
        await db.stationAuthorization.create({
          data: { stationHash: hash(ids.alpha1), expiresOn: "2027-01-31" },
        })
      ).id,
    { stationId: ids.alpha1 },
  );
  records.alphaAuth2 = await runInBusiness(
    ids.alpha,
    async () =>
      (
        await db.stationAuthorization.create({
          data: { stationHash: hash(ids.alpha2), expiresOn: "2027-02-28" },
        })
      ).id,
    { stationId: ids.alpha2 },
  );
  records.alphaMaterial = await runInBusiness(ids.alpha, async () => {
    await db.businessSetting.create({ data: { id: "business", features: { marketing: true } } });
    const campaign = await db.marketingCampaign.create({
      data: {
        name: "Alpha fixture campaign",
        channel: "FLYERS",
        startDate: "2026-11-01",
        endDate: "2026-11-30",
        createdBy: ids.alphaOwner,
        stationHashes: [hash(ids.alpha1)],
      },
    });
    const material = await db.marketingMaterial.create({
      data: {
        campaignId: campaign.id,
        title: "Alpha flyer",
        createdBy: ids.alphaOwner,
      },
    });
    return material.id;
  });
});

afterAll(async () => {
  signIn(null);
  setTestTenantScope(previousScope);
  if (previousStation === undefined) delete process.env.GA_STATION_ID;
  else process.env.GA_STATION_ID = previousStation;
  vi.restoreAllMocks();
});

describe("business membership", () => {
  it("resolves each signed-in member to only their own business and granted stations", async () => {
    signIn(ids.alphaOwner);
    const owner = await currentScope();
    expect(owner.businessId).toBe(ids.alpha);
    expect(owner.stationHashes.sort()).toEqual([hash(ids.alpha1), hash(ids.alpha2)].sort());
    signIn(ids.alphaManager, ids.alpha2);
    const manager = await currentScope();
    expect(manager.stationHashes).toEqual([hash(ids.alpha1)]);
    // A forged station cookie falls back to a granted station, never the requested one.
    expect(manager.activeStationId).toBe(ids.alpha1);
    signIn(ids.betaOwner);
    expect((await currentScope()).businessId).toBe(ids.beta);
  });

  it("refuses requests whose business cannot be verified", async () => {
    signIn(null);
    await expect(db.dealership.count()).rejects.toThrow(/Sign in/);
    // Non-login staff records (employee/bookkeeper) never establish a workspace session.
    const staff = `verify-staff-${run}`;
    await systemDb.user.create({
      data: {
        id: staff,
        businessId: ids.alpha,
        name: "Staff",
        email: `${staff}@example.test`,
        role: "EMPLOYEE",
      },
    });
    signIn(staff);
    await expect(db.dealership.count()).rejects.toThrow(/not a member/);
    await systemDb.user.update({
      where: { id: ids.alphaManager },
      data: { active: false },
    });
    signIn(ids.alphaManager);
    await expect(db.dealership.count()).rejects.toThrow(/not a member/);
    await systemDb.user.update({ where: { id: ids.alphaManager }, data: { active: true } });
    await systemDb.user.delete({ where: { id: staff } });
  });
});

describe("cross-business access", () => {
  it("hides another business's records from lists, searches and direct IDs", async () => {
    signIn(ids.betaOwner);
    expect(await db.dealership.findUnique({ where: { id: records.alphaDealer } })).toBeNull();
    expect(
      await db.dealerInvoice.findFirst({ where: { number: records.alphaInvoiceNumber } }),
    ).toBeNull();
    const names = (await db.dealership.findMany({ select: { name: true } })).map((d) => d.name);
    expect(names).toContain("VB Motors");
    expect(names).not.toContain("VA Motors");
    // Quick Pass data is not inherited either.
    expect(await db.dealership.count({ where: { businessId: QUICK_PASS_BUSINESS_ID } })).toBe(0);
    expect((await invoiceDetail(ids.betaOwner, records.alphaInvoice)).invoice).toBeNull();
    signIn(ids.alphaOwner);
    expect((await invoiceDetail(ids.alphaOwner, records.alphaInvoice)).invoice?.number).toBe(
      records.alphaInvoiceNumber,
    );
  });

  it("denies direct links and file downloads across businesses, and serves the owner", async () => {
    signIn(ids.betaOwner);
    const denied = await invoicePdf(
      new Request("http://local/pdf"),
      params({ id: records.alphaInvoice }),
    );
    expect(denied.status).toBe(404);
    const material = await materialFile(
      new Request("http://local/material"),
      params({ id: records.alphaMaterial }),
    );
    expect(material.status).toBe(404);
    // Lookup refused for another business (not merely "no file attached").
    expect(await material.text()).toBe("Material not available.");
    signIn(ids.alphaOwner);
    const allowed = await invoicePdf(
      new Request("http://local/pdf"),
      params({ id: records.alphaInvoice }),
    );
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("Content-Type")).toBe("application/pdf");
    // The owner's lookup succeeds; this fixture simply has no stored file to stream.
    const own = await materialFile(
      new Request("http://local/material"),
      params({ id: records.alphaMaterial }),
    );
    expect(await own.text()).toBe("No file attached.");
  });

  it("refuses edits, moves and cross-business references", async () => {
    signIn(ids.betaOwner);
    await expect(
      saveDealer(ids.betaOwner, {
        id: records.alphaDealer,
        version: 0,
        name: "Taken over",
        billingAddress: "Elsewhere",
        notes: "",
      }),
    ).rejects.toThrow();
    await expect(
      db.dealership.update({ where: { id: records.alphaDealer }, data: { name: "Taken over" } }),
    ).rejects.toThrow();
    expect((await db.dealership.updateMany({ data: { notes: "beta only" } })).count).toBe(1);
    await expect(
      db.dealerInvoice.create({
        data: {
          number: "VB-2026-0099",
          dealershipId: records.alphaDealer,
          issueDate: "2026-11-03",
          dueDate: "2026-12-03",
          subtotalCents: 1,
          taxBps: 0,
          taxCents: 0,
          totalCents: 1,
          snapshot: {},
          notes: "",
          createdBy: ids.betaOwner,
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.dealership.create({
        data: { businessId: ids.alpha, code: "X", name: "X", billingAddress: "X" },
      }),
    ).rejects.toThrow(/another business/);
    // The database itself refuses moving a record between businesses.
    await expect(
      systemDb.dealership.update({
        where: { id: records.alphaDealer },
        data: { businessId: ids.beta },
      }),
    ).rejects.toThrow();
    const alpha = await systemDb.dealership.findUniqueOrThrow({
      where: { id: records.alphaDealer },
    });
    expect(alpha.name).toBe("VA Motors");
    expect(alpha.notes).toBe("");
  });

  it("limits exports to the signed-in business", async () => {
    const query = "dataset=invoices&start=2026-11-01&end=2026-11-30";
    signIn(ids.betaOwner);
    const beta = await (await financeExport(new Request(`http://local/export?${query}`))).text();
    expect(beta).toContain(records.betaInvoiceNumber);
    expect(beta).not.toContain(records.alphaInvoiceNumber);
    signIn(ids.alphaOwner);
    const alpha = await exportFinance(ids.alphaOwner, {
      dataset: "invoices",
      start: "2026-11-01",
      end: "2026-11-30",
    });
    expect(alpha).toContain(records.alphaInvoiceNumber);
    expect(alpha).not.toContain(records.betaInvoiceNumber);
  });

  it("starts a new business with its own settings and no connections", async () => {
    await systemDb.businessSetting.upsert({
      where: { businessId: QUICK_PASS_BUSINESS_ID },
      // The privileged fixture client skips the scoped singleton ID mapping.
      create: {
        id: "business",
        businessId: QUICK_PASS_BUSINESS_ID,
        configured: true,
        operatingDays: [1, 2],
      },
      update: {},
    });
    signIn(ids.betaOwner);
    expect(await db.businessSetting.findUnique({ where: { id: "business" } })).toBeNull();
    const own = await db.businessSetting.create({
      data: { id: "business", operatingDays: [3] },
    });
    expect(own.businessId).toBe(ids.beta);
    expect(own.id).not.toBe("business");
    expect(
      await systemDb.businessSetting.findUnique({ where: { id: "business" } }),
    ).toMatchObject({ businessId: QUICK_PASS_BUSINESS_ID });
    expect((await db.businessSetting.findUnique({ where: { id: "business" } }))?.id).toBe(own.id);
    expect(await hasEnvironmentIntegrations()).toBe(false);
    process.env.GA_STATION_ID = "VERIFYSTATION";
    await expect(stationConfig()).rejects.toThrow(/no station portal connection/);
  });
});

describe("station access inside one business", () => {
  it("rejects forged station IDs, unknown hashes, mixed jobs and nested access", async () => {
    signIn(ids.alphaOwner, ids.alpha2);
    const hidden = await db.equipment.create({
      data: { stationId: ids.alpha2, name: "North excluded", code: "second", category: "ANALYZER" },
    });
    signIn(ids.alphaManager, ids.alpha2);
    expect(await db.station.findUnique({ where: { id: ids.alpha2 } })).toBeNull();
    expect(await db.equipment.findUnique({ where: { id: hidden.id } })).toBeNull();
    const business = await db.business.findFirstOrThrow({
      select: { stations: true, tEquipment: true, _count: { select: { stations: true } } },
    });
    expect(business.stations.map((s) => s.id)).toEqual([ids.alpha1]);
    expect(business._count.stations).toBe(1);
    expect(business.tEquipment).toEqual([]);
    await expect(inStation(ids.alpha2, () => db.station.count())).rejects.toThrow(/access denied/);
    await expect(
      db.stationAuthorization.create({
        data: { stationHash: hash(ids.beta1), expiresOn: "2030-02-01" },
      }),
    ).rejects.toThrow(/authorized station/);
    await expect(
      db.inspectionHistoryJob.create({
        data: {
          createdBy: ids.alphaManager,
          startDate: "2026-01-01",
          endDate: "2026-02-01",
          mode: "PORTAL",
          source: "test",
          stationHashes: [hash(ids.alpha1), hash(ids.alpha2)],
        },
      }),
    ).rejects.toThrow(/authorized stations/);
    await expect(
      db.station.update({ where: { id: ids.alpha1 }, data: { stationHash: hash("claim") } }),
    ).rejects.toThrow(/registration/);
    await expect(
      db.userStationAccess.create({ data: { userId: ids.alphaManager, stationId: ids.alpha2 } }),
    ).rejects.toThrow(/Only owners/);
    await expect(
      db.business.update({ where: { id: ids.alpha }, data: { environmentIntegrations: true } }),
    ).rejects.toThrow(/identity/);
    expect(
      (await db.equipment.updateMany({ where: { id: hidden.id }, data: { name: "overwrite" } }))
        .count,
    ).toBe(0);
    await expect(
      db.user.update({ where: { id: ids.alphaManager }, data: { allStations: true } }),
    ).rejects.toThrow(/Only owners/);
    signIn(ids.alphaOwner);
    await expect(
      db.userStationAccess.create({ data: { userId: ids.alphaManager, stationId: ids.beta1 } }),
    ).rejects.toThrow();
    await expect(
      db.userStationAccess.create({ data: { userId: ids.betaOwner, stationId: ids.alpha1 } }),
    ).rejects.toThrow();
    await db.userStationAccess.create({
      data: { userId: ids.alphaManager, stationId: ids.alpha2 },
    });
    expect(
      await db.userStationAccess.deleteMany({
        where: { userId: ids.alphaManager, stationId: ids.alpha2 },
      }),
    ).toEqual({ count: 1 });
    await expect(
      db.station.update({ where: { id: ids.alpha1 }, data: { stationHash: hash("claim") } }),
    ).rejects.toThrow(/registration/);
    await expect(
      db.station.create({
        data: {
          businessId: ids.alpha,
          name: "Claim",
          registeredNumber: true,
          stationHash: hash("claim"),
        },
      }),
    ).rejects.toThrow(/registration/);
  });
  it("allows overlapping source references, invoice numbers, VINs and VIR keys without cross-tenant matches", async () => {
    const input = { sourceName: "Synthetic", sourceFingerprint: hash("same source"), items: [] };
    const keys = new Set<string>();
    for (const [businessId, userId, dealer, station] of [
      [ids.alpha, ids.alphaOwner, records.alphaDealer, ids.alpha1],
      [ids.beta, ids.betaOwner, records.betaDealer, ids.beta1],
    ]) {
      signIn(userId, station);
      keys.add(await importIdentity(input));
      const employee = await db.employee.create({ data: { userId } });
      await db.dailyEmission.create({
        data: {
          employeeId: employee.id,
          date: "2026-01-01",
          count: 2,
          sourceRef: "same",
          reason: "fixture",
          createdBy: userId,
        },
      });
      const upload = await db.dealerVirUpload.create({
        data: { dealershipId: dealer, createdBy: userId, rows: [], expiresAt: new Date() },
      });
      await db.dealerVirRecord.create({
        data: {
          uploadId: upload.id,
          dealershipId: dealer,
          reportKey: "report",
          sourceKey: "source",
          testKey: "test",
          certificate: "A",
          testNumber: "123",
          date: "2026-01-01",
          vinHash: hash("same VIN"),
          outcome: "PASS",
          billing: "BILL",
          testType: "INITIAL",
          createdBy: userId,
        },
      });
      const date = "2026-01-01",
        stationHash = hash(station);
      const imported = await db.stationImport.create({
        data: {
          stationHash,
          digest: "same",
          startDate: date,
          endDate: date,
          status: "HISTORY_ONLY",
          reason: "synthetic",
          createdBy: userId,
        },
      });
      const record = await db.stationRecord.create({ data: { stationHash, historicalOnly: true } });
      const revision = await db.stationRevision.create({
        data: {
          stationHash,
          fingerprint: "matching-inspection",
          recordId: record.id,
          importId: imported.id,
          sourceDate: date,
          businessDate: date,
          inspector: "Fixture",
          outcome: "PASS",
          certificate: "A",
          vehicleSuffix: "0001",
          vehicleHash: hash("same VIN"),
        },
      });
      await db.stationRecord.update({
        where: { id: record.id },
        data: { currentRevisionId: revision.id },
      });
      await db.stationInspectionEvidence.create({
        data: {
          stationHash,
          recordId: record.id,
          revisionId: revision.id,
          source: "test",
          signature: "same",
          sourceId: "same",
          sourceKind: "VIR",
          businessDate: date,
          vinHash: hash("same VIN"),
          payment: "PAID",
          retest: "INITIAL",
          completion: "COMPLETED",
          payload: seal({ original: "synthetic" }, "inspection:" + record.id),
          provenance: "fixture",
          createdBy: userId,
        },
      });
      const visits = await sourceVisits(db, [hash(ids.alpha1), hash(ids.beta1)]);
      expect(visits.map((r) => r.id)).toEqual([record.id]);
      await db.stationVehiclePlate.create({
        data: {
          stationHash: hash(station),
          vinHash: hash("same VIN"),
          plateHash: hash("synthetic"),
        },
      });
      await db.dealerInvoice.create({
        data: {
          number: "SHARED-01",
          issueDate: "2026-01-01",
          dueDate: "2026-01-31",
          dealershipId: dealer,
          totalCents: 100,
          subtotalCents: 100,
          taxCents: 0,
          taxBps: 0,
          snapshot: {},
          notes: "fixture",
          createdBy: userId,
        },
      });
      await db.notification.create({ data: { userId, title: "test", key: "matching-key" } });
      expect(await db.notification.count({ where: { key: "matching-key" } })).toBe(1);
      expect(await db.dailyEmission.count({ where: { sourceRef: "same" } })).toBe(1);
      expect(await db.dealerInvoice.count({ where: { number: "SHARED-01" } })).toBe(1);
      expect(await db.stationVehiclePlate.count({ where: { vinHash: hash("same VIN") } })).toBe(1);
      expect(
        (await db.dealerVirRecord.findMany({ where: { testKey: "test" } })).map(
          (r) => r.businessId,
        ),
      ).toEqual([businessId]);
    }
    expect(keys.size).toBe(2);
    signIn(ids.alphaManager);
    await expect(sourceVisits(db, [hash(ids.alpha2)])).rejects.toThrow(/access denied/);
    expect(await db.stationInspectionEvidence.count()).toBe(1);
    expect(await db.stationInspectionEvidence.count({ where: { businessId: ids.beta } })).toBe(0);
  });
  it("rejects a foreign or traversing private path before storage access", () => {
    const root = "/private";
    const path = root + "/marketing/" + ids.alpha + "/object";
    expect(() => assertMaterialOwner(path, root, ids.alpha)).not.toThrow();
    expect(() => assertMaterialOwner(path, root, ids.beta)).toThrow();
    expect(() => assertMaterialOwner(root + "/marketing/legacy", root, "quick-pass")).not.toThrow();
    expect(() => assertMaterialOwner(root + "/marketing/legacy", root, ids.beta)).toThrow();
    expect(() =>
      assertMaterialOwner(root + "/marketing/" + ids.beta + "/../secret", root, ids.beta),
    ).toThrow();
  });
  it("limits a restricted manager to the granted station's records", async () => {
    signIn(ids.alphaManager);
    const visible = (await db.stationAuthorization.findMany({ select: { id: true } })).map(
      (r) => r.id,
    );
    expect(visible).toEqual([records.alphaAuth1]);
    expect(
      await db.stationAuthorization.findUnique({ where: { id: records.alphaAuth2 } }),
    ).toBeNull();
    await expect(
      db.stationAuthorization.update({
        where: { id: records.alphaAuth2 },
        data: { expiresOn: "2030-01-01" },
      }),
    ).rejects.toThrow();
    await expect(
      db.stationAuthorization.create({
        data: { stationHash: hash(ids.alpha2), expiresOn: "2030-01-01" },
      }),
    ).rejects.toThrow(/outside your authorized station/);
    // Business-level records stay shared across the business's stations in Phase 1.
    expect(await db.dealership.findUnique({ where: { id: records.alphaDealer } })).not.toBeNull();
  });

  it("refuses switching to an ungranted station and lets the owner switch", async () => {
    signIn(ids.alphaManager);
    const form = new FormData();
    form.set("stationId", ids.alpha2);
    const refused = await selectStation({}, form);
    expect(refused.ok).toBe(false);
    expect(request.cookies.get(STATION_COOKIE)).toBeUndefined();
    form.set("stationId", ids.beta1);
    expect((await selectStation({}, form)).ok).toBe(false);

    signIn(ids.alphaOwner);
    form.set("stationId", ids.alpha2);
    expect((await selectStation({}, form)).ok).toBe(true);
    expect(request.cookies.get(STATION_COOKIE)).toBe(ids.alpha2);
    const visible = (await db.stationAuthorization.findMany({ select: { id: true } })).map(
      (r) => r.id,
    );
    expect(visible).toEqual([records.alphaAuth2]);
  });
});

describe("business-wide records for managers", () => {
  it("refuses business-wide records without the grant and keeps station work available", async () => {
    await systemDb.user.update({
      where: { id: ids.alphaManager },
      data: { businessWideAccess: false },
    });
    try {
      signIn(ids.alphaManager);
      expect((await currentScope()).businessWideAccess).toBe(false);
      await expect(db.dealership.count()).rejects.toThrow(/business-wide records/);
      await expect(
        db.dealerInvoice.findUnique({ where: { id: records.alphaInvoice } }),
      ).rejects.toThrow(/business-wide records/);
      await expect(
        db.marketingCampaign.create({
          data: {
            name: "Refused",
            channel: "FLYERS",
            startDate: "2026-11-01",
            endDate: "2026-11-30",
            createdBy: ids.alphaManager,
            stationHashes: [hash(ids.alpha1)],
          },
        }),
      ).rejects.toThrow(/business-wide records/);
      // Nested includes cannot reach business-wide records through another model either.
      await expect(db.employee.findMany({ include: { payrollLines: true } })).rejects.toThrow(
        /business-wide records/,
      );
      const pdf = await invoicePdf(
        new Request("http://local/pdf"),
        params({ id: records.alphaInvoice }),
      );
      expect(pdf.status).not.toBe(200);
      const exported = await financeExport(
        new Request("http://local/export?dataset=invoices&start=2026-11-01&end=2026-11-30"),
      );
      expect(exported.status).not.toBe(200);
      expect(await exported.text()).not.toContain(records.alphaInvoiceNumber);
      // Station-level records stay available for the granted station.
      expect(
        (await db.stationAuthorization.findMany({ select: { id: true } })).map((r) => r.id),
      ).toEqual([records.alphaAuth1]);
      // Owners always keep business-wide access.
      signIn(ids.alphaOwner);
      expect(await db.dealership.findUnique({ where: { id: records.alphaDealer } })).not.toBeNull();
    } finally {
      await systemDb.user.update({
        where: { id: ids.alphaManager },
        data: { businessWideAccess: true },
      });
    }
    signIn(ids.alphaManager);
    expect(await db.dealership.findUnique({ where: { id: records.alphaDealer } })).not.toBeNull();
  });
});

describe("database guard and ownership verification", () => {
  it("refuses unowned rows while several businesses exist", async () => {
    await expect(
      systemDb.$executeRawUnsafe(
        `INSERT INTO "Closure" (id, date, reason) VALUES ($1, '2030-01-01', 'Guard check')`,
        `verify-closure-${run}`,
      ),
    ).rejects.toThrow(/Business ownership is required/);
  });

  it("refuses a new business while any business is unverified", async () => {
    const original = await systemDb.business.findUniqueOrThrow({ where: { id: ids.alpha } });
    expect(original.ownershipVerifiedAt).not.toBeNull();
    await systemDb.business.update({
      where: { id: ids.alpha },
      data: { ownershipVerifiedAt: null },
    });
    try {
      const extra = `verify-gamma-${run}`;
      await expect(
        systemDb.business.create({
          data: { id: extra, name: "Verify Gamma", slug: extra, invoicePrefix: "VG" },
        }),
      ).rejects.toThrow(/Verify record ownership/);
    } finally {
      await systemDb.business.update({
        where: { id: ids.alpha },
        data: { ownershipVerifiedAt: original.ownershipVerifiedAt },
      });
    }
  });
});

describe("payment and job routing (test integrations only)", () => {
  it("routes payment links only into the invoice's business and never reaches Stripe", async () => {
    signIn(null);
    const before = { connectors: request.connectorCalls, network: request.networkCalls };
    const unknown = await payLinkGet(
      new Request("http://local/pay"),
      params({ token: "f".repeat(72) }),
    );
    expect(unknown.status).toBe(410);
    const page = await payLinkGet(new Request("http://local/pay"), params({ token: tokens.alpha }));
    expect(page.status).toBe(410);
    // Alpha has no payment connection: starting payment is refused before any provider call.
    const start = await payLinkPost(
      new Request("http://local/pay", { method: "POST" }),
      params({ token: tokens.alpha }),
    );
    expect(start.status).not.toBe(303);
    expect(request.connectorCalls).toBe(before.connectors);
    expect(request.networkCalls).toBe(before.network);
    expect(
      await systemDb.dealerInvoicePaymentLink.count({ where: { invoiceId: records.alphaInvoice } }),
    ).toBe(0);
  });

  it("ignores webhooks for unknown invoices and routes known ones to their business", async () => {
    const before = { connectors: request.connectorCalls, network: request.networkCalls };
    const post = (invoiceId: string) =>
      stripeWebhook(
        new Request("http://local/webhook", {
          method: "POST",
          body: JSON.stringify({ id: "evt_verify", data: { object: { id: invoiceId } } }),
        }),
      );
    expect(await (await post("in_unknownverify")).json()).toMatchObject({ result: "ignored" });
    await runInBusiness(ids.beta, () =>
      db.dealerInvoicePaymentLink.create({
        data: {
          invoiceId: records.betaInvoice,
          stripeInvoiceId: `in_verify${run}`,
          amountCents: 4500,
          requestId: `verify-${run}`,
          state: "OPEN",
        },
      }),
    );
    // Routed to Beta, which has no Stripe connection, so confirmation is refused (retryable).
    expect((await post(`in_verify${run}`)).status).toBe(503);
    expect(request.connectorCalls).toBe(before.connectors);
    expect(request.networkCalls).toBe(before.network);
    expect(await systemDb.dealerPayment.count({ where: { invoiceId: records.betaInvoice } })).toBe(
      0,
    );
  });

  it("runs jobs once per business inside that business only", async () => {
    signIn(null);
    const results = await forEachBusiness(async (scope) => ({
      id: scope.businessId,
      dealers: (await db.dealership.findMany({ select: { businessId: true } })).map(
        (d) => d.businessId,
      ),
      integrations: await hasEnvironmentIntegrations(),
    }));
    const alpha = results.find((r) => r.businessId === ids.alpha)!.result;
    const beta = results.find((r) => r.businessId === ids.beta)!.result;
    expect(new Set(alpha.dealers)).toEqual(new Set([ids.alpha]));
    expect(new Set(beta.dealers)).toEqual(new Set([ids.beta]));
    expect(alpha.integrations).toBe(false);
    expect(beta.integrations).toBe(false);
    const perStation = await forEachBusiness(
      async () =>
        (await db.stationAuthorization.findMany({ select: { id: true } })).map((r) => r.id),
      { perStation: true },
    );
    const alphaRuns = perStation.filter((r) => r.businessId === ids.alpha);
    expect(alphaRuns.map((r) => r.result)).toEqual([[records.alphaAuth1], [records.alphaAuth2]]);
  });
});
