import { effective } from "../configuration/contract";
import { currentOperation } from "@/lib/tenancy/operation";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { currentScope } from "@/lib/tenancy/scope";
import { businessDate } from "@/lib/time";
import { QUICK_PASS_BUSINESS_ID } from "@/modules/setup/branding";
import { audit, requireRule } from "@/modules/phase2";
import { automation } from "@/modules/automation/transaction";

import { BUSINESS_FEATURE_KEYS,type BusinessFeatureKey,type BusinessFeatures } from "../configuration/features";
export { BUSINESS_FEATURE_KEYS,type BusinessFeatureKey,type BusinessFeatures } from "../configuration/features";

const coreFeatureSchema = z.object({
  employeeManagement: z.boolean(),
  staffScheduling: z.boolean(),
  payrollTracking: z.boolean(),
  commissions: z.boolean(),
  staffingAlerts: z.boolean(),
  inspectorCertification: z.boolean(),
});

const optionalFeatureSchema = z.object({
  dealershipBilling: z.boolean(),
  tagRenewal: z.boolean(),
  cameraViewing: z.boolean(),
  doorAccess: z.boolean(),
  marketing: z.boolean(),
  inbox: z.boolean(),
  dailyOwnerEmail: z.boolean(),
});

const featureSchema = coreFeatureSchema.merge(optionalFeatureSchema);

const inputSchema = coreFeatureSchema
  .extend({
    dealershipBilling: z.boolean().optional(),
    tagRenewal: z.boolean().optional(),
    cameraViewing: z.boolean().optional(),
    doorAccess: z.boolean().optional(),
    marketing: z.boolean().optional(),
    inbox: z.boolean().optional(),
    dailyOwnerEmail: z.boolean().optional(),
  })
  .extend({
    revision: z.coerce.number().int().min(0).max(2_147_483_647),
    paydayWeekday: z.preprocess(
      (value) => (value === "" || value === undefined ? null : Number(value)),
      z.number().int().min(1).max(7).nullable(),
    ),
  });

type FeatureClient = Pick<
  Prisma.TransactionClient | PrismaClient,
  | "business"
  | "businessSetting"
  | "businessSetup"
  | "employee"
  | "employeeSchedule"
  | "payArrangement"
  | "commissionPolicy"
  | "payrollPeriod"
  | "stationAuthorization"
  | "user"
  | "auditLog"
>;

type FeatureStatus = { enabled: boolean; ready: boolean; reasons: string[] };

