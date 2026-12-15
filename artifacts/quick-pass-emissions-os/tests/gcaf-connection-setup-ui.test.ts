import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GcafSetupView } from "../src/modules/gcaf/client-contract";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/app/gcaf-setup-actions", () => ({
  connectGcafStationAction: vi.fn(),
  gcafConnectionStatusAction: vi.fn(),
  requestManualGcafSetupAction: vi.fn(),
  refreshSharedGcafConnectionAction: vi.fn(),
  retryGcafImportAction: vi.fn(),
}));

import {
  GcafConnectionSetup,
  sharedLoginRefreshFeedbackText,
} from "../src/components/gcaf-connection-setup";

function environmentState(): GcafSetupView {
  return {
    previewTestProviderAvailable: true,
    isEnvironmentConnection: true,
    sharedLoginConfigured: true,
    hasVerifiedStation: true,
    station: {
      id: "fixture-station",
      name: "Cedar Lane",
      address: "100 Peachtree St, Atlanta, GA 30303",
      registeredNumber: true,
      certificatePortal: true,
      emissionsProgram: "GEORGIA",
    },
    additionalStations: [],
    status: "READY",
    statusLabel: "Ready",
    providerKind: "LIVE",
    verified: {
      at: "2026-12-08T12:00:00.000Z",
      stationNumber: "GA123456",
      stationLabel: "Cedar Lane",
      analyzer: "Environment connection",
    },
    certificates: {
      status: "SUCCEEDED",
      balance: 42,
      checkedAt: "2026-12-08T12:00:00.000Z",
      error: null,
      nextAction: null,
    },
    inspections: {
      status: "SUCCEEDED",
      periodStart: "2026-11-08",
      periodEnd: "2026-12-08",
      totalCount: 5,
      verifiedEmpty: false,
      checkedAt: "2026-12-08T12:00:00.000Z",
      error: null,
      nextAction: null,
    },
    lastError: null,
    nextAction: null,
    setupRequest: null,
    canFinish: true,
  };
}

