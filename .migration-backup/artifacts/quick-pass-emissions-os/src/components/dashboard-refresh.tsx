"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import {
  listenForPanelRefresh,
  listenForPerformanceRefreshResult,
  publishPerformanceRefreshResult,
} from "@/components/panel-refresh-event";
import { refreshCertificateBalanceAction } from "@/app/certificate-portal-actions";
import { getPerformanceDashboardAction } from "@/modules/station/dashboard-actions";
import { sourceRefreshLabel, type SourceRefreshStatus } from "@/lib/source-refresh";

export function dashboardPerformanceRefreshErrorMessage(error: string | null) {
  if (error) return `Performance panels could not refresh: ${error} Saved data are unchanged.`;
  return null;
}

export function DashboardPerformanceRefreshErrorContent({ error }: { error: string | null }) {
  const message = dashboardPerformanceRefreshErrorMessage(error);
  if (!message) return null;

  return (
    <div className="notice warning" role="status" data-testid="dashboard-performance-notice">
      {message} <Link href="/performance">Review Performance</Link>
    </div>
  );
}

export function DashboardPerformanceRefreshError() {
  const [refreshError, setRefreshError] = useState<string | null>(null);

  useEffect(
    () =>
      listenForPerformanceRefreshResult(window, ({ error }) => {
        setRefreshError(error);
      }),
    [],
  );

  return <DashboardPerformanceRefreshErrorContent error={refreshError} />;
}

export function PerformanceRefreshStatus({
  status,
  error,
}: {
  status: SourceRefreshStatus;
  error: string | null;
}) {
  return (
    <p data-source-status={status}>
      <strong>Performance panels:</strong> {sourceRefreshLabel(status, "Georgia I/M")}
      {error && (
        <>
          {" "}
          <span data-testid="dashboard-performance-error">{error}</span>
        </>
      )}
    </p>
  );
}

