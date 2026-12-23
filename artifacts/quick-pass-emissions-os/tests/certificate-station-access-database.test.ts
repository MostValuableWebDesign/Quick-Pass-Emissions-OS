import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Certificate records follow the certificate station, separately from the business-wide grant.
 * One business with two stations: the certificate (portal) station and a second station.
 * Managers on each station have business-wide records turned off. Scopes are resolved from a
 * simulated signed-in request; every external provider call is blocked.
 */
const request = vi.hoisted(() => ({ userId: null as string | null, networkCalls: 0 }));
vi.mock("next/headers", () => ({
  headers: async () => {
    const h = new Headers();
    if (request.userId) h.set("x-verify-user", request.userId);
    return h;
  },
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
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
      throw new Error("Provider connections are blocked in isolation tests.");
    }
  },
}));

import { systemDb } from "@/lib/system-db";
import { db } from "@/lib/db";
import {
  runInScope,
  setTestTenantScope,
  testTenantScope,
  type TenantScope,
} from "@/lib/tenancy/context";
import { currentScope, memberScope, runInBusiness } from "@/lib/tenancy/scope";
import {
  CERTIFICATE_BALANCE_ACTION,
  CERTIFICATE_PORTAL_SCOPE,
  readCertificatePortalStatus,
  readCertificatePortalStatusForRender,
} from "@/modules/certificates/portal";
import {
  CERTIFICATE_HISTORY_ACTION,
  readCertificateInsights,
} from "@/modules/certificates/order-history";
import { CERTIFICATE_ANALYZER, CERTIFICATE_STATION } from "@/modules/certificates/portal-types";
import { businessDashboard } from "@/modules/dashboard/service";
import { readDashboard } from "@/modules/station/dashboard-service";
import { managerOverview } from "@/modules/manager/service";
import { createManagerAccount } from "@/app/actions";
import {
  refreshCertificateBalanceAction,
  refreshCertificateInsightsAction,
} from "@/app/certificate-portal-actions";
import {
  lowVolumeSettings,
  saveLowVolumeSettings,
  runLowVolumeAlerts,
} from "@/modules/automation/low-volume";
import {
  certificateEmailSettings,
  saveCertificateEmailPolicy,
} from "@/modules/automation/certificate-email-settings";
import {
  certificateMonitorScheduleSettings,
  saveCertificateMonitorSchedule,
} from "@/modules/automation/certificate-monitor-schedule";
import { saveCertificateAlertThreshold } from "@/modules/certificates/portal";
import { doorOverview, runDoorAccess } from "@/modules/security/service";

const run = randomUUID().slice(0, 8);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const ids = {
  business: `verify-cert-${run}`,
  certStation: `verify-cert-portal-${run}`,
  otherStation: `verify-cert-other-${run}`,
  owner: `verify-cert-owner-${run}`,
  certManager: `verify-cert-mgr-a-${run}`,
  otherManager: `verify-cert-mgr-b-${run}`,
  legacyManager: `verify-cert-mgr-legacy-${run}`,
  cedarBusiness: `verify-cedar-lane-${run}`,
  cedarStation: `verify-cedar-station-${run}`,
  cedarOwner: `verify-cedar-owner-${run}`,
  cedarEmployee: `verify-cedar-employee-${run}`,
  cedarEmployeeRecord: `verify-cedar-employee-record-${run}`,
  newBusiness: `verify-new-workspace-${run}`,
  newStation: `verify-new-station-${run}`,
  newOwner: `verify-new-owner-${run}`,
  newEmployee: `verify-new-employee-${run}`,
  newEmployeeRecord: `verify-new-employee-record-${run}`,
};
const now = new Date();
let previousScope: TenantScope | null = null;
const previousStation = process.env.GA_STATION_ID;
const signIn = (userId: string | null) => void (request.userId = userId);
/**
 * Act as a signed-in member: the session lookup sees the user and the scope is the same fresh
 * membership resolution a request uses. (Concurrent dynamic imports of the mocked request
 * headers are unreliable under Vitest, so the resolved scope is installed explicitly.)
 */
