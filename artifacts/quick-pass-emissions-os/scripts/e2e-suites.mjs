export function browserSuite(env) {
  if (env.E2E_OPERATIONS_NAV_ONLY === "1") return { "regression.spec.ts": 3 };
  if (env.E2E_GCAF_CONNECTIONS_ONLY === "1") return { "gcaf-connections.spec.ts": 2, "tenant-isolation.spec.ts": 2 };
  if (env.E2E_TENANT_ONLY === "1") return { "tenant-isolation.spec.ts": 2 };
  if (env.E2E_AUTOMATION_ACTIVITY_ONLY === "1") return { "automation-activity.spec.ts": 1 };
  if (env.E2E_RECURRING_RETIREMENT_ONLY === "1") return { "recurring-work-retirement.spec.ts": 1 };
  if (env.E2E_COLLECTIONS_ONLY === "1") return { "collections.spec.ts": 1 };
  if (env.E2E_JOB_SCHEDULES_ONLY === "1") return { "job-schedules.spec.ts": 1 };
  if (env.E2E_MANUAL_INVOICE_PAYMENTS_ONLY === "1") return { "manual-invoice-payments.spec.ts": 1 };
  if (env.E2E_GEORGIA_BRIEF_ONLY === "1") return { "georgia-weekly-brief.spec.ts": 2 };
  if (env.E2E_RENEWALS_ONLY === "1") return { "certification-renewals.spec.ts": 3 };
  if (env.E2E_CERTIFICATE_EMAIL_ONLY === "1")
    return { "certificate-emails.spec.ts": env.E2E_CERTIFICATE_SETTINGS_ONLY === "1" ? 1 : 2 };
  if (env.E2E_DASHBOARD_ALERTS_ONLY === "1")
    return { "dashboard-alerts.spec.ts": env.E2E_DASHBOARD_ALERTS_REMAINDER === "1" ? 1 : 2 };
  if (env.E2E_BILLING_ONLY === "1") return { "billing-workspace.spec.ts": 2 };
  if (env.E2E_EMISSIONS_ONLY === "1") return { "emissions-only.spec.ts": 2 };
  if (env.E2E_MANAGER_REGRESSION === "1")
    return {
      "manager-workspace.spec.ts": 2,
      "operations.spec.ts": 3,
      "marketing.spec.ts": 1,
      "phase2.spec.ts": 1,
      "phase3.spec.ts": 1,
      "phase4.spec.ts": 1,
      "phase5.spec.ts": 2,
    };
  if (env.E2E_MANAGER_ONLY === "1") return { "manager-workspace.spec.ts": 2 };
  if (env.E2E_HISTORY_ONLY === "1") return { "inspection-history.spec.ts": 2 };
  if (env.E2E_PAYDAY_ONLY === "1") return { "payday-alert.spec.ts": 1 };
  if (env.E2E_PAYROLL_OVERVIEW_ONLY === "1") return { "payroll-overview.spec.ts": 1 };
  if (env.E2E_WEEKLY_PAYROLL_REPORT_ONLY === "1") return { "payroll-pdf-download.spec.ts": 1 };
  if (env.E2E_PAY_ADJUSTMENTS_ONLY === "1") return { "payroll-adjustments.spec.ts": 1 };
  if (env.E2E_VIN_COMMISSION_ADJUSTMENTS_ONLY === "1")
    return { "payroll-vin-adjustments.spec.ts": 1 };
  if (env.E2E_TREND_ONLY === "1") return { "performance-trend.spec.ts": 1 };
  if (env.E2E_NAV_CLEANUP_ONLY === "1") return { "navigation-cleanup.spec.ts": 3 };
  if (env.E2E_BUSINESS_HOURS_ONLY === "1") return { "business-hours.spec.ts": 1 };
  if (env.E2E_GOOGLE_CONNECTED_ONLY === "1") return { "analytics-connected.spec.ts": 1 };
  if (env.E2E_ANALYTICS_ONLY === "1") return { "analytics.spec.ts": 2 };

  if (env.E2E_MARKETING_ONLY === "1") return { "marketing.spec.ts": 1 };
  if (env.E2E_DOOR_CONNECTED_ONLY === "1") return { "door-access-connected.spec.ts": 2 };
  if (env.E2E_DOOR_ACCESS_ONLY === "1") return { "door-access.spec.ts": 3 };
  if (env.E2E_OWNER_EMAIL_ONLY === "1") return { "owner-email.spec.ts": 2 };
  if (env.E2E_ADDRESSES_ONLY === "1") return { "addresses.spec.ts": 3 };
  if (env.E2E_SECURITY_ONLY === "1") return { "security.spec.ts": 3 };
  if (env.E2E_EMPLOYEES_ONLY === "1") return { "employee-entry.spec.ts": 1 };
  if (env.E2E_DEALERSHIPS_ONLY === "1") return { "dealership-entry.spec.ts": 1 };
  if (env.E2E_VENDOR_ONLY === "1") return { "vendor-entry.spec.ts": 1 };
  if (env.E2E_THEME_ONLY === "1") return { "theme.spec.ts": 1 };
  if (env.E2E_LOGIN_ONLY === "1") return { "login.spec.ts": 1 };
  if (env.E2E_NAVIGATION_ONLY === "1") return { "navigation.spec.ts": 2 };
  if (env.E2E_PERFORMANCE_PANELS === "1")
    return {
      "performance-panels.spec.ts": 2,
      ...(env.E2E_CERTIFICATE_UX === "1" ? { "certificate-portal-ux.spec.ts": 5 } : {}),
    };
  if (env.E2E_CERTIFICATE_UX === "1") return { "certificate-portal-ux.spec.ts": 5 };
  if (env.E2E_DAY_ONLY === "1") return { "navigation.spec.ts": 1 };
  if (env.E2E_PERFORMANCE_ONLY === "1") return { "performance.spec.ts": 2 };
  if (env.E2E_SUPPORT_ONLY === "1") return { "support.spec.ts": 1 };
  if (env.E2E_CERTIFICATES_ONLY === "1") return { "certificate-order.spec.ts": 4 };
  if (env.E2E_IMPORT_ONLY === "1" || env.E2E_STATION_ONLY === "1")
    return { "settings-pages-retired.spec.ts": 1 };
  return {
    "manager-workspace.spec.ts": 2,
    "collections.spec.ts": 1,
    "inspection-history.spec.ts": 2,
    "emissions-only.spec.ts": 2,
    "analytics.spec.ts": 2,

    "marketing.spec.ts": 1,
    "business-hours.spec.ts": 1,
    "navigation-cleanup.spec.ts": 3,
    "door-access.spec.ts": 3,
    "owner-email.spec.ts": 2,
    "automation-activity.spec.ts": 1,
    "addresses.spec.ts": 3,
    "login.spec.ts": 1,
    "theme.spec.ts": 1,
    "security.spec.ts": 3,
    "performance-panels.spec.ts": 2,
    "regression.spec.ts": 3,
    "navigation.spec.ts": 7,
    "operations.spec.ts": 3,
    "recurring-work-retirement.spec.ts": 1,
    "phase2.spec.ts": 1,
    "payroll-adjustments.spec.ts": 1,
    "payday-alert.spec.ts": 1,
    "phase3.spec.ts": 1,
    "phase4.spec.ts": 1,
    "phase5.spec.ts": 2,
    ...(env.E2E_STATION_HISTORY === "1"
      ? { "settings-pages-retired.spec.ts": 1, "performance.spec.ts": 2 }
      : {}),
  };
}
export function assertSuiteReport(report, suite) {
  const actual = {};
  function visit(node, file) {
    file = (node.file ?? file)?.split(/[\\/]/).at(-1);
    for (const spec of node.specs ?? [])
      actual[file] = (actual[file] ?? 0) + (spec.tests?.length ?? 0);
    for (const child of node.suites ?? []) visit(child, file);
  }
  visit(report);
  if (
    Object.keys(actual).length !== Object.keys(suite).length ||
    Object.entries(suite).some(([file, count]) => actual[file] !== count)
  ) {
    throw new Error("Browser report omitted or changed a required workflow suite.");
  }
}
