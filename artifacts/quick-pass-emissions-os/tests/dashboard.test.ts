import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Dashboard from "../src/app/(app)/dashboard/page";
import type { businessDashboard } from "../src/modules/dashboard/service";
const mocks = vi.hoisted(() => ({
  dashboard: vi.fn(),
  performance: vi.fn(),
  certificates: vi.fn(),
  payday: vi.fn(),
  payrollReport: vi.fn(),
  carwash: vi.fn(),
  gcafConnectionStatus: vi.fn(),
}));
vi.mock("@/modules/maintenance/carwash-problems", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/modules/maintenance/carwash-problems")>()),
  readCarwashProblems: mocks.carwash,
}));
vi.mock("@/modules/dashboard/service", () => ({
  businessDashboard: mocks.dashboard,
  sortAttention: (items: Array<{ severity: string; date: string; id: string }>) => {
    const priority: Record<string, number> = { critical: 0, urgent: 1, soon: 2 };
    return items.sort(
      (a, b) =>
        priority[a.severity] - priority[b.severity] ||
        a.date.localeCompare(b.date) ||
        a.id.localeCompare(b.id),
    );
  },
}));
vi.mock("@/modules/station/dashboard-service", () => ({ readDashboard: mocks.performance }));
vi.mock("@/modules/certificates/portal", () => ({
  readCertificatePortalStatusForRender: mocks.certificates,
}));
vi.mock("@/modules/gcaf/connection-service", () => ({
  designatedStationGcafConnected: mocks.gcafConnectionStatus,
}));
vi.mock("@/modules/payroll/payday-rules", () => ({ paydayCalendar: mocks.payday }));
vi.mock("@/modules/payroll/weekly-report", () => ({
  weeklyPayrollReportForBanner: mocks.payrollReport,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined }),
}));
vi.mock("@/lib/access", () => ({
  currentUser: async () => ({ id: "fixture", role: "OWNER" }),
}));
vi.mock("next/link", () => ({
  default: (props: ComponentProps<"a">) => createElement("a", props),
}));
vi.mock("@/components/record-link", () => ({
  RecordLink: (props: ComponentProps<"a">) => createElement("a", props),
}));
vi.mock("@/components/dashboard-refresh", () => ({
  DashboardRefresh: (props: {
    canRefreshPerformance: boolean;
    canRefreshCertificates: boolean;
    gcafConnected: boolean | null;
    showGcafStatus: boolean;
  }) =>
    createElement(
      "div",
      null,
      props.canRefreshPerformance || props.canRefreshCertificates
        ? createElement(
            "button",
            { type: "button", "data-testid": "button-dashboard-refresh" },
            "Refresh panels",
          )
        : null,
      props.showGcafStatus
        ? createElement(
            "span",
            {
              "data-testid": "dashboard-gcaf-connection-status",
              "data-connected": String(props.gcafConnected),
            },
            props.gcafConnected ? "Connected" : "Not Connected",
          )
        : null,
    ),
  DashboardPerformanceRefreshError: () => null,
}));
type Data = Awaited<ReturnType<typeof businessDashboard>>;
function fixture(): Data {
  const status = certificateFixture(60);
  return {
    productScope: "EMISSIONS",
    businessName: "Fixture Emissions",
    features: {
      employeeManagement: true,
      staffScheduling: true,
      payrollTracking: true,
      commissions: true,
      staffingAlerts: false,
      inspectorCertification: true,
      dealershipBilling: false,
      tagRenewal: false,
      cameraViewing: false,
      doorAccess: false,
      marketing: false,
      inbox: false,
      dailyOwnerEmail: false,
    },
    featureStatus: {
      employeeManagement: { enabled: true, ready: true, reasons: [] },
      staffScheduling: { enabled: true, ready: true, reasons: [] },
      payrollTracking: { enabled: true, ready: true, reasons: [] },
      commissions: { enabled: true, ready: true, reasons: [] },
      staffingAlerts: { enabled: false, ready: false, reasons: [] },
      inspectorCertification: { enabled: true, ready: true, reasons: [] },
      dealershipBilling: { enabled: false, ready: false, reasons: [] },
      tagRenewal: { enabled: false, ready: false, reasons: [] },
      cameraViewing: { enabled: false, ready: false, reasons: [] },
      doorAccess: { enabled: false, ready: false, reasons: [] },
      marketing: { enabled: false, ready: false, reasons: [] },
      inbox: { enabled: false, ready: false, reasons: [] },
      dailyOwnerEmail: { enabled: false, ready: false, reasons: [] },
    },
    paydayWeekday: 1,
    today: "2026-10-10",
    role: "OWNER",
    businessWide: true,
    demo: false,
    tests: { performed: null, eligible: 0, awaitingReview: 0, approvedEmployeeCounts: 0 },
    revenue: {
      received: 123,
      billed: 456,
      retailEstimate: null,
      unpricedRetail: 0,
      otherEstimates: 789,
      verifiedManual: 100,
      unverifiedManual: 0,
    },
    pay: {
      baseCents: null,
      commissionCents: null,
      knownBaseCents: 0,
      knownCommissionCents: 500,
      grossCents: null,
      employees: 1,
      missing: [
        {
          id: "employee",
          name: "Fixture staff",
          baseCents: null,
          commissionCents: null,
          missing: ["approved daily base-pay inputs", "approved test count"],
        },
      ],
    },
    attention: [],
    certificate: {
      metrics: {
        balance: status.balance,
        averageOrderIntervalDays: null,
        averageDailyRate: null,
        sampleQuantity: 0,
        reorderAt: status.threshold,
        daysRemaining: null,
        depletionDate: null,
        sampleStart: null,
        sampleEnd: null,
        sampleDays: 0,
        sampleMode: "history",
        windowDays: 30,
        leadDays: null,
      },
      portal: status,
    },
    certificationDays: 30,
    unknownInventory: 1,
  };
}
function performanceFixture() {
  return {
    current: { retrievedAt: "2026-10-10T12:40:00.000Z" },
    syncedAt: "2026-10-10T12:40:00.000Z",
    hasSavedReportData: true,
    summary: {
      cars: 21,
      freeRetests: 2,
      revenueCents: 42_000,
      payCents: 39_000,
      baseCents: 33_000,
      commissionCents: 6_000,
    },
    staleDates: [],
  };
}
function certificateFixture(balance: number | null = 60) {
  return {
    connected: true,
    station: "GA102539",
    analyzer: "HT111411",
    balance,
    startingBalance: balance === null ? null : balance + 6,
    checkedAt: balance === null ? null : "2026-10-10T12:56:00.000Z",
    threshold: 50,
  };
}
async function render(data = fixture(), attentionPage = "1") {
  mocks.dashboard.mockResolvedValue(data);
  return renderToStaticMarkup(
    await Dashboard({ searchParams: Promise.resolve({ attentionPage }) }),
  );
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-10T13:00:00.000Z"));
  mocks.dashboard.mockReset();
  mocks.performance.mockReset().mockResolvedValue(performanceFixture());
  mocks.gcafConnectionStatus.mockReset().mockResolvedValue(true);
  mocks.certificates.mockReset().mockResolvedValue(certificateFixture());
  mocks.carwash.mockReset().mockResolvedValue({
    tickets: [],
    total: 0,
    configuredBays: 0,
    unknownBays: 0,
  });
  mocks.payday.mockReset().mockReturnValue({
    date: "2026-10-10",
    nextRefreshAt: "2026-10-11T04:00:00.000Z",
    alert: null,
  });
  mocks.payrollReport.mockReset().mockResolvedValue({
    id: null,
    weekStart: "2026-10-05",
    weekEnd: "2026-10-11",
  });
});
afterEach(() => vi.useRealTimers());
describe("Business dashboard presentation", () => {
  it("shows only owner setup guidance when disconnected without saved station reports", async () => {
    const data = fixture();
    data.certificate!.portal = {
      ...certificateFixture(null),
      connected: false,
      station: null,
      analyzer: null,
      startingBalance: null,
      checkedAt: null,
    };
    const savedPerformance = performanceFixture();
    mocks.performance.mockResolvedValue({
      ...savedPerformance,
      current: null,
      syncedAt: null,
      hasSavedReportData: false,
      summary: {
        ...savedPerformance.summary,
        cars: null,
        freeRetests: 0,
        revenueCents: null,
        payCents: null,
      },
    });

    const html = await render(data);
    expect(html.match(/Connect GCAF to see station performance/g)).toHaveLength(1);
    expect(html).toContain('href="/settings/gcaf">Connect GCAF</a>');
    expect(html).not.toContain("Today’s Performance count or VIN history is incomplete");
    expect(html).not.toContain("Refresh panels");
    expect(html).not.toContain("Not refreshed yet");
    expect(html).toContain("Tests performed today");
    expect(html).toContain("Pending");
    expect(html).not.toContain("Unavailable");
    expect(html).not.toContain("Today’s Performance count or VIN history is incomplete");
    expect(html).toContain("—");
  });
  it("does not load or expose old car-wash issues on the Manager Dashboard", async () => {
    mocks.carwash.mockResolvedValue({
      tickets: [
        {
          id: "fixture-repair",
          title: "Pump needs attention",
          description: "Legacy report",
          status: "BLOCKED",
          priority: "HIGH",
          targetDate: "2026-10-10",
          bay: null,
          equipment: { name: "Pump", bay: { identifier: "Bay 2" } },
        },
      ],
      total: 1,
      configuredBays: 6,
      unknownBays: 2,
    });
    const html = await render();
    expect(mocks.carwash).not.toHaveBeenCalled();
    expect(html).not.toContain('href="/maintenance/fixture-repair"');
    expect(html).not.toContain("Car Wash");
    expect(html).not.toContain("Chemicals");
  });

  it("starts the owner Performance read while the business snapshot is loading", async () => {
    let resolveDashboard!: (data: Data) => void;
    mocks.dashboard.mockReturnValue(
      new Promise<Data>((resolve) => {
        resolveDashboard = resolve;
      }),
    );

    const page = Dashboard({ searchParams: Promise.resolve({ attentionPage: "1" }) });
    await Promise.resolve();
    expect(mocks.performance).toHaveBeenCalledOnce();

    resolveDashboard(fixture());
    await page;
  });

  it("places the live date and time in the right-side dashboard heading tools", async () => {
    const html = await render();
    expect(html).toMatch(/class="dashboard-heading-tools">.*class="dashboard-live-clock"/s);
    expect(html).not.toMatch(/<p class="muted"><span class="dashboard-live-clock"/);
  });

  it("places the refresh control on the business snapshot heading row", async () => {
    const html = await render();
    expect(html).toMatch(
      /class="dashboard-section-heading">.*Today’s business snapshot.*button-dashboard-refresh/s,
    );
  });

  it("shows the snapshot, prominent unresolved attention and quick actions in that order with explicit financial labels", async () => {
    const html = await render();
    expect(html.indexOf("Today’s business snapshot")).toBeLessThan(html.indexOf("Needs attention"));
    expect(html.indexOf("Needs attention")).toBeLessThan(html.indexOf("Quick actions"));
    for (const text of [
      "Tests performed today",
      "21",
      "Paid cars",
      "Revenue today",
      "$420.00",
      "Employee gross pay so far",
      "$390.00",
      "Estimated base pay",
      "$330.00",
      "Estimated commission",
      "$60.00",
      "Certificates remaining",
      "60",
      "Starting count · first check today",
      "66",
      "HT111411",
      "missing inputs",
      "No unresolved attention items",
      "missing stock or planning setup",
    ])
      expect(html).toContain(text);
    expect(html).not.toContain("Today’s responsibilities");
    expect(html).not.toContain("Recent activity");
    expect(html).not.toContain("same daily count as the Performance report.");
    expect(html).not.toContain(
      "Same counted tests and free-retest rules as the Performance report.",
    );
    expect(html).not.toContain(
      "Performance pay-plan estimate; approved payroll is tracked separately",
    );
    expect(html).not.toContain("Portal balance");
    expect(html).toContain('data-testid="button-dashboard-refresh"');
  });
  it("passes one shared GCAF connection status to the Dashboard panels", async () => {
    mocks.gcafConnectionStatus.mockResolvedValue(false);
    const html = await render();
    expect(html).toMatch(
      /data-testid="dashboard-gcaf-connection-status"[^>]*data-connected="false"/,
    );
    expect(html).toContain("Not Connected");
    expect(html.match(/data-testid="dashboard-gcaf-connection-status"/g)).toHaveLength(1);
  });
  it("shows timestamps on dashboard panels but not quick actions", async () => {
    const html = await render();
    const updated = html.match(/<p class="dashboard-panel-updated">[\s\S]*?<\/p>/g) ?? [];
    expect(updated).toHaveLength(4);
    expect(html).toContain('dateTime="2026-10-10T12:40:00.000Z"');
    expect(html).toContain('dateTime="2026-10-10T12:56:00.000Z"');
    expect(updated.join("")).not.toContain('dateTime="2026-10-10T13:00:00.000Z"');
    expect(html).toContain("Last updated");
    expect(html).toContain("EDT");
    const quickActions = html.slice(html.indexOf("Quick actions"));
    expect(quickActions).not.toContain("dashboard-panel-updated");
    expect(quickActions).not.toContain("Last updated");
    const needsAttention = html.slice(
      html.indexOf('class="card business-attention"'),
      html.indexOf('id="quick-actions-heading"'),
    );
    expect(needsAttention).not.toContain("dashboard-panel-updated");
    expect(needsAttention).not.toContain("Last updated");
  });
  it("hides commission and dealership panels when those features are off", async () => {
    const data = fixture();
    data.features = {
      ...data.features,
      commissions: false,
      dealershipBilling: false,
    };
    const html = await render(data);
    expect(html).not.toContain("Estimated commission");
    expect(html).not.toContain("Only overdue, unpaid dealership invoices appear.");
  });
  it("shows refreshed source times for each card and does not invent a time when no source data exists", async () => {
    const html = await render();
    expect(
      (
        html.match(
          /<p class="dashboard-panel-updated">Last updated <time dateTime="2026-10-10T12:40:00.000Z"/g,
        ) ?? []
      ).length,
    ).toBe(3);
    expect(html).toContain(
      '<p class="dashboard-panel-updated">Last updated <time dateTime="2026-10-10T12:56:00.000Z"',
    );

    mocks.performance.mockResolvedValue({ ...performanceFixture(), current: null, syncedAt: null });
    const emptyData = fixture();
    emptyData.certificate!.portal = certificateFixture(null);
    const empty = await render(emptyData);
    const emptyUpdated = empty.match(/<p class="dashboard-panel-updated">[\s\S]*?<\/p>/g) ?? [];
    expect((empty.match(/Not refreshed yet/g) ?? []).length).toBe(4);
    expect(emptyUpdated.join("")).not.toContain('dateTime="2026-10-10T13:00:00.000Z"');
  });
  it("offers ordinary management shortcuts and preserves the owner-only Performance boundary", async () => {
    const data = fixture();
    const owner = await render(data);
    for (const path of ["/vendors", "/payroll", "/performance"])
      expect(owner).toContain(`href="${path}"`);
    expect(owner).toContain('href="/certificates#portal"');
    data.role = "ADMIN";
    const manager = await render(data);
    expect(manager).not.toContain('href="/performance"');
    expect(manager).toContain("Open Performance · owner access");
    expect(manager).toContain("Call Service &amp; Support");
  });
  it("explains missing reports and approved pay rather than inventing zero tests or gross pay", async () => {
    const data = fixture();
    mocks.performance.mockResolvedValue(null);
    data.certificate!.portal = certificateFixture(null);
    const html = await render(data);
    expect(html).toContain("Performance data is pending.");
    expect(html).toContain("Certificates remaining");
    expect(html).not.toContain("Checked ");
    expect(html).not.toContain("No verified portal count yet.");
    expect(html).not.toContain("$0.00");
  });
  it("renders the single actionable certificate row supplied by the shared alert logic", async () => {
    const data = fixture();
    data.attention = [
      {
        id: "certificate-stock:GA102539:HT111411",
        title: "Reorder now",
        detail: "86 certificates remain · reorder threshold 86.",
        href: "/certificates#portal",
        severity: "urgent",
        date: data.today,
      },
      {
        id: "invoice:fixture",
        title: "Fixture dealership: overdue invoice",
        detail: "$25.00 outstanding",
        href: "/invoices/fixture",
        severity: "urgent",
        date: data.today,
      },
    ];
    data.certificate!.portal = { ...certificateFixture(86), threshold: 86 };

    const html = await render(data);
    const panel = html.slice(
      html.indexOf('class="card business-attention"'),
      html.indexOf('id="quick-actions-heading"'),
    );
    expect(panel).toContain("Reorder now");
    expect(panel).toContain("86 certificates remain · reorder threshold 86.");
    expect(panel.match(/<h3>Reorder now<\/h3>/g)).toHaveLength(1);
    expect(panel).toContain('href="/certificates#portal"');
    expect(panel).toContain("2 unresolved items");
  });
  it("adds the active payday reminder to Needs attention and does not imply payment occurred", async () => {
    mocks.payday.mockReturnValue({
      date: "2026-10-10",
      nextRefreshAt: "2026-10-11T04:00:00.000Z",
      alert: {
        date: "2026-10-10",
        payDate: "2026-10-12",
        daysAway: 2,
        tone: "yellow",
      },
    });

    const html = await render();
    const panel = html.slice(
      html.indexOf('class="card business-attention"'),
      html.indexOf('id="quick-actions-heading"'),
    );
    expect(panel).toContain("Payroll is due in 2 days");
    expect(panel).toContain("Scheduled payday 2026-10-12");
    expect(panel).toContain("payment is not confirmed");
    expect(panel).toContain('href="/payroll"');
    expect(panel).toContain('href="/payroll/pdf?start=2026-10-05&amp;end=2026-10-11"');
    expect(panel).toContain("Download weekly PDF");

    mocks.payrollReport.mockResolvedValueOnce({
      id: "saved-weekly-report",
      weekStart: "2026-10-05",
      weekEnd: "2026-10-11",
    });
    const readyHtml = await render();
    const readyPanel = readyHtml.slice(
      readyHtml.indexOf('class="card business-attention"'),
      readyHtml.indexOf('id="quick-actions-heading"'),
    );
    expect(readyPanel).toContain('href="/payroll/reports/saved-weekly-report/pdf"');
  });
  it("paginates unresolved attention at 15 items and keeps the final item accessible", async () => {
    const data = fixture();
    data.attention = Array.from({ length: 16 }, (_, n) => ({
      id: String(n + 1).padStart(2, "0"),
      title: `Unresolved item ${n + 1}`,
      detail: "Fixture",
      href: "/certificates",
      severity: "urgent",
      date: "2026-10-10",
    }));
    const first = await render(data);
    expect((first.match(/<ol[^>]*>(.*?)<\/ol>/)?.[1].match(/<li>/g) ?? []).length).toBe(15);
    expect(first).toContain("16 unresolved items");
    expect(first).toContain("attentionPage=2#attention-heading");
    expect(first).not.toContain("Unresolved item 16");
    const last = await render(data, "2");
    expect(last).toContain("Unresolved item 16");
    expect((last.match(/<ol[^>]*>(.*?)<\/ol>/)?.[1].match(/<li>/g) ?? []).length).toBe(1);
    expect(await render(data, "999")).toBe(last);
    expect(await render(data, "invalid")).toBe(first);
  });
});
