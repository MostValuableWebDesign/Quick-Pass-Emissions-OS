export const BUSINESS_FEATURE_KEYS = [
  "employeeManagement",
  "staffScheduling",
  "payrollTracking",
  "commissions",
  "staffingAlerts",
  "inspectorCertification",
  "dealershipBilling",
  "tagRenewal",
  "cameraViewing",
  "doorAccess",
  "marketing",
  "inbox",
  "dailyOwnerEmail",
] as const;

export type BusinessFeatureKey = (typeof BUSINESS_FEATURE_KEYS)[number];
export type BusinessFeatures = Record<BusinessFeatureKey, boolean>;
