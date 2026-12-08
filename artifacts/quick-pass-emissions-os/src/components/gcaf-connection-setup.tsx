"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Clock, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { CERTIFICATE_LIMITATION } from "@/modules/setup/catalog";
import {
  GCAF_STATUS_LABELS,
  type GcafSetupStatus,
  type GcafSetupView,
  GCAF_TEST_SCENARIOS,
  type GcafTestScenario,
} from "@/modules/gcaf/client-contract";
import {
  connectGcafStationAction,
  requestManualGcafSetupAction,
  resetEnvironmentGcafCredentialsAction,
  retryGcafImportAction,
  updateEnvironmentGcafCredentialsAction,
} from "@/app/gcaf-setup-actions";

const timestampFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

function formatTimestamp(iso: string | null) {
  if (!iso) return "Not checked yet";
  return timestampFormatter.format(new Date(iso));
}

function statusPillClass(status: GcafSetupStatus) {
  switch (status) {
    case "READY":
      return "setup-pill setup-pill-success";
    case "NEEDS_ATTENTION":
      return "setup-pill setup-pill-warn";
    case "VERIFYING":
    case "IMPORTING":
      return "setup-pill setup-pill-info";
    default:
      return "setup-pill";
  }
}

export function GcafConnectionSetup({
  initial,
  mode,
  backHref,
  continueAction,
}: {
  initial: GcafSetupView;
  mode: "onboarding" | "workspace";
  backHref?: string | null;
  continueAction?: () => Promise<void>;
}) {
  const router = useRouter();
  const [state, setState] = useState<GcafSetupView>(initial);
  const [phaseOverride, setPhaseOverride] = useState<GcafSetupStatus | null>(null);
  const [stationNumber, setStationNumber] = useState(initial.verified?.stationNumber ?? "");
  const [analyzer, setAnalyzer] = useState(initial.verified?.analyzer ?? "");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [providerKind, setProviderKind] = useState<"LIVE" | "TEST_PROVIDER">(
    initial.providerKind === "TEST_PROVIDER" && initial.previewTestProviderAvailable
      ? "TEST_PROVIDER"
      : "LIVE",
  );
  const [testScenario, setTestScenario] = useState<GcafeScenario>("success");
  const [requestNote, setRequestNote] = useState(initial.setupRequest?.note ?? "");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [retryingPart, setRetryingPart] = useState<"certificates" | "inspections" | null>(null);
  const [isContinuing, startContinue] = useTransition();

  const displayedStatus: GcafSetupStatus = phaseOverride ?? state.status;
  const displayedStatusLabel = GCAF_STATUS_LABELS[displayedStatus];

  async function handleConnect(event: React.FormEvent) {
    event.preventDefault();
    if (!state.station) return;
    setBusy(true);
    setFeedback(null);
    setPhaseOverride("VERIFYING");
    try {
      const result = await connectGcafStationAction({
        stationId: state.station.id,
        stationNumber,
        analyzer,
        username,
        password,
        providerKind,
        ...(providerKind === "TEST_PROVIDER" ? { testScenario } : {}),
      });
      if (result.state) setState(result.state);
      setPassword("");
      if (result.message) {
        setFeedback({ ok: result.ok, text: result.message });
      }
      router.refresh();
    } finally {
      setPhaseOverride(null);
      setBusy(false);
    }
  }

  async function handleEnvironmentCredentialsUpdate(event: React.FormEvent) {
    event.preventDefault();
    if (!state.station) return;
    setBusy(true);
    setFeedback(null);
    setPhaseOverride("VERIFYING");
    try {
      const result = await updateEnvironmentGcafCredentialsAction({
        stationId: state.station.id,
        username,
        password,
      });
      setPassword("");
      if (result.state) {
        setState(result.state);
      } else if (result.ok) {
        setState((current) => ({ ...current, hasCredentialOverride: true }));
      }
      if (result.message) setFeedback({ ok: result.ok, text: result.message });
      router.refresh();
    } catch {
      setPassword("");
      setFeedback({
        ok: false,
        text: "GCAF could not verify this login. The existing login was not changed.",
      });
    } finally {
      setPhaseOverride(null);
      setBusy(false);
    }
  }

  async function handleUseSharedEnvironmentCredentials() {
    if (!state.station) return;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await resetEnvironmentGcafCredentialsAction({
        stationId: state.station.id,
      });
      if (result.ok) {
        setState((current) => ({ ...current, hasCredentialOverride: false }));
      }
      if (result.message) setFeedback({ ok: result.ok, text: result.message });
      router.refresh();
    } catch {
      setFeedback({ ok: false, text: "The saved GCAF login could not be reset." });
    } finally {
      setBusy(false);
    }
  }

  async function handleRetry(part: "certificates" | "inspections") {
    if (!state.station) return;
    setBusy(true);
    setRetryingPart(part);
    setFeedback(null);
    setPhaseOverride("IMPORTING");
    try {
      const result = await retryGcafImportAction({
        stationId: state.station.id,
        part,
      });
      if (result.state) setState(result.state);
      if (result.message) {
        setFeedback({ ok: result.ok, text: result.message });
      }
      router.refresh();
    } finally {
      setPhaseOverride(null);
      setRetryingPart(null);
      setBusy(false);
    }
  }

  async function handleManualRequest(event: React.FormEvent) {
    event.preventDefault();
    if (!state.station) return;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await requestManualGcafSetupAction({
        stationId: state.station.id,
        note: requestNote,
      });
      if (result.state) setState(result.state);
      if (result.message) {
        setFeedback({ ok: result.ok, text: result.message });
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (!state.station) {
    return (
      <section className="setup-notice" role="status">
        <strong>No station found</strong>
        <p>Add your station details first, then return here to connect GCAF.</p>
      </section>
    );
  }

  return (
    <div className="gcaf-setup" data-testid="gcaf-connection-setup">
      <div
        className="card card-body"
        style={{
          display: "grid",
          gap: "0.75rem",
          marginBottom: "1rem",
        }}
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.5rem",
          }}
        >
          <div>
            <strong>{state.station.name}</strong>
            {state.station.address ? (
              <p className="muted" style={{ margin: "0.15rem 0 0" }}>
                {state.station.address}
              </p>
            ) : null}
          </div>
          <span
            className={statusPillClass(displayedStatus)}
            data-testid="gcaf-status-badge"
            role="status"
          >
            {displayedStatus === "VERIFYING" || displayedStatus === "IMPORTING" ? (
              <Loader2 size={14} aria-hidden="true" style={{ marginRight: "0.35rem" }} />
            ) : displayedStatus === "READY" ? (
              <CheckCircle2 size={14} aria-hidden="true" style={{ marginRight: "0.35rem" }} />
            ) : displayedStatus === "NEEDS_ATTENTION" ? (
              <AlertTriangle size={14} aria-hidden="true" style={{ marginRight: "0.35rem" }} />
            ) : (
              <Clock size={14} aria-hidden="true" style={{ marginRight: "0.35rem" }} />
            )}
            {displayedStatusLabel}
          </span>
        </div>

        <p className="muted" style={{ margin: 0 }}>
          Connecting GCAF brings your station’s <strong>certificate balance</strong> (for
          Certificates and low-stock alerts) and <strong>inspection data for Performance</strong>{" "}
          (test counts, inspector activity, and revenue estimates) into your workspace. All initial
          checks are read-only.
        </p>

        {state.lastError && displayedStatus === "NEEDS_ATTENTION" && (
          <div className="notice warning" role="alert" data-testid="gcaf-error-banner">
            <strong>{state.lastError}</strong>
            {state.nextAction && (
              <p style={{ margin: "0.35rem 0 0" }}>
                <strong>Next action:</strong> {state.nextAction}
              </p>
            )}
          </div>
        )}

        {feedback && !(state.lastError && displayedStatus === "NEEDS_ATTENTION") && (
          <div
            className={feedback.ok ? "setup-notice setup-notice-success" : "notice warning"}
            role="status"
            data-testid="gcaf-feedback"
          >
            {feedback.text}
          </div>
        )}
      </div>

      {mode === "workspace" &&
        state.canFinish &&
        (!state.isEnvironmentConnection || state.hasCredentialOverride) && (
          <section
            className="setup-notice setup-notice-success"
            role="status"
            aria-labelledby="gcaf-finish-setup-prompt-heading"
            data-testid="gcaf-finish-setup-prompt"
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "1rem",
              padding: "1rem",
              marginBottom: "1rem",
              borderWidth: "2px",
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", gap: "0.65rem" }}>
              <CheckCircle2 size={22} aria-hidden="true" />
              <div>
                <strong id="gcaf-finish-setup-prompt-heading">
                  GCAF is ready. Finish setup to return to the Dashboard.
                </strong>
                <p style={{ margin: "0.25rem 0 0" }}>
                  Your certificate and inspection data checks are complete.
                </p>
              </div>
            </div>
            <Link
              className="button"
              href="/dashboard"
              data-testid="gcaf-finish-setup-primary"
              style={{ minHeight: "48px", padding: "0.75rem 1.25rem", fontWeight: 700 }}
            >
              Finish setup
            </Link>
          </section>
        )}

      {state.verified && (
        <section
          className="card card-body"
          aria-labelledby="gcaf-verified-heading"
          data-testid="gcaf-verified-station"
          style={{ display: "grid", gap: "0.5rem", marginBottom: "1rem" }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <ShieldCheck size={18} aria-hidden="true" />
            <h2 id="gcaf-verified-heading" style={{ margin: 0, fontSize: "1rem" }}>
              Verified station
            </h2>
          </div>
          <dl
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: "0.5rem 1rem",
              margin: 0,
            }}
          >
            <div>
              <dt className="muted">Portal station</dt>
              <dd style={{ margin: 0, fontWeight: 600 }}>{state.verified.stationLabel}</dd>
            </div>
            <div>
              <dt className="muted">Station number</dt>
              <dd style={{ margin: 0, fontWeight: 600 }}>{state.verified.stationNumber}</dd>
            </div>
            <div>
              <dt className="muted">Analyzer</dt>
              <dd style={{ margin: 0, fontWeight: 600 }}>{state.verified.analyzer}</dd>
            </div>
            <div>
              <dt className="muted">Verified</dt>
              <dd style={{ margin: 0 }}>{formatTimestamp(state.verified.at)}</dd>
            </div>
          </dl>
        </section>
      )}

      {(!state.isEnvironmentConnection || state.hasCredentialOverride) && (
        <section
          className="card card-body"
          aria-labelledby="gcaf-imports-heading"
          data-testid="gcaf-initial-imports"
          style={{ display: "grid", gap: "0.75rem", marginBottom: "1rem" }}
        >
          <h2 id="gcaf-imports-heading" style={{ margin: 0, fontSize: "1rem" }}>
            {state.isEnvironmentConnection
              ? "Latest read-only data refresh"
              : "Initial read-only data checks"}
          </h2>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
              gap: "0.75rem",
            }}
          >
            <div
              className="card card-body"
              data-testid="gcaf-import-certificates"
              style={{ display: "grid", gap: "0.4rem" }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "0.5rem",
                }}
              >
                <strong>Certificate balance</strong>
                <span
                  className={
                    state.certificates.status === "SUCCEEDED"
                      ? "setup-pill setup-pill-success"
                      : state.certificates.status === "FAILED"
                        ? "setup-pill setup-pill-warn"
                        : "setup-pill"
                  }
                >
                  {state.certificates.status === "SUCCEEDED"
                    ? "Verified"
                    : state.certificates.status === "FAILED"
                      ? "Failed"
                      : state.certificates.status === "IMPORTING"
                        ? "Importing"
                        : "Waiting"}
                </span>
              </div>
              {state.certificates.status === "SUCCEEDED" ? (
                <p style={{ margin: 0 }}>
                  <strong>
                    {state.certificates.balance === 0
                      ? "0 certificates (verified zero)"
                      : `${state.certificates.balance} certificates`}
                  </strong>
                </p>
              ) : state.certificates.status === "FAILED" ? (
                <p className="muted" style={{ margin: 0 }}>
                  {state.certificates.error ?? "Certificate balance import did not complete."}
                </p>
              ) : (
                <p className="muted" style={{ margin: 0 }}>
                  Runs automatically after station verification.
                </p>
              )}
              <small className="muted">
                Checked: {formatTimestamp(state.certificates.checkedAt)}
              </small>
              {state.certificates.status !== "SUCCEEDED" && state.verified && (
                <div>
                  {state.certificates.nextAction && (
                    <p className="muted" style={{ margin: "0 0 0.4rem" }}>
                      {state.certificates.nextAction}
                    </p>
                  )}
                  <button
                    type="button"
                    className="button button-outline button-sm"
                    onClick={() => void handleRetry("certificates")}
                    disabled={busy}
                    data-testid="retry-certificate-import"
                  >
                    <RefreshCw size={14} aria-hidden="true" />{" "}
                    {retryingPart === "certificates"
                      ? "Retrying certificate balance…"
                      : "Retry certificate balance"}
                  </button>
                </div>
              )}
            </div>

            <div
              className="card card-body"
              data-testid="gcaf-import-inspections"
              style={{ display: "grid", gap: "0.4rem" }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "0.5rem",
                }}
              >
                <strong>Recent inspection period</strong>
                <span
                  className={
                    state.inspections.status === "SUCCEEDED"
                      ? "setup-pill setup-pill-success"
                      : state.inspections.status === "FAILED"
                        ? "setup-pill setup-pill-warn"
                        : "setup-pill"
                  }
                >
                  {state.inspections.status === "SUCCEEDED"
                    ? "Verified"
                    : state.inspections.status === "FAILED"
                      ? "Failed"
                      : state.inspections.status === "IMPORTING"
                        ? "Importing"
                        : "Waiting"}
                </span>
              </div>
              {state.inspections.status === "SUCCEEDED" ? (
                <p style={{ margin: 0 }}>
                  <strong>
                    {state.inspections.verifiedEmpty
                      ? "0 inspections (verified empty report)"
                      : `${state.inspections.totalCount} inspection${state.inspections.totalCount === 1 ? "" : "s"} imported`}
                  </strong>
                  {state.inspections.periodStart && state.inspections.periodEnd ? (
                    <span className="muted">
                      {" "}
                      ({state.inspections.periodStart} to {state.inspections.periodEnd})
                    </span>
                  ) : null}
                </p>
              ) : state.inspections.status === "FAILED" ? (
                <p className="muted" style={{ margin: 0 }}>
                  {state.inspections.error ?? "Recent inspection import did not complete."}
                </p>
              ) : (
                <p className="muted" style={{ margin: 0 }}>
                  Imports the last 30 days plus today so Performance has a complete retest lookback.
                </p>
              )}
              <small className="muted">
                Checked: {formatTimestamp(state.inspections.checkedAt)}
              </small>
              {state.inspections.status !== "SUCCEEDED" && state.verified && (
                <div>
                  {state.inspections.nextAction && (
                    <p className="muted" style={{ margin: "0 0 0.4rem" }}>
                      {state.inspections.nextAction}
                    </p>
                  )}
                  <button
                    type="button"
                    className="button button-outline button-sm"
                    onClick={() => void handleRetry("inspections")}
                    disabled={busy}
                    data-testid="retry-inspection-import"
                  >
                    <RefreshCw size={14} aria-hidden="true" />{" "}
                    {retryingPart === "inspections"
                      ? "Retrying inspection import…"
                      : "Retry inspection import"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {!state.isEnvironmentConnection && (
        <form
          onSubmit={(e) => void handleConnect(e)}
          className="card card-body"
          data-testid="gcaf-connect-form"
          style={{ display: "grid", gap: "0.75rem", marginBottom: "1rem" }}
        >
          <h2 style={{ margin: 0, fontSize: "1rem" }}>
            {state.verified ? "Reconnect or update GCAF credentials" : "Verify your GCAF station"}
          </h2>
          <p className="muted" style={{ margin: 0 }}>
            Credentials are encrypted for this station only and never shown again or written to
            logs.
          </p>

          {state.previewTestProviderAvailable && (
            <div className="form-grid">
              <div className="field">
                <label>
                  <span>Connection source (preview)</span>
                  <select
                    name="providerKind"
                    value={providerKind}
                    onChange={(e) =>
                      setProviderKind(e.target.value === "TEST_PROVIDER" ? "TEST_PROVIDER" : "LIVE")
                    }
                    data-testid="gcaf-provider-kind"
                  >
                    <option value="LIVE">Live GCAF portal (gadashboard.com)</option>
                    <option value="TEST_PROVIDER">Preview test provider</option>
                  </select>
                </label>
              </div>
              {providerKind === "TEST_PROVIDER" && (
                <div className="field">
                  <label>
                    <span>Test provider scenario</span>
                    <select
                      name="testScenario"
                      value={testScenario}
                      onChange={(e) => setTestScenario(e.target.value as GcafeScenario)}
                      data-testid="gcaf-test-scenario"
                    >
                      {GCAF_TEST_SCENARIOS.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </div>
          )}

          <div className="form-grid">
            <div className="field">
              <label>
                <span>GCAF state station number</span>
                <input
                  name="stationNumber"
                  value={stationNumber}
                  onChange={(e) => setStationNumber(e.target.value)}
                  placeholder="GA204810"
                  required
                  maxLength={40}
                  autoCapitalize="characters"
                  data-testid="gcaf-station-number"
                />
              </label>
            </div>
            <div className="field">
              <label>
                <span>Analyzer ID</span>
                <input
                  name="analyzer"
                  value={analyzer}
                  onChange={(e) => setAnalyzer(e.target.value)}
                  placeholder="HT220144"
                  required
                  maxLength={40}
                  autoCapitalize="characters"
                  data-testid="gcaf-analyzer"
                />
              </label>
            </div>
            <div className="field">
              <label>
                <span>GCAF portal username</span>
                <input
                  name="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  required
                  maxLength={160}
                  data-testid="gcaf-username"
                />
              </label>
            </div>
            <div className="field">
              <label>
                <span>GCAF portal password</span>
                <input
                  name="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                  maxLength={200}
                  data-testid="gcaf-password"
                />
              </label>
            </div>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "center" }}>
            <button
              type="submit"
              className="button"
              disabled={busy}
              data-testid="gcaf-verify-submit"
            >
              {busy && !retryingPart
                ? "Verifying station and importing…"
                : state.verified
                  ? "Re-verify and import"
                  : "Verify station and import data"}
            </button>
            <small className="muted">
              Verifies your station and analyzer before importing certificate balance and recent
              inspections.
            </small>
          </div>
        </form>
      )}

      {state.isEnvironmentConnection && state.station && (
        <form
          onSubmit={(e) => void handleEnvironmentCredentialsUpdate(e)}
          className="card card-body"
          data-testid="gcaf-environment-credentials-form"
          style={{ display: "grid", gap: "0.75rem", marginBottom: "1rem" }}
        >
          <h2 style={{ margin: 0, fontSize: "1rem" }}>Update GCAF username or password</h2>
          <p className="muted" style={{ margin: 0 }}>
            {state.hasCredentialOverride
              ? "An encrypted login is saved for this station. Enter the current GCAF username and password to replace it and refresh certificate and recent inspection data."
              : "Enter the current GCAF username and password if your portal login changed. After verification, the app saves a station-specific login and refreshes certificate and recent inspection data; it does not change shared environment credentials."}
          </p>
          <div className="form-grid">
            <div className="field">
              <label>
                <span>GCAF portal username</span>
                <input
                  name="environmentGcafUsername"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  required
                  maxLength={160}
                  data-testid="gcaf-environment-username"
                />
              </label>
            </div>
            <div className="field">
              <label>
                <span>GCAF portal password</span>
                <input
                  name="environmentGcafPassword"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                  maxLength={200}
                  data-testid="gcaf-environment-password"
                />
              </label>
            </div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "center" }}>
            <button
              type="submit"
              className="button"
              disabled={busy}
              data-testid="gcaf-environment-credentials-submit"
            >
              {busy ? "Verifying login and refreshing data…" : "Verify login and refresh data"}
            </button>
            {state.hasCredentialOverride && (
              <button
                type="button"
                className="button button-outline"
                onClick={() => void handleUseSharedEnvironmentCredentials()}
                disabled={busy}
                data-testid="gcaf-environment-use-shared-login"
              >
                Use shared environment login
              </button>
            )}
            <small className="muted">Your saved login stays unchanged if verification fails.</small>
          </div>
          {state.hasCredentialOverride && (
            <small className="muted">
              This removes the encrypted station-specific login and returns GCAF requests to the
              shared environment credentials.
            </small>
          )}
        </form>
      )}

      {state.additionalStations.length > 0 && (
        <section
          className="setup-notice"
          role="note"
          data-testid="gcaf-additional-stations-limit"
          style={{ marginBottom: "1rem" }}
        >
          <strong>One connected GCAF station per business</strong>
          <p style={{ margin: "0.35rem 0 0.5rem" }}>{CERTIFICATE_LIMITATION}</p>
          <ul style={{ margin: 0, paddingLeft: "1.25rem" }}>
            {state.additionalStations.map((s) => (
              <li key={s.id}>
                <strong>{s.name}</strong> —{" "}
                <span className="setup-pill" data-testid={`additional-station-status-${s.id}`}>
                  {s.status}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!state.isEnvironmentConnection && !state.canFinish && (
        <details
          className="card card-body"
          style={{ marginBottom: "1rem" }}
          open={Boolean(state.setupRequest)}
          data-testid="gcaf-manual-request"
        >
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>
            Need manual GCAF provisioning help? Save a setup request and return later
          </summary>
          <form
            onSubmit={(e) => void handleManualRequest(e)}
            style={{ display: "grid", gap: "0.6rem", marginTop: "0.75rem" }}
          >
            {state.setupRequest && (
              <p className="setup-notice" role="status">
                <strong>Setup request saved</strong> on{" "}
                {formatTimestamp(state.setupRequest.requestedAt)}. You can leave and return to this
                page once your credentials are ready.
              </p>
            )}
            <div className="field">
              <label>
                <span>Notes (optional)</span>
                <input
                  name="note"
                  value={requestNote}
                  onChange={(e) => setRequestNote(e.target.value)}
                  placeholder="For example: Waiting on station owner GCAF portal login"
                  maxLength={500}
                />
              </label>
            </div>
            <div>
              <button type="submit" className="button button-outline button-sm" disabled={busy}>
                Save setup request
              </button>
            </div>
          </form>
        </details>
      )}

      <div
        className="setup-actions"
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "0.75rem",
        }}
      >
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
          {backHref && (
            <Link className="button button-ghost" href={backHref}>
              Back
            </Link>
          )}
          <small className="muted">
            {mode === "onboarding"
              ? "Progress is saved automatically. You can leave and return to setup anytime."
              : "You can return to this page from Dashboard, Performance, Certificates, or Settings."}
          </small>
        </div>

        {mode === "onboarding" ? (
          <button
            type="button"
            className="button"
            disabled={!state.canFinish || busy || isContinuing}
            data-testid="gcaf-onboarding-continue"
            onClick={() => {
              if (!continueAction) return;
              startContinue(() => {
                void continueAction();
              });
            }}
          >
            {isContinuing ? "Continuing…" : "Save and continue"}
          </button>
        ) : (
          <button
            type="button"
            className="button"
            disabled={!state.canFinish || busy}
            data-testid="gcaf-finish-setup"
            onClick={() => router.push("/dashboard")}
          >
            Finish setup
          </button>
        )}
      </div>
    </div>
  );
}

type GcafeScenario = GcafTestScenario;
