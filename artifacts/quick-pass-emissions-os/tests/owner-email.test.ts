import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ownerEmailConfig,
  ownerEmailSetupStatus,
  sendOwnerEmail,
} from "../src/lib/email/owner-summary";
import {
  estimatedOwnerEmailScheduleCost,
  ownerEmailCadenceExamples,
} from "../src/modules/automation/owner-email-costs";
import {
  escapeEmail,
  renderOwnerEmail,
  type DailySnapshot,
} from "../src/modules/automation/owner-email-render";
import { dueInstant } from "../src/lib/time";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const snapshot: DailySnapshot = {
  productScope: "EMISSIONS",
  businessName: "Quick Pass Emissions",
  features: {
    employeeManagement: true,
    staffScheduling: true,
    payrollTracking: true,
    commissions: true,
    staffingAlerts: true,
    inspectorCertification: true,
    dealershipBilling: true,
    tagRenewal: true,
    cameraViewing: true,
    doorAccess: true,
    marketing: true,
    inbox: true,
    dailyOwnerEmail: true,
  },
  featureStatus: {
    employeeManagement: { enabled: true, ready: true, reasons: [] },
    staffScheduling: { enabled: true, ready: true, reasons: [] },
    payrollTracking: { enabled: true, ready: true, reasons: [] },
    commissions: { enabled: true, ready: true, reasons: [] },
    staffingAlerts: { enabled: true, ready: true, reasons: [] },
    inspectorCertification: { enabled: true, ready: true, reasons: [] },
    dealershipBilling: { enabled: true, ready: true, reasons: [] },
    tagRenewal: { enabled: true, ready: true, reasons: [] },
    cameraViewing: { enabled: true, ready: true, reasons: [] },
    doorAccess: { enabled: true, ready: true, reasons: [] },
    marketing: { enabled: true, ready: true, reasons: [] },
    inbox: { enabled: true, ready: true, reasons: [] },
    dailyOwnerEmail: { enabled: true, ready: true, reasons: [] },
  },
  paydayWeekday: 1,
  today: "2026-10-12",
  role: "OWNER",
  businessWide: true,
  demo: false,
  tests: { performed: null, eligible: 0, awaitingReview: 2, approvedEmployeeCounts: 0 },
  revenue: {
    received: 1000,
    billed: 2000,
    retailEstimate: null,
    unpricedRetail: 2,
    otherEstimates: 300,
    verifiedManual: 400,
    unverifiedManual: 500,
  },
  pay: {
    baseCents: null,
    commissionCents: null,
    knownBaseCents: 0,
    knownCommissionCents: 0,
    grossCents: null,
    missing: [
      {
        id: "a",
        name: "<img src=x>",
        baseCents: null,
        commissionCents: null,
        missing: ["approved daily inputs"],
      },
    ],
    employees: 1,
  },
  attention: [
    {
      id: "a",
      severity: "urgent",
      title: "Dealer <script>",
      detail: "$10 overdue",
      href: "/invoices/a",
      date: "2026-10-10",
    },
  ],
  certificate: {
    metrics: {
      balance: null,
      averageOrderIntervalDays: null,
      averageDailyRate: null,
      sampleQuantity: 0,
      reorderAt: 50,
      daysRemaining: null,
      depletionDate: null,
      sampleStart: null,
      sampleEnd: null,
      sampleDays: 0,
      sampleMode: "history",
      windowDays: 30,
      leadDays: null,
    },
    portal: {
      connected: true,
      station: "GA102539 - QUICK PASS EMISSIONS INC",
      analyzer: "HT111411",
      balance: null,
      startingBalance: null,
      checkedAt: null,
      threshold: 50,
    },
  },
  certificationDays: 30,
  unknownInventory: 1,
};
describe("Daily owner email transport and content", () => {
  it("uses the active business brand and omits payroll content when payroll is off", () => {
    const report = renderOwnerEmail(
      {
        ...snapshot,
        businessName: "Cedar Lane",
        features: { ...snapshot.features, payrollTracking: false },
      },
      new Date("2026-10-12T22:00:00Z"),
      "https://preview.example/reports/daily",
    );
    expect(report.subject).toContain("Cedar Lane");
    expect(report.text).toContain("Business: Cedar Lane");
    expect(report.text).not.toContain("Employee gross pay so far");
    expect(report.text).not.toContain("Quick Pass");
    expect(report.html).toContain("CEDAR LANE");
    expect(report.html).toContain("Open saved report in Cedar Lane");
  });

  it("hides commission-eligibility metrics from Cedar Lane when commissions are off", () => {
    const report = renderOwnerEmail(
      {
        ...snapshot,
        businessName: "Cedar Lane",
        features: {
          ...snapshot.features,
          commissions: false,
          dealershipBilling: false,
        },
      },
      new Date("2026-10-12T22:00:00Z"),
      "https://preview.example/reports/daily",
    );
    expect(report.text).toContain("Tests performed:");
    expect(report.text).not.toContain("Commission-eligible tests");
    expect(report.text).not.toContain("Dealer invoices billed");
    expect(report.text).not.toContain("Dealership receipts recorded");
    expect(report.html).not.toContain("Commission-eligible tests");
  });

  it("keeps 6:30 PM local across winter and summer", () => {
    expect(dueInstant("2026-01-12", "18:30").toISOString()).toBe("2026-01-12T23:30:00.000Z");
    expect(dueInstant("2026-07-12", "18:30").toISOString()).toBe("2026-07-12T22:30:00.000Z");
  });
  it("preserves missing inputs, separates revenue categories and escapes stored content", () => {
    const r = renderOwnerEmail(
      snapshot,
      new Date("2026-10-12T22:30:00Z"),
      "https://app.example.test/report",
    );
    expect(r.text).toContain("Tests performed: Unavailable");
    expect(r.text).toContain("Gross pay: Unavailable");
    expect(r.text).toContain("Commission-eligible tests: Unavailable");
    expect(r.text).toContain("Dealer invoices billed: $20.00");
    expect(r.text).toContain("receipts recorded: $10.00");
    expect(r.text).toContain("do not add them together");
    expect(r.html).not.toContain("<script>");
    expect(r.html).not.toContain("<img src=x>");
    expect(r.html).toContain("&lt;img src=x&gt;");
    expect(r.html).toContain("border-top:5px solid #00345b");
    expect(r.html).toContain("color:#0078bd");
    expect(r.html).toContain("background:#f8fafc");
    expect(r.html).not.toContain("#218845");
    expect(escapeEmail("a&\"'<>")).toBe("a&amp;&quot;&#39;&lt;&gt;");
  });
  it("rejects incomplete sender configuration and unsafe app origins", () => {
    vi.stubEnv("RESEND_API_KEY", "fixture-key");
    vi.stubEnv("OWNER_SUMMARY_FROM_EMAIL", "reports@example.test");
    for (const url of [
      "",
      "http://example.test",
      "https://user:pass@example.test",
      "https://example.test/?token=x",
      "https://example.test/path",
    ]) {
      vi.stubEnv("OWNER_SUMMARY_APP_URL", url);
      expect(ownerEmailConfig()).toBeNull();
    }
    vi.stubEnv("OWNER_SUMMARY_APP_URL", "https://app.example.test");
    expect(ownerEmailConfig()?.appUrl).toBe("https://app.example.test");
  });
  it("shows safe setup status without exposing secrets or sender addresses", () => {
    vi.stubEnv("RESEND_API_KEY", "private-fixture-key");
    vi.stubEnv("OWNER_SUMMARY_FROM_EMAIL", "private-fixture@example.test");
    vi.stubEnv("OWNER_SUMMARY_APP_URL", "");
    const status = ownerEmailSetupStatus();
    expect(status).toEqual({
      providerKeySet: true,
      senderAddressFormatValid: true,
      publicHttpsUrlSet: false,
    });
    expect(JSON.stringify(status)).not.toContain("private-fixture");
  });
  it("calculates Replit's illustrative monthly schedule totals", () => {
    expect(ownerEmailCadenceExamples.map(({ runsPer30Days }) => runsPer30Days)).toEqual([
      8640, 2880, 720, 30,
    ]);
    expect(
      ownerEmailCadenceExamples.map(({ runsPer30Days }) =>
        estimatedOwnerEmailScheduleCost(runsPer30Days),
      ),
    ).toEqual([1383.4, 461.8, 116.2, 5.8]);
  });
  it("sends frozen content with a stable provider key and treats acceptance separately", async () => {
    const fetch = vi.fn().mockImplementation(async () => Response.json({ id: "provider-id" }));
    vi.stubGlobal("fetch", fetch);
    const delivery = {
      id: "delivery-1",
      fromEmail: "reports@example.test",
      toEmail: "owner@example.test",
      subject: "Summary",
      html: "<p>Frozen</p>",
      text: "Frozen",
    };
    expect(await sendOwnerEmail("fixture-key", delivery)).toBe("provider-id");
    await sendOwnerEmail("fixture-key", delivery);
    const requests = fetch.mock.calls.map((c) => c[1]);
    expect(requests[0].headers["Idempotency-Key"]).toBe("owner-summary/delivery-1");
    expect(requests[0].body).toBe(requests[1].body);
    expect(JSON.parse(requests[0].body).to).toEqual(["owner@example.test"]);
  });
  it("supports stable provider keys and PDF attachments for manually requested reports", async () => {
    const fetch = vi.fn().mockImplementation(async () => Response.json({ id: "pdf-provider-id" }));
    vi.stubGlobal("fetch", fetch);
    const delivery = {
      id: "weekly-report-delivery",
      idempotencyKey: "payroll-weekly-report/weekly-report-delivery",
      fromEmail: "reports@example.test",
      toEmail: "owner@example.test",
      subject: "Weekly payroll review",
      html: "<p>Attached</p>",
      text: "Attached",
      attachments: [{ filename: "payroll.pdf", content: "cGRmLWJ5dGVz" }],
    };
    expect(await sendOwnerEmail("fixture-key", delivery)).toBe("pdf-provider-id");
    const request = fetch.mock.calls[0][1];
    expect(request.headers["Idempotency-Key"]).toBe("payroll-weekly-report/weekly-report-delivery");
    expect(JSON.parse(request.body).attachments).toEqual([
      { filename: "payroll.pdf", content: "cGRmLWJ5dGVz" },
    ]);
  });
  it("classifies timeout/rate limit/transient failures without exposing provider response data", async () => {
    const delivery = {
      id: "a",
      fromEmail: "reports@example.test",
      toEmail: "owner@example.test",
      subject: "a",
      html: "a",
      text: "a",
    };
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    for (const status of [429, 500]) {
      fetch.mockResolvedValueOnce(new Response("private provider details", { status }));
      await expect(sendOwnerEmail("fixture-key", delivery)).rejects.toMatchObject({
        retryable: true,
      });
    }
    fetch.mockRejectedValueOnce(new Error("private details"));
    await expect(sendOwnerEmail("fixture-key", delivery)).rejects.toMatchObject({
      retryable: true,
    });
    fetch.mockResolvedValueOnce(new Response("private details", { status: 422 }));
    await expect(sendOwnerEmail("fixture-key", delivery)).rejects.toMatchObject({
      retryable: false,
    });
  });
});