async function as<T>(
  userId: string,
  work: () => Promise<T>,
  preferredStationId: string | null = null,
) {
  signIn(userId);
  return runInScope(await memberScope(userId, preferredStationId), work);
}
const isCertificateItem = (id: string) => id.startsWith("certificate-stock:");

beforeAll(async () => {
  previousScope = testTenantScope();
  setTestTenantScope(null);
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    request.networkCalls++;
    throw new Error("External network is blocked in isolation tests.");
  });
  // This environment's portal connection belongs to the first station.
  process.env.GA_STATION_ID = ids.certStation;
  // Leave any existing connected workspace untouched: only this fixture business is connected
  // for the duration of the test, then restored.
  await systemDb.business.create({
    data: {
      id: ids.business,
      name: "Verify Certificates",
      slug: ids.business,
      invoicePrefix: "VC",
      environmentIntegrations: false,
    },
  });
  await systemDb.station.createMany({
    data: [
      {
        id: ids.certStation,
        businessId: ids.business,
        name: "Portal station",
        stationHash: hash(ids.certStation),
        certificatePortal: true,
      },
      {
        id: ids.otherStation,
        businessId: ids.business,
        name: "Second station",
        stationHash: hash(ids.otherStation),
      },
    ],
  });
  await systemDb.user.createMany({
    data: [
      { id: ids.owner, role: "OWNER" as const, allStations: true, businessWideAccess: true },
      {
        id: ids.certManager,
        role: "ADMIN" as const,
        allStations: false,
        businessWideAccess: false,
      },
      {
        id: ids.otherManager,
        role: "ADMIN" as const,
        allStations: false,
        businessWideAccess: false,
      },
    ].map((u) => ({
      ...u,
      businessId: ids.business,
      name: `Verify ${u.id}`,
      email: `${u.id}@example.test`,
    })),
  });
  await systemDb.business.createMany({
    data: [
      {
        id: ids.cedarBusiness,
        name: "Cedar Lane Test Emissions",
        slug: ids.cedarBusiness,
        invoicePrefix: "CL",
        environmentIntegrations: false,
      },
      {
        id: ids.newBusiness,
        name: "New Workspace Test Emissions",
        slug: ids.newBusiness,
        invoicePrefix: "NW",
        environmentIntegrations: false,
      },
    ],
  });
  for (const businessId of [ids.cedarBusiness, ids.newBusiness]) {
    await systemDb.businessSetting.create({
      data: { id: "business:" + businessId, businessId, features: { staffingAlerts: true } },
    });
  }
  await systemDb.station.createMany({
    data: [
      {
        id: ids.cedarStation,
        businessId: ids.cedarBusiness,
        name: "Cedar Lane",
        stationHash: hash(ids.cedarStation),
        certificatePortal: true,
      },
      {
        id: ids.newStation,
        businessId: ids.newBusiness,
        name: "New Workspace",
        stationHash: hash(ids.newStation),
        certificatePortal: true,
      },
    ],
  });
  await systemDb.user.createMany({
    data: [
      {
        id: ids.cedarOwner,
        businessId: ids.cedarBusiness,
        role: "OWNER",
        allStations: true,
        name: "Cedar Lane Owner",
        email: `${ids.cedarOwner}@example.test`,
      },
      {
        id: ids.cedarEmployee,
        businessId: ids.cedarBusiness,
        role: "EMPLOYEE",
        allStations: false,
        name: "Cedar Lane Associate",
        email: `${ids.cedarEmployee}@example.test`,
      },
      {
        id: ids.newOwner,
        businessId: ids.newBusiness,
        role: "OWNER",
        allStations: true,
        name: "New Workspace Owner",
        email: `${ids.newOwner}@example.test`,
      },
      {
        id: ids.newEmployee,
        businessId: ids.newBusiness,
        role: "EMPLOYEE",
        allStations: false,
        name: "New Workspace Associate",
        email: `${ids.newEmployee}@example.test`,
      },
    ],
  });
  for (const [userId, stationId] of [
    [ids.certManager, ids.certStation],
    [ids.otherManager, ids.otherStation],
  ])
    await systemDb.userStationAccess.create({ data: { userId, stationId } });
  // Employees let the Operations overview resolve each manager.
  for (const userId of [ids.owner, ids.certManager, ids.otherManager])
    await runInBusiness(ids.business, () => db.employee.create({ data: { userId, phone: "" } }));
  await runInBusiness(ids.cedarBusiness, async () => {
    await db.employee.create({
      data: { id: ids.cedarEmployeeRecord, userId: ids.cedarEmployee, phone: "" },
    });
    await db.employee.create({ data: { userId: ids.cedarOwner, phone: "" } });
  });
  await runInBusiness(ids.newBusiness, async () => {
    await db.employee.create({
      data: { id: ids.newEmployeeRecord, userId: ids.newEmployee, phone: "" },
    });
    await db.employee.create({ data: { userId: ids.newOwner, phone: "" } });
  });
  // An independent business may exercise a tenant-bound preview, never the environment login.
  await systemDb.stationGcafConnection.create({
    data: {
      businessId: ids.business,
      stationId: ids.certStation,
      stationHash: hash(ids.certStation),
      providerKind: "TEST_PROVIDER",
      status: "READY",
      verifiedAt: now,
      verifiedStationNumber: "PREVIEW-ONLY",
      verifiedStationLabel: CERTIFICATE_STATION,
      verifiedAnalyzer: CERTIFICATE_ANALYZER,
    },
  });
  // A current, low portal balance and one saved order, as the portal job would store them.
  await runInBusiness(ids.business, async () => {
    await db.auditLog.create({
      data: {
        actorId: ids.owner,
        action: CERTIFICATE_BALANCE_ACTION,
        entityId: CERTIFICATE_PORTAL_SCOPE,
        details: {
          balance: 12,
          checkedAt: now.toISOString(),
          station: CERTIFICATE_STATION,
          analyzer: CERTIFICATE_ANALYZER,
        },
      },
    });
    await db.auditLog.create({
      data: {
        actorId: ids.owner,
        action: CERTIFICATE_HISTORY_ACTION,
        entityId: CERTIFICATE_PORTAL_SCOPE,
        details: {
          checkedAt: now.toISOString(),
          orders: [
            {
              transactionId: `T-${run}`,
              analyzer: CERTIFICATE_ANALYZER,
              quantity: 300,
              saleDate: "2026-11-02",
              saleTime: "10:00",
              analyzerFlag: "",
            },
          ],
        },
      },
    });
  });
});