describe("environment-managed GCAF login UI", () => {
  it("shows portal authentication separately from completed setup imports", () => {
    const html = renderToStaticMarkup(
      createElement(GcafConnectionSetup, {
        initial: environmentState(),
        initialConnectionReady: false,
        mode: "workspace",
      }),
    );

    expect(html).toMatch(/data-testid="gcaf-connection-indicator" data-connected="false"/);
    expect(html).toContain("Not Connected");
  });

  it("distinguishes a failed login attempt from previously verified data", () => {
    const message = sharedLoginRefreshFeedbackText(
      "Unable to sign in to the station portal. Check the portal credentials.",
      true,
    );
    expect(message).toContain("The latest GCAF refresh attempt did not complete.");
    expect(message).toContain("Previously verified station and imported data remain saved");
    expect(message).toContain("this attempt did not refresh them");
    expect(sharedLoginRefreshFeedbackText("Try again later.", false)).toBe("Try again later.");
  });

  it("lets owners reenter the shared login without exposing saved credentials", () => {
    const html = renderToStaticMarkup(
      createElement(GcafConnectionSetup, {
        initial: environmentState(),
        mode: "workspace",
      }),
    );

    expect(html).toContain('data-testid="gcaf-shared-login-refresh"');
    expect(html).toContain('data-testid="gcaf-shared-login-refresh-submit"');
    expect(html).toContain('data-testid="gcaf-shared-login-username"');
    expect(html).toContain('data-testid="gcaf-shared-login-password"');
    expect(html).toContain("All app users share one GCAF login.");
    expect(html).toContain("Any business owner can update it");
    expect(html).toContain("Verify shared login and refresh data");
    expect(html).not.toContain('name="username"');
    expect(html).not.toContain('name="password"');
    expect(html).not.toContain('data-testid="gcaf-connect-form"');
    expect(html).not.toContain('data-testid="gcaf-provider-kind"');
    expect(html).not.toContain("station-password-fixture");
  });

  it("offers the app-wide login editor in another business workspace", () => {
    const state = environmentState();
    state.isEnvironmentConnection = false;
    state.previewTestProviderAvailable = false;
    state.hasVerifiedStation = false;
    state.status = "NOT_CONNECTED";
    state.statusLabel = "Not connected";
    state.verified = null;
    state.canFinish = false;

    const html = renderToStaticMarkup(
      createElement(GcafConnectionSetup, { initial: state, mode: "workspace" }),
    );
    expect(html).toContain('data-testid="gcaf-connect-form"');
    expect(html).toContain('data-testid="gcaf-shared-login-refresh"');
    expect(html).toContain('data-testid="gcaf-shared-login-username"');
    expect(html).toContain('data-testid="gcaf-shared-login-password"');
    expect(html).toContain('data-testid="gcaf-connection-indicator"');
    expect(html).toContain('data-connected="false"');
    expect(html).toContain("Not Connected");
    expect(html).toContain("The app uses one shared GCAF login for all users.");
    expect(html).not.toContain("Replit");
    expect(html).not.toContain('name="username"');
    expect(html).not.toContain('name="password"');
  });

  it("disables refresh when the shared login is missing", () => {
    const state = environmentState();
    state.sharedLoginConfigured = false;
    const html = renderToStaticMarkup(
      createElement(GcafConnectionSetup, { initial: state, mode: "workspace" }),
    );

    expect(html).toContain('data-testid="gcaf-shared-login-missing"');
    expect(html).toContain('data-testid="gcaf-shared-login-refresh-submit"');
    expect(html).toMatch(/disabled=""/);
  });

  it("shows verified station data and a Finish setup action", () => {
    const html = renderToStaticMarkup(
      createElement(GcafConnectionSetup, {
        initial: environmentState(),
        mode: "workspace",
        backHref: "/settings",
      }),
    );

    expect(html).toContain('data-testid="gcaf-initial-imports"');
    expect(html).toContain('data-testid="gcaf-connection-indicator"');
    expect(html).toContain('data-connected="true"');
    expect(html).toContain("Connected");
    expect(html).toContain("Latest read-only data refresh");
    expect(html).toContain("42 certificates");
    expect(html).toContain("5 inspections imported");
    expect(html).toContain('data-testid="gcaf-finish-setup-prompt"');
    expect(html).toContain("GCAF is ready. Finish setup to return to the Dashboard.");
    expect(html).toContain('data-testid="gcaf-finish-setup-cancel"');
    expect(html).toContain("Return to Settings");
    expect(html).toContain('href="/settings"');
    expect(html).toContain('data-testid="gcaf-finish-setup-primary"');
    expect(html.indexOf('data-testid="gcaf-finish-setup-prompt"')).toBeGreaterThan(
      html.indexOf('data-testid="gcaf-initial-imports"'),
    );
    expect(html).not.toContain("You can return to this page from Dashboard");
    expect(html).not.toContain('data-testid="gcaf-finish-setup"');
    expect(html).not.toContain("station-login-fixture");
  });

  it("keeps the onboarding continue action separate from the workspace finish panel", () => {
    const html = renderToStaticMarkup(
      createElement(GcafConnectionSetup, {
        initial: environmentState(),
        mode: "onboarding",
        backHref: "/setup/analyzers",
      }),
    );
    expect(html).toContain('data-testid="gcaf-onboarding-continue"');
    expect(html).not.toContain('data-testid="gcaf-finish-setup-prompt"');
  });

  it("keeps the finish action hidden until required imports are complete", () => {
    const incompleteState = environmentState();
    incompleteState.canFinish = false;
    incompleteState.status = "NEEDS_ATTENTION";
    const html = renderToStaticMarkup(
      createElement(GcafConnectionSetup, {
        initial: incompleteState,
        mode: "workspace",
      }),
    );

    expect(html).not.toContain('data-testid="gcaf-finish-setup-prompt"');
  });
});