export function DashboardRefresh({
  today,
  canRefreshPerformance,
  canRefreshCertificates,
  showCertificates = true,
  gcafConnected = null,
  showGcafStatus = false,
}: {
  today: string;
  canRefreshPerformance: boolean;
  canRefreshCertificates: boolean;
  /** False when the member has no access to the certificate station. */
  showCertificates?: boolean;
  /** One shared connection state for all GCAF-backed Dashboard panels. */
  gcafConnected?: boolean | null;
  showGcafStatus?: boolean;
}) {
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);
  const [navigationPending, startTransition] = useTransition();
  const [performanceSourceStatus, setPerformanceSourceStatus] =
    useState<SourceRefreshStatus>("cached");
  const [certificateSourceStatus, setCertificateSourceStatus] =
    useState<SourceRefreshStatus>("cached");
  const [performanceError, setPerformanceError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const lastAutoSyncAt = useRef(0);
  const busy = refreshing || navigationPending;
  const hasRefreshableSource = canRefreshPerformance || canRefreshCertificates;

  const refreshPanels = useCallback(
    async (force: boolean) => {
      if (!canRefreshPerformance && !canRefreshCertificates) return;
      if (inFlight.current) return;
      inFlight.current = true;
      setRefreshing(true);
      if (canRefreshPerformance) {
        setPerformanceSourceStatus("checking");
        setPerformanceError(null);
        publishPerformanceRefreshResult(window, { status: "checking", error: null });
      }
      if (canRefreshCertificates && force) setCertificateSourceStatus("checking");

      const requests: Promise<void>[] = [];
      if (canRefreshPerformance) {
        requests.push(
          getPerformanceDashboardAction({ start: today, end: today, trendDays: 7 }, force)
            .then((result) => {
              const status = result.data?.sourceStatus ?? (result.ok ? "cached" : "failed");
              const error = result.data?.error ?? result.message ?? null;
              setPerformanceSourceStatus(status);
              setPerformanceError(error);
              publishPerformanceRefreshResult(window, { status, error });
            })
            .catch(() => {
              const error =
                "The refresh request did not finish. Check your connection and try again; saved counts are unchanged.";
              setPerformanceSourceStatus("failed");
              setPerformanceError(error);
              publishPerformanceRefreshResult(window, { status: "failed", error });
            }),
        );
      }
      // The global certificate banner already performs a cache-aware check on page visits.
      // Include certificate balance here only when the user explicitly requests a refresh.
      if (canRefreshCertificates && force) {
        requests.push(
          refreshCertificateBalanceAction(force)
            .then((result) => setCertificateSourceStatus(result.sourceStatus ?? "failed"))
            .catch(() => setCertificateSourceStatus("failed")),
        );
      }

      try {
        await Promise.all(requests);
      } finally {
        startTransition(() => router.refresh());
        inFlight.current = false;
        setRefreshing(false);
      }
    },
    [canRefreshCertificates, canRefreshPerformance, router, startTransition, today],
  );

  useEffect(() => {
    const stopListening = listenForPanelRefresh(window, () => refreshPanels(true));
    return stopListening;
  }, [refreshPanels]);

  useEffect(() => {
    if (!canRefreshPerformance) return;
    const syncVisibleDashboard = () => {
      if (document.visibilityState !== "visible") return;
      if (gcafConnected === false) return;
      const now = Date.now();
      if (now - lastAutoSyncAt.current < 15_000) return;
      lastAutoSyncAt.current = now;
      void refreshPanels(false);
    };
    syncVisibleDashboard();
    document.addEventListener("visibilitychange", syncVisibleDashboard);
    window.addEventListener("pageshow", syncVisibleDashboard);
    return () => {
      document.removeEventListener("visibilitychange", syncVisibleDashboard);
      window.removeEventListener("pageshow", syncVisibleDashboard);
    };
  }, [canRefreshPerformance, gcafConnected, refreshPanels]);

  if (!hasRefreshableSource && !showGcafStatus) return null;

  return (
    <div className="dashboard-refresh-wrap">
      {hasRefreshableSource && (
        <span
          className="dashboard-refresh-control"
          title={gcafConnected === false ? "Connect GCAF before refreshing panels." : undefined}
        >
          <button
            type="button"
            className="button dashboard-refresh-button"
            onClick={() => void refreshPanels(true)}
            disabled={busy || gcafConnected === false}
            aria-busy={busy}
            data-gcaf-disconnected={gcafConnected === false ? "true" : undefined}
            data-testid="button-dashboard-refresh"
          >
            <RefreshCw
              size={16}
              aria-hidden="true"
              className={busy ? "dashboard-refresh-icon--busy" : undefined}
            />
            {busy ? "Refreshing…" : "Refresh panels"}
          </button>
        </span>
      )}
      <div className="dashboard-refresh-provenance" role="status" aria-live="polite">
        {showGcafStatus && (
          <p data-testid="dashboard-gcaf-connection-status">
            <strong>GCAF connection:</strong>{" "}
            <span
              className="gcaf-connection-indicator"
              data-connected={gcafConnected === null ? "unknown" : String(gcafConnected)}
            >
              <span className="gcaf-connection-indicator-dot" aria-hidden="true" />
              <span>
                {gcafConnected === true
                  ? "Connected"
                  : gcafConnected === false
                    ? "Not Connected"
                    : "Status unavailable"}
              </span>
            </span>
            {gcafConnected === false && (
              <>
                {" "}
                <Link href="/settings/gcaf">Review shared GCAF login</Link>
              </>
            )}
          </p>
        )}
        {canRefreshPerformance && (
          <PerformanceRefreshStatus status={performanceSourceStatus} error={performanceError} />
        )}
        {showCertificates && (
          <p data-source-status={certificateSourceStatus}>
            <strong>Certificates remaining:</strong>{" "}
            {sourceRefreshLabel(certificateSourceStatus, "Georgia Dashboard")}
          </p>
        )}
      </div>
    </div>
  );
}