afterAll(async () => {
  signIn(null);
  await systemDb.business.update({
    where: { id: ids.business },
    data: { environmentIntegrations: false },
  });
  setTestTenantScope(previousScope);
  if (previousStation === undefined) delete process.env.GA_STATION_ID;
  else process.env.GA_STATION_ID = previousStation;
  vi.restoreAllMocks();
});

describe("certificate access follows the certificate station", () => {
  it("is separate from the business-wide grant", async () => {
    signIn(ids.certManager);
    const certScope = await currentScope();
    expect(certScope.businessWideAccess).toBe(false);
    expect(certScope.certificateAccess).toBe(true);

    signIn(ids.otherManager);
    const otherScope = await currentScope();
    expect(otherScope.businessWideAccess).toBe(false);
    expect(otherScope.certificateAccess).toBe(false);

    signIn(ids.owner);
    expect((await currentScope()).certificateAccess).toBe(true);
  });

  it("shows balances, forecasts and order history only to the assigned station's manager", async () => {
    await as(ids.certManager, async () => {
      const shown = await readCertificateInsights(now);
      expect(shown.portal.balance).toBe(12);
      expect(shown.orders).toHaveLength(1);
    });

    await as(ids.otherManager, async () => {
      const hidden = await readCertificateInsights(now);
      expect(hidden.portal.balance).toBeNull();
      expect(hidden.orders).toHaveLength(0);
      expect((await readCertificatePortalStatus(now)).balance).toBeNull();
      expect(await db.certificateStock.findMany()).toEqual([]);
      expect(await db.certificateSetting.findUnique({ where: { id: "certificates" } })).toBeNull();
      expect(await db.auditLog.count({ where: { action: { startsWith: "CERTIFICATE_" } } })).toBe(
        0,
      );
      // Writes are refused rather than silently stored.
      await expect(
        db.auditLog.create({
          data: {
            actorId: ids.otherManager,
            action: CERTIFICATE_BALANCE_ACTION,
            entityId: CERTIFICATE_PORTAL_SCOPE,
            details: {},
          },
        }),
      ).rejects.toThrow(/Certificate records belong to a station/);
      await expect(
        db.certificateSetting.create({ data: { id: "certificates", threshold: 1 } as never }),
      ).rejects.toThrow(/Certificate records belong to a station/);
      // Refresh actions stop before any portal sign-in.
      expect((await refreshCertificateBalanceAction(true)).ok).toBe(false);
      expect((await refreshCertificateInsightsAction(true)).ok).toBe(false);
      expect(request.networkCalls).toBe(0);
    });

    await as(
      ids.owner,
      async () => {
        expect((await readCertificateInsights(now)).portal.balance).toBe(12);
      },
      ids.certStation,
    );

    await as(
      ids.owner,
      async () => {
        const notSelected = await readCertificateInsights(now);
        expect(notSelected.portal).toMatchObject({
          connected: false,
          station: null,
          analyzer: null,
          balance: null,
        });
        expect(notSelected.orders).toEqual([]);
      },
      ids.otherStation,
    );
  });

  it("applies the same scope on the Dashboard and in Needs Attention", async () => {
    await as(ids.certManager, async () => {
      const shown = await businessDashboard(ids.certManager, now);
      expect(shown.certificate?.portal.balance).toBe(12);
      expect(shown.attention.some((a) => isCertificateItem(a.id))).toBe(true);
      const ops = await managerOverview(ids.certManager, 1, "active", "", now);
      expect(ops.state.inventory.some((i) => i.key === "certificates")).toBe(true);
    });

    await as(ids.otherManager, async () => {
      const hidden = await businessDashboard(ids.otherManager, now);
      expect(hidden.certificate).toBeNull();
      expect(hidden.attention.some((a) => isCertificateItem(a.id))).toBe(false);
      const ops = await managerOverview(ids.otherManager, 1, "active", "", now);
      expect(ops.state.inventory.some((i) => i.key === "certificates")).toBe(false);
      expect(ops.state.items.some((i) => i.kind === "Certificate stock")).toBe(false);
    });

    await as(
      ids.owner,
      async () => {
        const owner = await businessDashboard(ids.owner, now);
        expect(owner.certificate?.portal.balance).toBe(12);
        expect(owner.attention.some((a) => isCertificateItem(a.id))).toBe(true);
      },
      ids.certStation,
    );
  });

  it("keeps Cedar Lane and a new workspace disconnected from Quick Pass providers and defaults", async () => {
    for (const [ownerId, employeeName, employeeId] of [
      [ids.cedarOwner, "Cedar Lane Associate", ids.cedarEmployeeRecord],
      [ids.newOwner, "New Workspace Associate", ids.newEmployeeRecord],
    ] as const) {
      await as(
        ownerId,
        async () => {
          const portal = await readCertificatePortalStatus(now);
          const renderPortal = await readCertificatePortalStatusForRender();
          expect(portal).toMatchObject({
            connected: false,
            station: null,
            analyzer: null,
            balance: null,
            startingBalance: null,
            checkedAt: null,
            error: "GCAF not connected.",
          });
          expect(renderPortal.connected).toBe(portal.connected);
          const insights = await readCertificateInsights(now);
          expect(insights.orders).toEqual([]);
          expect(insights.portal.balance).toBeNull();
          expect(JSON.stringify(insights)).not.toMatch(/GA102539|HT111411/);
          expect(JSON.stringify(insights)).not.toContain(`T-${run}`);

          const dashboard = await businessDashboard(ownerId, now);
          expect(dashboard.certificate?.portal.connected).toBe(false);
          expect(dashboard.certificate?.portal.station).toBeNull();
          const performance = await readDashboard(ownerId, {
            start: dashboard.today,
            end: dashboard.today,
            trendDays: 7,
          });
          expect(performance.hasSavedReportData).toBe(false);
          const operations = await managerOverview(ownerId, 1, "active", "", now);
          const certificateItem = operations.state.inventory.find(
            (item) => item.key === "certificates",
          );
          expect(certificateItem).toMatchObject({
            connected: false,
            balance: null,
            station: null,
            analyzer: null,
            state: "GCAF_NOT_CONNECTED",
          });
          expect(JSON.stringify(operations)).not.toMatch(
            /GA102539|HT111411|QUICK PASS EMISSIONS INC/,
          );

          const staffing = await lowVolumeSettings(ownerId);
          expect(staffing.policy).toBeNull();
          expect(staffing.employees.map((employee) => employee.name)).toContain(employeeName);
          expect(JSON.stringify(staffing)).not.toMatch(/Clinton|Sabino|Quick Pass/i);
          expect(await runLowVolumeAlerts(now)).toEqual({ checked: 0 });

          const emailSettings = await certificateEmailSettings(ownerId);
          expect(emailSettings).toMatchObject({
            connected: false,
            senderEmail: "",
            policy: null,
            deliveries: [],
          });
          const schedule = await certificateMonitorScheduleSettings(ownerId);
          expect(schedule.portal.connected).toBe(false);
          await expect(doorOverview(ownerId)).rejects.toThrow(/Enable door access/);
          expect(await runDoorAccess(now)).toMatchObject({
            configured: false,
            checked: 0,
            failed: 0,
          });
          const balanceRefresh = await refreshCertificateBalanceAction(true);
          expect(balanceRefresh).toMatchObject({
            ok: false,
            sourceStatus: "blocked",
            data: { connected: false, station: null, analyzer: null },
          });
          const historyRefresh = await refreshCertificateInsightsAction(true);
          expect(historyRefresh).toMatchObject({
            ok: false,
            sourceStatuses: { orders: "blocked", balance: "blocked" },
          });
          await expect(saveCertificateAlertThreshold(ownerId, 10)).rejects.toThrow(
            "GCAF not connected.",
          );
          await expect(
            saveCertificateMonitorSchedule(ownerId, {
              revision: 0,
              enabled: true,
              intervalHours: 4,
            }),
          ).rejects.toThrow("GCAF not connected.");
          await expect(
            saveCertificateEmailPolicy(ownerId, {
              revision: 0,
              active: true,
              recipients: [ownerId],
            }),
          ).rejects.toThrow("GCAF not connected.");

          await saveLowVolumeSettings(ownerId, {
            active: false,
            email: `${ownerId}@example.test`,
            threshold: 24,
            employeeId,
            recommendation: "REVIEW_COVERAGE",
          });
          expect(await lowVolumeSettings(ownerId)).toMatchObject({
            policy: {
              threshold: 24,
              employeeId,
              employeeName,
              recommendation: "REVIEW_COVERAGE",
            },
          });
        },
        ownerId === ids.cedarOwner ? ids.cedarStation : ids.newStation,
      );
    }
    expect(request.networkCalls).toBe(0);
  });
});

