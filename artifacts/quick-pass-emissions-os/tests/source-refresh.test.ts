import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { sourceRefreshLabel } from "../src/lib/source-refresh";
import {
  DashboardPerformanceRefreshErrorContent,
  DashboardRefresh,
  dashboardPerformanceRefreshErrorMessage,
  PerformanceRefreshStatus,
} from "../src/components/dashboard-refresh";
import {
  listenForPerformanceRefreshResult,
  publishPerformanceRefreshResult,
} from "../src/components/panel-refresh-event";
import { SourceRefreshIndicator } from "../src/components/source-refresh-indicator";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/app/certificate-portal-actions", () => ({
  refreshCertificateBalanceAction: vi.fn(),
}));
vi.mock("@/modules/station/dashboard-actions", () => ({
  getPerformanceDashboardAction: vi.fn(),
}));

describe("dashboard source refresh labels", () => {
  it("shows the specific returned failure or cooldown reason without treating it as HTML", () => {
    for (const status of ["failed", "blocked", "partial"] as const) {
      const html = renderToStaticMarkup(
        createElement(PerformanceRefreshStatus, {
          status,
          error: "Station portal lookup timed out. <script>not markup</script>",
        }),
      );
      expect(html).toContain('data-testid="dashboard-performance-error"');
      expect(html).toContain("Station portal lookup timed out.");
      expect(html).not.toContain("<script>");
      expect(html).toContain(`data-source-status="${status}"`);
    }
    const success = renderToStaticMarkup(
      createElement(PerformanceRefreshStatus, { status: "source", error: null }),
    );
    expect(success).not.toContain("dashboard-performance-error");
  });
  it("links a rejected station-portal sign-in to the shared GCAF login settings", () => {
    const html = renderToStaticMarkup(
      createElement(PerformanceRefreshStatus, {
        status: "failed",
        error: "Unable to sign in to the station portal. Check the portal credentials.",
      }),
    );
    expect(html).toContain("Ask the app administrator to confirm the shared GCAF login");
    expect(html).not.toContain("Replit");
    expect(html).toContain('href="/settings/gcaf">Review shared GCAF login</a>');
  });
  it("shows a dashboard notice only when a refresh has an actual error", () => {
    const error = "Unable to sign in to the station portal. Check the portal credentials.";
    expect(dashboardPerformanceRefreshErrorMessage(error)).toContain(error);
    expect(dashboardPerformanceRefreshErrorMessage(null)).toBeNull();
    const html = renderToStaticMarkup(
      createElement(DashboardPerformanceRefreshErrorContent, { error }),
    );
    expect(html).toContain("Performance panels could not refresh");
    expect(html).not.toContain("count or VIN history is incomplete");
    expect(html).toContain('href="/performance">Review Performance</a>');
    expect(
      renderToStaticMarkup(createElement(DashboardPerformanceRefreshErrorContent, { error: null })),
    ).toBe("");
  });
  it("sends refresh errors to dashboard notice listeners", () => {
    const target = new EventTarget();
    const onResult = vi.fn();
    const stop = listenForPerformanceRefreshResult(target, onResult);
    const result = {
      status: "failed" as const,
      error: "Unable to sign in to the station portal. Check the portal credentials.",
    };
    publishPerformanceRefreshResult(target, result);
    expect(onResult).toHaveBeenCalledWith(result);
    stop();
  });
  it.each(["checking", "cached", "source", "partial", "failed", "blocked"] as const)(
    "renders the shared tab indicator for %s",
    (status) => {
      const html = renderToStaticMarkup(
        createElement(SourceRefreshIndicator, {
          status,
          source: "Georgia Dashboard",
          label: "Order history",
        }),
      );
      expect(html).toContain(`data-source-status="${status}"`);
      expect(html).toContain(sourceRefreshLabel(status, "Georgia Dashboard"));
      expect(html).toContain("Order history:");
    },
  );
  it("distinguishes saved, live, partial, failed and deferred source results", () => {
    expect(sourceRefreshLabel("cached", "Georgia I/M")).toContain("cached data");
    expect(sourceRefreshLabel("source", "Georgia I/M")).toContain("Pulled from Georgia I/M");
    expect(sourceRefreshLabel("partial", "Georgia I/M")).toContain("Partial update");
    expect(sourceRefreshLabel("failed", "Georgia I/M")).toContain("pull failed");
    expect(sourceRefreshLabel("blocked", "Georgia I/M")).toContain("deferred");
  });

  it("renders separate cached indicators for Performance and certificate panels on initial load", () => {
    const html = renderToStaticMarkup(
      createElement(DashboardRefresh, {
        today: "2026-10-12",
        canRefreshPerformance: true,
        canRefreshCertificates: true,
      }),
    );
    expect(html).toContain("Performance panels:");
    expect(html).toContain("Certificates remaining:");
    expect(html.match(/data-source-status="cached"/g)).toHaveLength(2);
    expect(html).toContain('role="status"');
  });

  it("hides refresh controls and cached-source statuses when no source is connected", () => {
    const html = renderToStaticMarkup(
      createElement(DashboardRefresh, {
        today: "2026-10-12",
        canRefreshPerformance: false,
        canRefreshCertificates: false,
        showCertificates: false,
      }),
    );
    expect(html).toBe("");
  });
});
