import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  businessFeaturePolicy,
  requireEnabledBusinessFeature,
} from "@/modules/business-features/policy";
import { navForRole } from "@/lib/navigation";
import { managerTaskAreas } from "@/modules/manager/rules";

const currentScope = vi.hoisted(() => vi.fn());
vi.mock("@/lib/tenancy/scope", () => ({ currentScope }));

function featureClient({
  businessId = "cedar-lane",
  features = {},
  paydayWeekday = null,
  eligiblePayees = 0,
  employees = [],
  setup = null,
}: {
  businessId?: string;
  features?: Record<string, boolean>;
  paydayWeekday?: number | null;
  eligiblePayees?: number;
  employees?: {
    id: string;
    payrollExcluded: boolean;
    certificationExpires: string | null;
    user: { id: string; name: string; role: string; active: boolean };
  }[];
  setup?: { areas: string[]; answers: unknown } | null;
} = {}) {
  const setting = {
    configured: true,
    operatingDays: [1, 2, 3, 4, 5],
    operatingHours: { "1": { open: "08:00", close: "17:00" } },
    features,
    featureRevision: 0,
    paydayWeekday,
  };
  const count = (value: number) => vi.fn().mockResolvedValue(value);
  return {
    business: { findFirst: vi.fn().mockResolvedValue({ id: businessId, name: "Cedar Lane" }) },
    businessSetting: { findUnique: vi.fn().mockResolvedValue(setting) },
    businessSetup: { findFirst: vi.fn().mockResolvedValue(setup) },
    employee: { findMany: vi.fn().mockResolvedValue(employees) },
    employeeSchedule: { count: count(0) },
    payArrangement: { count: count(eligiblePayees) },
    commissionPolicy: { count: count(0) },
    payrollPeriod: { count: count(0) },
    stationAuthorization: { count: count(0) },
    user: { findMany: vi.fn().mockResolvedValue([{ id: "owner" }]) },
    auditLog: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
    },
  };
}

function visibleHrefs(features: Awaited<ReturnType<typeof businessFeaturePolicy>>["features"]) {
  return navForRole("OWNER", { businessWide: true, features }).flatMap((section) =>
    section.items.flatMap((item) => [
      item.href,
      ...(item.children ?? []).map((child) => child.href),
    ]),
  );
}