describe("business-wide records for new managers", () => {
  const invite = (email: string, grant: boolean) => {
    const form = new FormData();
    form.set("name", "Invited manager");
    form.set("email", email);
    form.set("phone", "");
    form.set("role", "ADMIN");
    form.append("stationIds", ids.otherStation);
    if (grant) form.set("businessWideAccess", "on");
    return createManagerAccount({}, form);
  };

  it("defaults to off and is granted only when the owner checks it", async () => {
    const plain = `plain-${run}@example.test`;
    const granted = `granted-${run}@example.test`;
    await as(ids.owner, async () => {
      expect(await invite(plain, false)).toMatchObject({ ok: true });
      expect(await invite(granted, true)).toMatchObject({ ok: true });
    });
    const users = await systemDb.user.findMany({
      where: { email: { in: [plain, granted] } },
      select: { email: true, businessWideAccess: true },
    });
    expect(Object.fromEntries(users.map((u) => [u.email, u.businessWideAccess]))).toEqual({
      [plain]: false,
      [granted]: true,
    });
  });

  it("keeps existing managers' access: the stored default is still on", async () => {
    await systemDb.user.create({
      data: {
        id: ids.legacyManager,
        businessId: ids.business,
        role: "ADMIN",
        allStations: true,
        name: "Existing manager",
        email: `${ids.legacyManager}@example.test`,
      },
    });
    signIn(ids.legacyManager);
    const scope = await currentScope();
    expect(scope.businessWideAccess).toBe(true);
    expect(scope.certificateAccess).toBe(true);
  });
});
