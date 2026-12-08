import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GcafSetupView } from "../src/modules/gcaf/client-contract";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/app/gcaf-setup-actions", () => ({
  connectGcafStationAction: vi.fn(),
  requestManualGcafSetupAction: vi.fn(),
  resetEnvironmentGcafCredentialsAction: vi.fn(),
  retryGcafImportAction: vi.fn(),
  updateEnvironmentGcafCredentialsAction: vi.fn(),
}));

import { GcafConnectionSetup } from "../src/components/gcaf-connection-setup";

function environmentState(hasCredentialOverride: boolean): GcafSetupView {
  return {
    previewTestProviderAvailable: true,
    isEnvironmentConnection: true,
    hasCredentialOverride,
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
  it("offers blank username and password fields without exposing test-provider controls", () => {
    const html = renderToStaticMarkup(
      createElement(GcafConnectionSetup, {
        initial: environmentState(false),
        mode: "workspace",
      }),
    );

    expect(html).toContain('data-testid="gcaf-environment-credentials-form"');
    expect(html).toContain('data-testid="gcaf-environment-username"');
    expect(html).toContain('data-testid="gcaf-environment-password"');
    expect(html).toContain('data-testid="gcaf-environment-credentials-submit"');
    expect(html).toContain("Verify login and refresh data");
    expect(html).toContain("refreshes certificate and recent inspection data");
    expect(html).toContain("Your saved login stays unchanged if verification fails.");
    expect(html).not.toContain('data-testid="gcaf-finish-setup-prompt"');
    expect(html).not.toContain('data-testid="gcaf-connect-form"');
    expect(html).not.toContain('data-testid="gcaf-provider-kind"');
    expect(html).not.toContain("station-password-fixture");
  });

  it("shows a safe notice when a station-specific override is active", () => {
    const html = renderToStaticMarkup(
      createElement(GcafConnectionSetup, {
        initial: environmentState(true),
        mode: "workspace",
      }),
    );

    expect(html).toContain("An encrypted login is saved for this station.");
    expect(html).toContain('data-testid="gcaf-environment-use-shared-login"');
    expect(html).toContain('data-testid="gcaf-initial-imports"');
    expect(html).toContain("Latest read-only data refresh");
    expect(html).toContain("42 certificates");
    expect(html).toContain("5 inspections imported");
    expect(html).toContain('data-testid="gcaf-finish-setup-prompt"');
    expect(html).toContain("GCAF is ready. Finish setup to return to the Dashboard.");
    expect(html).toContain('data-testid="gcaf-finish-setup-primary"');
    expect(html).not.toContain("station-login-fixture");
  });

  it("keeps the finish action hidden until required imports are complete", () => {
    const incompleteState = environmentState(true);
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