describe("business feature readiness", () => {
  beforeEach(() => {
    currentScope.mockResolvedValue({
      businessId: "cedar-lane",
      businessWideAccess: true,
      certificateAccess: true,
    });
  });

  it("keeps optional tools off while dealership billing stays available app-wide", async () => {
    const policy = await businessFeaturePolicy(
      featureClient({
        employees: [
          {
            id: "owner-profile",
            payrollExcluded: false,
            certificationExpires: null,
            user: { id: "owner", name: "Owner", role: "OWNER", active: true },
          },
        ],
      }) as never,
      new Date("2026-12-07T17:00:00Z"),
    );
    expect(policy.features).toEqual({
      employeeManagement: false,
      staffScheduling: false,
      payrollTracking: false,
      commissions: false,
      staffingAlerts: false,
      inspectorCertification: false,
      dealershipBilling: true,
      tagRenewal: false,
      cameraViewing: false,
      doorAccess: false,
      marketing: false,
      inbox: false,
      dailyOwnerEmail: false,
    });
    expect(visibleHrefs(policy.features)).toContain("/invoices");
    expect(policy.status.dealershipBilling).toMatchObject({ enabled: true, ready: true });
  });

  it("keeps saved Inspector certification Off after a station date exists and settings reloads", async () => {
    const client = featureClient({ features: { inspectorCertification: false } });
    client.stationAuthorization.count.mockResolvedValue(1);
    const now = new Date("2026-12-07T17:00:00Z");
    const policyBeforeReload = await businessFeaturePolicy(client as never, now);
    const policyAfterReload = await businessFeaturePolicy(client as never, now);
    expect(policyBeforeReload.features.inspectorCertification).toBe(false);
    expect(policyAfterReload.features.inspectorCertification).toBe(false);
    expect(client.stationAuthorization.count).not.toHaveBeenCalled();
  });

  it("does not treat an owner directory profile as an eligible payroll payee", async () => {
    const ownerProfile = {
      id: "owner-employee",
      payrollExcluded: false,
      certificationExpires: null,
      user: { id: "owner", name: "Owner", role: "OWNER", active: true },
    };
    const client = featureClient({
      features: { payrollTracking: true },
      paydayWeekday: 1,
      employees: [ownerProfile],
    });
    const policy = await businessFeaturePolicy(client as never, new Date("2026-12-07T17:00:00Z"));
    expect(policy.status.payrollTracking).toMatchObject({
      enabled: true,
      ready: false,
    });
    expect(policy.status.payrollTracking.reasons).toContain(
      "Add an active non-owner payee with an effective pay arrangement.",
    );
    expect(client.payArrangement.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          employee: expect.objectContaining({
            user: expect.objectContaining({ role: "EMPLOYEE" }),
          }),
        }),
      }),
    );
  });

  it("keeps payroll off for a business that pays staff outside the app", async () => {
    const staff = {
      id: "staff-1",
      payrollExcluded: false,
      certificationExpires: null,
      user: { id: "staff-user", name: "Inspector", role: "EMPLOYEE", active: true },
    };
    const policy = await businessFeaturePolicy(
      featureClient({
        features: { employeeManagement: true, staffScheduling: true, payrollTracking: false },
        employees: [staff],
      }) as never,
      new Date("2026-12-07T17:00:00Z"),
    );
    expect(policy.features).toMatchObject({
      employeeManagement: true,
      staffScheduling: true,
      payrollTracking: false,
    });
    expect(policy.status.payrollTracking.ready).toBe(false);
    expect(visibleHrefs(policy.features)).not.toContain("/payroll");
    expect(visibleHrefs(policy.features)).toContain("/employees");
    expect(managerTaskAreas(policy.features)).not.toContain("PAYROLL");
  });

  it("keeps optional tools focused while showing app-wide invoice tools", async () => {
    const policy = await businessFeaturePolicy(
      featureClient({
        setup: { areas: ["emissions"], answers: { optionalFeatures: [] } },
      }) as never,
      new Date("2026-12-07T17:00:00Z"),
    );
    const hrefs = visibleHrefs(policy.features);
    expect(hrefs).toEqual(
      expect.arrayContaining([
        "/dashboard",
        "/performance",
        "/certificates",
        "/certification-renewals",
        "/operations",
        "/vendors",
        "/dealerships",
        "/invoices",
      ]),
    );
    for (const href of [
      "/security",
      "/security/doors",
      "/analytics",
      "/inbox",
      "/automation/daily-email",
    ])
      expect(hrefs).not.toContain(href);
    expect(managerTaskAreas(policy.features)).toContain("BILLING");
    for (const area of ["PAYROLL", "MARKETING", "WEBSITE", "TAG_RENEWAL"])
      expect(managerTaskAreas(policy.features)).not.toContain(area);
  });

  it.each(["cedar-lane", "another-business"])(
    "ignores saved workspace-off choices for app-wide dealership billing in %s",
    async (businessId) => {
      const client = featureClient({
        businessId,
        features: { dealershipBilling: false },
        setup: { areas: ["emissions"], answers: {} },
      });
      const policy = await requireEnabledBusinessFeature(client as never, "dealershipBilling");
      const hrefs = visibleHrefs(policy.features);
      expect(hrefs).toEqual(expect.arrayContaining(["/dealerships", "/invoices"]));
      expect(hrefs).not.toContain("/analytics");
      expect(managerTaskAreas(policy.features)).toContain("BILLING");
      expect(managerTaskAreas(policy.features)).not.toContain("MARKETING");
      expect(policy.features.dealershipBilling).toBe(true);
      expect(policy.status.dealershipBilling).toMatchObject({ enabled: true });
    },
  );

  it("adds tag renewal only after the owner selects that service", async () => {
    const policy = await businessFeaturePolicy(
      featureClient({
        setup: { areas: ["emissions"], answers: { optionalFeatures: ["tagRenewal"] } },
      }) as never,
      new Date("2026-12-07T17:00:00Z"),
    );
    expect(policy.features.tagRenewal).toBe(true);
    expect(managerTaskAreas(policy.features)).toContain("TAG_RENEWAL");
  });

  it("preserves Quick Pass Monday payroll reminders when payees and schedule are ready", async () => {
    currentScope.mockResolvedValue({
      businessId: "quick-pass",
      businessWideAccess: true,
      certificateAccess: true,
    });
    const policy = await businessFeaturePolicy(
      featureClient({
        businessId: "quick-pass",
        eligiblePayees: 2,
        paydayWeekday: 1,
      }) as never,
      new Date("2026-12-07T17:00:00Z"),
    );
    expect(policy.features.payrollTracking).toBe(true);
    expect(policy.features.tagRenewal).toBe(false);
    expect(policy.features).toMatchObject({
      employeeManagement: true,
      staffScheduling: true,
      commissions: true,
      inspectorCertification: true,
    });
    expect(policy.paydayWeekday).toBe(1);
    expect(policy.status.payrollTracking.ready).toBe(true);
    expect(visibleHrefs(policy.features)).toEqual(
      expect.arrayContaining([
        "/dealerships",
        "/invoices",
        "/security/doors",
        "/analytics",
        "/inbox",
        "/automation/daily-email",
      ]),
    );
  });

  it("hides disabled staff and payroll routes but keeps Certification & Renewals navigable", () => {
    const sections = navForRole("OWNER", {
      features: {
        employeeManagement: false,
        payrollTracking: false,
      },
    });
    const hrefs = sections.flatMap((section) =>
      section.items.flatMap((item) => [
        item.href,
        ...(item.children ?? []).map((child) => child.href),
      ]),
    );
    expect(hrefs).not.toContain("/employees");
    expect(hrefs).not.toContain("/payroll");
    expect(hrefs).toContain("/certification-renewals");
  });
});
