"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  Activity,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  Pause,
} from "lucide-react";
import {
  readHourlyAutomationStatusAction,
  setHourlyAutomationAction,
} from "@/app/phase5-actions";
import {
  hourlyRunnerState,
  type HourlyRunnerSnapshot,
} from "@/modules/automation/hourly-runner-state";
import { summaryZoneLabel } from "@/modules/automation/hourly-timing";
import { HourlyAutomationStatus, ScheduleToggle } from "./schedule-row";

const setupUrl =
  "https://github.com/MostValuableWebDesign/Quick-Pass-Emissions-OS/blob/main/replit.md#hourly-trigger-setup";

function timePhrase(at: number, now: number, timeZone: string) {
  const calendar = new Intl.DateTimeFormat("en-US", {
    timeZone,
    dateStyle: "medium",
  });
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  })
    .format(at)
    .replace(/AM$/, "a.m.")
    .replace(/PM$/, "p.m.");
  const date = calendar.format(at);
  const zoned = `at ${time} ${summaryZoneLabel(timeZone)}`;
  return date === calendar.format(now) ? zoned : `on ${date} ${zoned}`;
}

export function HourlyAutomationControl({
  initial,
  children,
}: {
  initial: HourlyRunnerSnapshot;
  children: ReactNode;
}) {
  const [remote, setRemote] = useState(initial);
  const snapshot = remote.asOf > initial.asOf ? remote : initial;
  const [clock, setClock] = useState({ asOf: initial.asOf, now: initial.asOf });
  const now = clock.asOf === snapshot.asOf ? clock.now : snapshot.asOf;
  const state = hourlyRunnerState(snapshot, now);

  useEffect(() => {
    let disposed = false;
    let pending = false;
    const openedAt = performance.now();
    let lastPoll = openedAt;
    const current = hourlyRunnerState(snapshot);
    const boundary =
      current.kind === "scheduled"
        ? current.expected
        : current.kind === "checking"
          ? current.expiresAt
          : null;
    let crossedBoundary = false;
    async function refresh() {
      if (pending || document.visibilityState !== "visible") return;
      pending = true;
      lastPoll = performance.now();
      try {
        const result = await readHourlyAutomationStatusAction();
        if (!disposed) setRemote(result);
      } catch {
        // Keep the last confirmed state during a connection interruption.
      } finally {
        pending = false;
      }
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const elapsed = performance.now() - openedAt;
      const reading = snapshot.asOf + elapsed;
      setClock({ asOf: snapshot.asOf, now: reading });
      const reached =
        boundary !== null && reading >= boundary && !crossedBoundary;
      if (reached) crossedBoundary = true;
      const pollInterval =
        current.kind === "paused" ||
        (current.kind === "scheduled" && !crossedBoundary)
          ? Infinity
          : current.kind === "unverified"
            ? 30_000
            : 15_000;
      if (reached || performance.now() - lastPoll >= pollInterval)
        void refresh();
    }, 1000);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [snapshot]);

  const Icon =
    state.kind === "scheduled"
      ? CircleCheck
      : state.kind === "paused"
        ? Pause
        : state.kind === "checking"
          ? Activity
          : state.kind === "failed"
            ? CircleAlert
            : CircleHelp;
  return (
    <HourlyAutomationStatus.Provider
      value={{
        enabled: snapshot.enabled,
        nextCheck:
          state.kind === "scheduled"
            ? timePhrase(state.expected, now, snapshot.timeZone).replace(
                /^at /,
                "",
              )
            : state.kind === "checking"
              ? "Checking now…"
              : state.kind === "failed"
                ? "Last check failed"
                : state.kind === "waiting"
                  ? "Waiting for runner"
                  : "Runner not verified yet",
      }}
    >
      <>
        <section
          className="schedule-hourly"
          aria-labelledby="hourly-automation-title"
        >
          <div className="schedule-runner">
            <div className="schedule-runner-heading">
              <div>
                <h2 id="hourly-automation-title">Hourly automation</h2>
                <p>
                  Pause or resume maintenance, certification, and station
                  authorization alerts, plus dealership collections for this
                  workspace.
                </p>
              </div>
              <div className="schedule-runner-toggle">
                <span className="schedule-master-label">
                  Workspace master switch
                </span>
                <ScheduleToggle
                  title="Hourly automation"
                  enabled={snapshot.enabled}
                  action={setHourlyAutomationAction}
                  fields={{
                    enabled: String(!snapshot.enabled),
                    version: snapshot.version,
                  }}
                />
              </div>
            </div>
            <div
              className="schedule-runner-status"
              role="region"
              aria-label="Hourly runner status"
              data-state={state.kind}
            >
              <Icon size={18} aria-hidden="true" />
              <div>
                {state.kind === "paused" && (
                  <strong>Paused for this workspace.</strong>
                )}
                {state.kind === "unverified" && (
                  <>
                    <strong>Runner not verified yet.</strong>
                    <p>
                      This workspace is enabled and waiting for the hosting
                      trigger.
                    </p>
                    <a href={setupUrl}>Operator setup instructions</a>
                  </>
                )}
                {state.kind === "scheduled" && (
                  <strong>
                    Next check{" "}
                    {timePhrase(state.expected, now, snapshot.timeZone)} · in{" "}
                    {state.minutes} min
                  </strong>
                )}
                {state.kind === "waiting" && (
                  <strong>Waiting for runner.</strong>
                )}
                {state.kind === "checking" && <strong>Checking now…</strong>}
                {state.kind === "failed" && (
                  <>
                    <strong>
                      Last check failed{" "}
                      {timePhrase(state.at, now, snapshot.timeZone)}.
                    </strong>{" "}
                    <a href="/automation?activity=runs#automation-activity">
                      View job history
                    </a>
                  </>
                )}
                {snapshot.lastSuccess && (
                  <p>
                    Last successful check{" "}
                    {timePhrase(
                      snapshot.lastSuccess.completedAt,
                      now,
                      snapshot.timeZone,
                    )}
                    .
                  </p>
                )}
              </div>
            </div>
          </div>
        </section>
        {children}
      </>
    </HourlyAutomationStatus.Provider>
  );
}
