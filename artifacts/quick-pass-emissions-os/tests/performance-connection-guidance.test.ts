import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PerformanceDashboard } from "../src/components/performance-dashboard";
import { PerformanceConnectionGuidance } from "../src/components/performance-connection-guidance";
import { DEFAULT_DASHBOARD_LAYOUT } from "../src/components/performance-dashboard-layout";
import { buildDashboard } from "../src/modules/station/dashboard-calculations";
import type { BusinessFeatures } from "../src/modules/business-features/policy";
import type { DashboardQuery, PayPlan, PortalDay } from "../src/modules/station/dashboard-types";

vi.mock("next/link", () => ({
  default: (props: ComponentProps<"a">) => createElement("a", props),
}));

const today = "2026-04-01";
const query: DashboardQuery = { start: today, end: today, trendDays: 7 };
const plan: PayPlan = { revision: 0, profiles: [], adjustments: [] };
const features: BusinessFeatures = {
  employeeManagement: false,
  staffScheduling: false,
  payrollTracking: false,
  commissions: false,
  staffingAlerts: false,
  inspectorCertification: false,
  dealershipBilling: false,
  tagRenewal: false,
  cameraViewing: false,
  doorAccess: false,
  marketing: false,
  inbox: false,
  dailyOwnerEmail: false,
};

function savedEmptyReport(): PortalDay {
  return {
    date: today,
    total: 0,
    passed: 0,
    failed: 0,
    aborted: 0,
    other: 0,
    inspectors: [],
    testTimes: [],
    verifiedEmpty: true,
    retrievedAt: "2026-04-02T12:00:00Z",
  };
}

function renderPerformance(sourceConnected: boolean, snapshots: PortalDay[] = []) {
  const initial = buildDashboard(query, today, snapshots, plan);
  return renderToStaticMarkup(
    createElement(PerformanceDashboard, {
      initial,
      initialLayout: DEFAULT_DASHBOARD_LAYOUT,
      layoutAccountId: "owner",
      features,
      sourceConnected,
      canConfigure: true,
    }),
  );
}

describe("Performance GCAF connection guidance", () => {
  it("shows owner setup guidance instead of empty charts or refresh status", () => {
    const html = renderPerformance(false);
    expect(html.match(/Connect GCAF to see station performance/g)).toHaveLength(1);
    expect(html).toContain('href="/settings/gcaf">Connect GCAF</a>');
    expect(html).toMatch(/<div class="pd-actions" hidden="">/);
    expect(html).not.toContain("Source check deferred");
    expect(html).toMatch(/<section[^>]*id="performance-headline"[^>]*hidden=""/);
    expect(html).toMatch(/<div[^>]*id="performance-panels"[^>]*hidden=""/);
    expect(html).not.toContain("data-pull-refresh-panels");
  });

  it("preserves an explicitly saved empty report while suppressing disconnected refresh controls", () => {
    const html = renderPerformance(false, [savedEmptyReport()]);
    expect(html).not.toContain("Connect GCAF to see station performance");
    expect(html).toContain('id="performance-headline"');
    expect(html).toMatch(/<div class="pd-actions" hidden="">/);
  });

  it("retains refresh controls for a verified connection", () => {
    const html = renderPerformance(true);
    expect(html).not.toContain("Connect GCAF to see station performance");
    expect(html).toContain("Refresh panels");
  });

  it("only links to business settings for users allowed to configure the connection", () => {
    const html = renderToStaticMarkup(
      createElement(PerformanceConnectionGuidance, { canConfigure: false }),
    );
    expect(html).toContain("Connect GCAF to see station performance");
    expect(html).not.toContain('href="/settings"');
  });
});
