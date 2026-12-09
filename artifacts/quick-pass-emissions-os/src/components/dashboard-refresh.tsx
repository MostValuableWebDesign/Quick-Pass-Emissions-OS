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

export function dashboardPerformanceNoticeMessage(incomplete: boolean, error: string | null) {
  if (error)
    return `Performance panels are not showing all data because the source refresh failed: ${error} Saved data are unchanged.`;
  if (incomplete)
    return "Today’s Performance count or VIN history is incomplete; totals remain unavailable.";
  return null;
}

export function DashboardPerformanceNotice({
  incomplete,
  stale,
}: {
  incomplete: boolean;
  stale: boolean;
}) {
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const message = dashboardPerformanceNoticeMessage(incomplete, refreshError);

  useEffect(
    () =>
      listenForPerformanceRefreshResult(window, ({ error }) => {
        setRefreshError(error);
      }),
    [],
  );

  if (!message && !stale) return null;
  return (
    <div className="notice warning" role="status" data-testid="dashboard-performance-notice">
      {message}
      {stale && (
        <>
          {message ? " " : null}
          Today’s cached Performance data is stale.
        </>
      )}{" "}
      <Link href="/performance">Review Performance</Link>
    </div>
  );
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
          {error.includes("Unable to sign in to the station portal.") && (
            <>
              {" "}
              <span>
                Ask the app administrator to confirm the shared GCAF login, then verify it and
                refresh the station.
              </span>{" "}
              <Link href="/settings/gcaf">Review shared GCAF login</Link>
            </>
          )}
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
}: {
  today: string;
  canRefreshPerformance: boolean;
  canRefreshCertificates: boolean;
  /** False when the member has no access to the certificate station. */
  showCertificates?: boolean;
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
  }, [canRefreshPerformance, refreshPanels]);

  if (!hasRefreshableSource) return null;

  return (
    <div className="dashboard-refresh-wrap">
      <button
        type="button"
        className="button dashboard-refresh-button"
        onClick={() => void refreshPanels(true)}
        disabled={busy}
        aria-busy={busy}
        data-testid="button-dashboard-refresh"
      >
        <RefreshCw
          size={16}
          aria-hidden="true"
          className={busy ? "dashboard-refresh-icon--busy" : undefined}
        />
        {busy ? "Refreshing…" : "Refresh panels"}
      </button>
      <div className="dashboard-refresh-provenance" role="status" aria-live="polite">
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
