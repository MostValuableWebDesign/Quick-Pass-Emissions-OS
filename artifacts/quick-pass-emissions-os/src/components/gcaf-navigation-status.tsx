"use client";

import { useEffect, useState } from "react";
import { gcafNavigationStatusAction } from "@/app/gcaf-setup-actions";

export function GcafNavigationStatus({
  initialStatus,
  isActive,
}: {
  initialStatus: boolean | null;
  isActive: boolean;
}) {
  const [connected, setConnected] = useState(initialStatus);
  const label =
    connected === null ? "Status unavailable" : connected ? "Connected" : "Not connected";
  const ariaLabel =
    connected === null
      ? "GCAF connection status unavailable"
      : connected
        ? "GCAF connected"
        : "GCAF not connected";

  useEffect(() => {
    if (!isActive) return;
    let alive = true;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const status = await gcafNavigationStatusAction();
        if (alive) setConnected(status);
      } catch {
        // Keep the last known display state if the status request is temporarily unavailable.
      } finally {
        inFlight = false;
      }
    };
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    void refresh();
    const interval = window.setInterval(refreshIfVisible, 60_000);
    window.addEventListener("focus", refreshIfVisible);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      alive = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshIfVisible);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [isActive]);

  return (
    <span
      className="nav-gcaf-status"
      role="status"
      aria-label={ariaLabel}
      data-testid="gcaf-navigation-status"
      data-connected={connected === null ? "unknown" : String(connected)}
    >
      <span className="nav-gcaf-status-dot" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