function featureValues(value: unknown) {
  const parsed = featureSchema.partial().safeParse(value);
  return parsed.success ? parsed.data : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type BusinessFeaturePolicy = {
  businessName: string;
  revision: number;
  features: BusinessFeatures;
  paydayWeekday: number | null;
  status: Record<BusinessFeatureKey, FeatureStatus>;
  eligiblePayees: number;
  activeStaff: number;
};

/**
 * Resolve explicitly saved business choices first. Existing Quick Pass settings retain their
 * established behavior; other workspaces infer only from saved setup choices and actual
 * non-owner configuration, never from the owner's account or directory row.
 */
export async function businessFeaturePolicy(
  client: FeatureClient,
  now = new Date(),
): Promise<BusinessFeaturePolicy> {
  const scope = await currentScope();
  const today = businessDate(now);
  const businessWide = scope.businessWideAccess;
  const [
    business,
    setting,
    setup,
    employees,
    shiftCount,
    eligiblePayees,
    commissionPolicies,
    payrollHistory,
    owners,
  ] = await Promise.all([
    client.business.findFirst({ select: { id: true, name: true } }),
    client.businessSetting.findUnique({ where: { id: "business" } }),
    client.businessSetup.findFirst({ select: { areas: true, answers: true } }),
    client.employee.findMany({
      where: { user: { active: true } },
      select: {
        id: true,
        payrollExcluded: true,
        certificationExpires: true,
        user: { select: { id: true, name: true, role: true, active: true } },
      },
    }),
    client.employeeSchedule.count(),
    businessWide
      ? client.payArrangement.count({
          where: {
            effectiveDate: { lte: today },
            employee: { payrollExcluded: false, user: { active: true, role: "EMPLOYEE" } },
          },
        })
      : Promise.resolve(0),
    businessWide
      ? client.commissionPolicy.count({
          where: {
            effectiveDate: { lte: today },
            eligible: true,
            employee: { payrollExcluded: false, user: { active: true, role: "EMPLOYEE" } },
          },
        })
      : Promise.resolve(0),
    businessWide ? client.payrollPeriod.count() : Promise.resolve(0),
    client.user.findMany({
      where: { active: true, role: "OWNER" },
      select: { id: true },
    }),
  ]);

  const staff = employees.filter((employee) => employee.user.role === "EMPLOYEE");
  const ownerProfiles = employees.filter((employee) => employee.user.role === "OWNER");
  const setupAnswers = isRecord(setup?.answers) ? setup.answers : {};
  const staffAnswers = isRecord(setupAnswers.staff) ? setupAnswers.staff : {};
  const selectedOptionalFeatures = new Set(
    Array.isArray(setupAnswers.optionalFeatures)
      ? setupAnswers.optionalFeatures.filter((value): value is string => typeof value === "string")
      : [],
  );
  const setupAskedForStaff = setup?.areas.includes("staff") === true;
  const setupHasStaffChoices =
    (Number(staffAnswers.managers) || 0) > 0 || (Number(staffAnswers.inspectors) || 0) > 0;
  const existingStaff = staff.some((employee) => employee.user.active);
  const saved = featureValues(setting?.features);
  const isQuickPass = business?.id === QUICK_PASS_BUSINESS_ID;

  const ownerIds = owners.map((owner) => owner.id);
  const [staffingSettings, staffingPolicy] = await Promise.all([
    ownerIds.length
      ? client.auditLog.findMany({
          where: { actorId: { in: ownerIds }, action: "LOW_VOLUME_ALERT_SETTINGS" },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { actorId: true, details: true },
        })
      : Promise.resolve([]),
    client.auditLog.findFirst({
      where: { action: "LOW_VOLUME_STAFFING_POLICY", entityId: "staffing-policy" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { details: true },
    }),
  ]);
  const latestOwnerSettings = new Map<string, unknown>();
  for (const row of staffingSettings)
    if (row.actorId && !latestOwnerSettings.has(row.actorId))
      latestOwnerSettings.set(row.actorId, row.details);
  const policyRecord = isRecord(staffingPolicy?.details) ? staffingPolicy.details : {};
  const selectedEmployee = staff.find(
    (employee) => employee.id === policyRecord.employeeId && employee.user.active,
  );
  const legacyClinton =
    isQuickPass &&
    !staffingPolicy &&
    staff.some((employee) => employee.user.name.trim().toLowerCase() === "clinton");
  const savedStaffingRule = !!selectedEmployee || legacyClinton;
  const activeStaffingSetting = [...latestOwnerSettings.values()].some(
    (value) => isRecord(value) && value.active === true,
  );
  const hasStaffingConfiguration = savedStaffingRule && activeStaffingSetting;

  const defaults: BusinessFeatures = {
    employeeManagement:
      isQuickPass || existingStaff || (setupAskedForStaff && setupHasStaffChoices),
    staffScheduling: isQuickPass || (existingStaff && shiftCount > 0),
    payrollTracking: isQuickPass || eligiblePayees > 0 || payrollHistory > 0,
    commissions: isQuickPass || commissionPolicies > 0,
    staffingAlerts: hasStaffingConfiguration,
    inspectorCertification:
      isQuickPass ||
      setup?.areas.includes("renewals") === true ||
      employees.some((employee) => employee.certificationExpires !== null),
    dealershipBilling: true,
    // Unlike the legacy product tools, tag renewal was not a Quick Pass default.
    // It appears only when the owner explicitly selected the service.
    tagRenewal: selectedOptionalFeatures.has("tagRenewal"),
    cameraViewing: isQuickPass || selectedOptionalFeatures.has("cameraViewing"),
    doorAccess: isQuickPass || selectedOptionalFeatures.has("doorAccess"),
    marketing: isQuickPass || selectedOptionalFeatures.has("marketing"),
    inbox: isQuickPass || selectedOptionalFeatures.has("inbox"),
    dailyOwnerEmail: isQuickPass || selectedOptionalFeatures.has("dailyOwnerEmail"),
  };
  const features = Object.fromEntries(
    BUSINESS_FEATURE_KEYS.map((key) => [key, saved[key] ?? defaults[key]]),
  ) as BusinessFeatures;
  // Preserve legacy behavior outside the isolated workspace. Within it, all
  // consumers share the authorized operation's decision, including explicit false.
  const configuration = currentOperation()?.configuration;
  if (configuration?.features) {
    const legacyCommission = features.commissions;
    Object.assign(features, configuration.features);
    // The current workspace grants access. The pay period determines the agreement.
    if (currentOperation()?.domain === "payroll") {
      features.commissions =
        effective(configuration.rows, "features", null, today)?.value.commissions ??
        legacyCommission;
    }
  } else features.dealershipBilling = true;

  const paydayWeekday = validWeekday(setting?.paydayWeekday) ?? (isQuickPass ? 1 : null);
  const operatingReady =
    !!setting?.configured &&
    setting.operatingDays.length > 0 &&
    hasUsableHours(setting.operatingHours);
  const payrollReasons = [
    ...(eligiblePayees === 0
      ? ["Add an active non-owner payee with an effective pay arrangement."]
      : []),
    ...(paydayWeekday === null ? ["Save this business’s payday schedule."] : []),
  ];
  const scheduleReasons = [
    ...(!existingStaff ? ["Add an active employee before scheduling shifts."] : []),
    ...(!operatingReady ? ["Save business operating days and hours."] : []),
  ];
  const staffingReasons = [
    ...(!existingStaff ? ["Add an active employee for coverage review."] : []),
    ...(!hasStaffingConfiguration ? ["Save an active staffing rule and owner alert."] : []),
    ...(!operatingReady ? ["Save business operating days and hours."] : []),
  ];
  return {
    businessName: business?.name?.trim() || "Emissions OS",
    revision: setting?.featureRevision ?? 0,
    features,
    paydayWeekday,
    eligiblePayees,
    activeStaff: staff.filter((employee) => employee.user.active).length,
    status: {
      employeeManagement: {
        enabled: features.employeeManagement,
        ready: true,
        reasons: [],
      },
      staffScheduling: {
        enabled: features.staffScheduling,
        ready: features.staffScheduling && scheduleReasons.length === 0,
        reasons: features.staffScheduling ? scheduleReasons : [],
      },
      payrollTracking: {
        enabled: features.payrollTracking,
        ready: features.payrollTracking && payrollReasons.length === 0,
        reasons: features.payrollTracking ? payrollReasons : [],
      },
      commissions: {
        enabled: features.commissions,
        ready: features.commissions && commissionPolicies > 0,
        reasons:
          features.commissions && commissionPolicies === 0
            ? ["Configure an active employee commission policy."]
            : [],
      },
      staffingAlerts: {
        enabled: features.staffingAlerts,
        ready: features.staffingAlerts && staffingReasons.length === 0,
        reasons: features.staffingAlerts ? staffingReasons : [],
      },
      inspectorCertification: {
        enabled: features.inspectorCertification,
        ready: features.inspectorCertification && ownerProfiles.length > 0,
        reasons:
          features.inspectorCertification && ownerProfiles.length === 0
            ? ["Add an owner inspector profile before recording certification."]
            : [],
      },
      dealershipBilling: {
        enabled: features.dealershipBilling,
        ready: true,
        reasons: [],
      },
      tagRenewal: { enabled: features.tagRenewal, ready: true, reasons: [] },
      cameraViewing: { enabled: features.cameraViewing, ready: true, reasons: [] },
      doorAccess: { enabled: features.doorAccess, ready: true, reasons: [] },
      marketing: { enabled: features.marketing, ready: true, reasons: [] },
      inbox: { enabled: features.inbox, ready: true, reasons: [] },
      dailyOwnerEmail: { enabled: features.dailyOwnerEmail, ready: true, reasons: [] },
    },
  };
}

function validWeekday(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 7
    ? value
    : null;
}

function hasUsableHours(value: unknown) {
  if (!isRecord(value)) return false;
  return Object.values(value).some(
    (hours) =>
      isRecord(hours) &&
      typeof hours.open === "string" &&
      hours.open.length > 0 &&
      typeof hours.close === "string" &&
      hours.close.length > 0,
  );
}

export async function saveBusinessFeatures(actorId: string, raw: unknown) {
  const value = inputSchema.parse(raw);
  return automation(actorId, ["OWNER"], async (tx) => {
    const current = await tx.businessSetting.findUnique({ where: { id: "business" } });
    requireRule(
      (current?.featureRevision ?? 0) === value.revision,
      "Business features changed. Refresh before saving.",
    );
    const features = {
      employeeManagement: value.employeeManagement,
      staffScheduling: value.staffScheduling,
      payrollTracking: value.payrollTracking,
      commissions: value.commissions,
      staffingAlerts: value.staffingAlerts,
      inspectorCertification: value.inspectorCertification,
      dealershipBilling: true,
      tagRenewal: value.tagRenewal ?? false,
      cameraViewing: value.cameraViewing ?? false,
      doorAccess: value.doorAccess ?? false,
      marketing: value.marketing ?? false,
      inbox: value.inbox ?? false,
      dailyOwnerEmail: value.dailyOwnerEmail ?? false,
    } satisfies BusinessFeatures;
    const setting = await tx.businessSetting.upsert({
      where: { id: "business" },
      create: {
        features: features as Prisma.InputJsonValue,
        featureRevision: 1,
        paydayWeekday: value.paydayWeekday,
      },
      update: {
        features: features as Prisma.InputJsonValue,
        featureRevision: { increment: 1 },
        paydayWeekday: value.paydayWeekday,
      },
    });
    await audit(tx, actorId, "BUSINESS_FEATURES_SAVED", setting.id, {
      before: {
        features: current ? featureValues(current.features) : {},
        paydayWeekday: current?.paydayWeekday ?? null,
      },
      after: { features, paydayWeekday: value.paydayWeekday },
    });
    return setting;
  });
}

export async function requireEnabledBusinessFeature(
  client: FeatureClient,
  key: BusinessFeatureKey,
  now = new Date(),
) {
  const policy = await businessFeaturePolicy(client, now);
  requireRule(policy.features[key], `Enable ${featureLabel(key)} in Business Features first.`);
  return policy;
}

export function featureLabel(key: BusinessFeatureKey) {
  return {
    employeeManagement: "employee management",
    staffScheduling: "staff scheduling",
    payrollTracking: "payroll tracking",
    commissions: "commissions",
    staffingAlerts: "staffing alerts",
    inspectorCertification: "inspector certification",
    dealershipBilling: "dealership billing",
    tagRenewal: "tag renewal",
    cameraViewing: "camera viewing",
    doorAccess: "door access",
    marketing: "marketing",
    inbox: "the inbox",
    dailyOwnerEmail: "daily owner email",
  }[key];
}
