/** Serializable GCAF presentation types and labels shared with Client Components. */
export type GcafSetupStatus =
  "NOT_CONNECTED" | "VERIFYING" | "IMPORTING" | "READY" | "NEEDS_ATTENTION";

export const GCAF_STATUS_LABELS: Record<GcafSetupStatus, string> = {
  NOT_CONNECTED: "Not connected",
  VERIFYING: "Verifying station",
  IMPORTING: "Importing data",
  READY: "Ready",
  NEEDS_ATTENTION: "Setup needs attention",
};

export function isGcafAuthenticationFailure(message: string | null | undefined) {
  return /unable to sign in to the (?:station|GCAF) portal|shared (?:app )?GCAF login is not configured|shared GCAF login.*not configured/i.test(
    message ?? "",
  );
}

export type GcafImportStatus = "PENDING" | "IMPORTING" | "SUCCEEDED" | "FAILED";
export type GcafProviderKind = "LIVE" | "TEST_PROVIDER";

/** Safe display data only; never add provider credentials to this server/client contract. */
export type GcafSetupView = {
  previewTestProviderAvailable: boolean;
  isEnvironmentConnection: boolean;
  sharedLoginConfigured: boolean;
  hasVerifiedStation: boolean;
  station: {
    id: string;
    name: string;
    address: string;
    registeredNumber: boolean;
    certificatePortal: boolean;
    emissionsProgram: string | null;
  } | null;
  additionalStations: {
    id: string;
    name: string;
    status: "Setup incomplete";
  }[];
  status: GcafSetupStatus;
  statusLabel: string;
  providerKind: GcafProviderKind;
  verified: {
    at: string;
    stationNumber: string;
    stationLabel: string;
    analyzer: string;
  } | null;
  certificates: {
    status: GcafImportStatus;
    balance: number | null;
    checkedAt: string | null;
    error: string | null;
    nextAction: string | null;
  };
  inspections: {
    status: GcafImportStatus;
    periodStart: string | null;
    periodEnd: string | null;
    totalCount: number | null;
    verifiedEmpty: boolean;
    checkedAt: string | null;
    error: string | null;
    nextAction: string | null;
  };
  lastError: string | null;
  nextAction: string | null;
  setupRequest: {
    requestedAt: string;
    note: string;
  } | null;
  canFinish: boolean;
};

export const GCAF_TEST_SCENARIOS = [
  {
    value: "success",
    label: "Successful verification & sample data",
    detail: "Verifies station + analyzer, imports 42 certificates and sample inspections.",
  },
  {
    value: "empty_report",
    label: "Verified zero balance & empty report",
    detail: "Verifies station + analyzer, imports 0 certificates and a verified empty report.",
  },
  {
    value: "wrong_station",
    label: "Wrong station on GCAF account",
    detail: "Login succeeds, but the portal lists a different station than the one entered.",
  },
  {
    value: "failed_verification",
    label: "Invalid GCAF credentials",
    detail: "Portal login is rejected before any data import runs.",
  },
  {
    value: "failed_certificate_import",
    label: "Certificate balance import fails",
    detail: "Station verifies and inspections import, but certificate balance lookup fails.",
  },
  {
    value: "failed_inspection_import",
    label: "Inspection period import fails",
    detail: "Station verifies and certificate balance imports, but inspection report lookup fails.",
  },
  {
    value: "fail_cert_once",
    label: "Certificate import fails once, then succeeds on retry",
    detail: "First certificate check fails; retrying the failed part succeeds without duplicates.",
  },
  {
    value: "fail_insp_once",
    label: "Inspection import fails once, then succeeds on retry",
    detail: "First inspection import fails; retrying the failed part succeeds without duplicates.",
  },
] as const;

export type GcafTestScenario = (typeof GCAF_TEST_SCENARIOS)[number]["value"];
