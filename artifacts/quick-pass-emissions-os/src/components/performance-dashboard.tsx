"use client";
import { formatTestPrice } from "@/modules/setup/catalog";

import "./performance-dashboard.css";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Pause, RefreshCw, RotateCcw, Save } from "lucide-react";
import type { DashboardData } from "@/modules/station/dashboard-types";
import { supportsTrendBackfill } from "@/modules/station/dashboard-types";
import { usePerformanceRefresh } from "./use-performance-refresh";
import type { DashboardLayout } from "./performance-dashboard-layout";
import { PerformanceBusyHours } from "./performance-dashboard-busy-hours";
import { PerformanceCommissionProgress } from "./performance-dashboard-commission-progress";
import { PerformanceTrend } from "./performance-dashboard-trend";
import { EmployeeTable } from "./performance-dashboard-employees";
import { PerformanceCalendar } from "./performance-calendar";
import {
  instant,
  longDate,
  num,
  usd,
  inspectionTime,
} from "./performance-dashboard-format";
import {
  PerformanceDashboardPanels,
  usePerformanceDashboardLayout,
} from "./performance-dashboard-panels";
import type { DashboardPanelId } from "./performance-dashboard-layout";
import { SourceRefreshIndicator } from "./source-refresh-indicator";
import { RepeatVehicleAnalysis } from "./repeat-vehicle-analysis";
import { listenForPanelRefresh } from "./panel-refresh-event";
import type { BusinessFeatures } from "@/modules/business-features/policy";
import {
  hasSavedStationReportData,
  shouldShowPerformanceConnectionGuidance,
} from "@/modules/station/dashboard-types";
import { PerformanceConnectionGuidance } from "./performance-connection-guidance";

export function PerformanceDashboard({
  initial,
  initialLayout,
  layoutAccountId,
  features,
  sourceConnected,
  canConfigure,
}: {
  initial: DashboardData;
  initialLayout: DashboardLayout | null;
  layoutAccountId: string;
  features: BusinessFeatures;
  sourceConnected: boolean;
  canConfigure: boolean;
}) {
  const [data, setData] = useState<DashboardData>(initial);
  const [visibleEmployeeRows, setVisibleEmployeeRows] = useState(
    initial.employees.filter(
      (employee) =>
        !initial.query.employee || employee.id === initial.query.employee,
    ).length,
  );
  const [historyMessage, setHistoryMessage] = useState<string | null>(null);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const dateTrigger = useRef<HTMLButtonElement>(null);
  const datePickerRef = useRef<HTMLDivElement>(null);
  const { start, end, trendDays, employee } = initial.query;
  const q = useMemo(
    () => ({ start, end, trendDays, employee }),
    [start, end, trendDays, employee],
  );
  const panelLayout = usePerformanceDashboardLayout(
    initialLayout,
    layoutAccountId,
  );
  const visibleLayout = panelLayout.layout.filter(
    (panel) =>
      (panel.id !== "employees" || features.payrollTracking) &&
      (panel.id !== "commission-progress" || features.commissions),
  );

  const {
    loading,
    message,
    sourceStatus,
    showSourceStatus,
    refresh,
    pause,
    phase,
    backfillActive,
    waitSeconds,
  } = usePerformanceRefresh(q, setData, sourceConnected);
  const showConnectionGuidance = shouldShowPerformanceConnectionGuidance(
    sourceConnected,
    data,
  );
  const showBackfillStatus =
    backfillActive ||
    phase === "paused" ||
    phase === "failed" ||
    phase === "stalled";

  useEffect(() => listenForPanelRefresh(window, refresh), [refresh]);

  // Extraction continues only while Performance is open, using one bounded request at a time.
  useEffect(() => {
    if (loading || !sourceConnected) return;
    const controller = new AbortController();
    void (async () => {
      try {
        while (!controller.signal.aborted) {
          const response = await fetch("/api/inspection-history", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ command: "DRAIN_REFRESH", query: q }),
            signal: controller.signal,
          });
          if (!response.ok) {
            setHistoryMessage(
              "VIR extraction paused. Saved report progress is retained; Refresh to resume.",
            );
            break;
          }
          const result = await response.json();
          if (controller.signal.aborted) break;
          if (result.batch?.state === "WAIT") {
            setHistoryMessage(
              "VIR extraction is waiting for the current batch. Saved data remains visible.",
            );
            await new Promise((resolve) =>
              setTimeout(
                resolve,
                Math.min(
                  30000,
                  Math.max(1000, Date.parse(result.batch.nextAt) - Date.now()),
                ),
              ),
            );
            continue;
          }
          if (result.batch?.state !== "PROGRESSED") {
            if (result.dashboard) setData(result.dashboard);
            setHistoryMessage(null);
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      } catch {
        if (!controller.signal.aborted)
          setHistoryMessage(
            "VIR extraction interrupted. Saved report progress is retained; Refresh to resume.",
          );
      }
    })();
    return () => controller.abort();
  }, [loading, q, sourceConnected]);

  useEffect(() => {
    if (!datePickerOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !datePickerRef.current?.contains(event.target)
      ) {
        setDatePickerOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () =>
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [datePickerOpen]);

  const s = data.summary;
  const single = q.start === q.end;
  const partial = s.coveredDays < s.expectedDays;
  const filtered = !!q.employee;
  const empName = data.employeeOptions.find((e) => e.id === q.employee)?.name;
  const pct = (n: number) => (s.cars ? `${(n / s.cars) * 100}%` : "0%");

  return (
    <div
      className="pd"
      aria-busy={loading}
      data-pull-refresh-panels={sourceConnected ? "" : undefined}
    >
      <header className="pd-head">
        <div>
          <div className="eyebrow">OWNER · STATION</div>
          <h1>Performance</h1>
          <div className="pd-sub">
            <span>
              {single
                ? longDate(q.start)
                : `${longDate(q.start)} to ${longDate(q.end)}`}
            </span>
            {empName && <span className="pd-chip ok">{empName}</span>}
            {loading && sourceConnected ? (
              <span className="pd-chip" role="status">
                <span className="pd-dot live" />
                Updating
              </span>
            ) : (sourceConnected || hasSavedStationReportData(data)) &&
              data.syncedAt ? (
              <span className="pd-chip">Synced {instant(data.syncedAt)}</span>
            ) : null}
            {!showConnectionGuidance && partial && (
              <span
                className="pd-chip warn"
                title={data.missingDates.join(", ")}
              >
                Partial: {s.coveredDays}/{s.expectedDays} days
              </span>
            )}
            {!showConnectionGuidance && data.staleDates.length > 0 && (
              <span className="pd-chip warn">
                {data.staleDates.length} stale
              </span>
            )}
            {!showConnectionGuidance && data.retestMissingDates.length > 0 && (
              <span
                className="pd-chip warn"
                title={data.retestMissingDates.join(", ")}
              >
                VIN history · {data.retestMissingDates.length} days pending
              </span>
            )}
          </div>
        </div>
      </header>

      <section
        className="pd-toolbar"
        aria-label="Performance controls"
        data-testid="performance-toolbar"
      >
        <div className="pd-toolbar-main">
          <form
            method="get"
            action="/performance"
            className="pd-employee-focus"
            aria-label="Employee filter"
            hidden={showConnectionGuidance}
          >
            <input type="hidden" name="start" value={q.start} />
            <input type="hidden" name="end" value={q.end} />
            <input type="hidden" name="trendDays" value={q.trendDays} />
            <label>
              <select
                name="employee"
                value={q.employee ?? ""}
                onChange={(e) => e.currentTarget.form?.requestSubmit()}
                data-testid="select-employee"
                aria-controls="performance-headline performance-panels"
                aria-label="Employee"
              >
                <option value="">All employees</option>
                {data.employeeOptions.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </label>
          </form>
          <div className="pd-toolbar-actions">
            <button
              type="button"
              className="button button-outline button-sm pd-save-layout-button"
              aria-label="Save panel layout"
              aria-describedby="save-panel-layout-tooltip"
              onClick={panelLayout.retrySave}
              disabled={panelLayout.saveStatus === "saving"}
              data-testid="button-save-panel-layout"
              hidden={showConnectionGuidance}
            >
              <Save size={15} aria-hidden="true" />
              <span
                className="pd-save-layout-tooltip"
                id="save-panel-layout-tooltip"
                role="tooltip"
              >
                Save your current panel layout.
              </span>
            </button>
            <div
              className="pd-date-picker"
              ref={datePickerRef}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setDatePickerOpen(false);
                  dateTrigger.current?.focus();
                }
              }}
            >
              <button
                type="button"
                ref={dateTrigger}
                className="button button-outline button-sm pd-date-trigger"
                aria-label="Reporting date range"
                aria-expanded={datePickerOpen}
                aria-controls="performance-date-popover"
                onClick={() => setDatePickerOpen((open) => !open)}
                data-testid="button-date-range"
              >
                <CalendarDays size={15} aria-hidden="true" />{" "}
                {q.start === q.end
                  ? longDate(q.start)
                  : `${longDate(q.start)} – ${longDate(q.end)}`}{" "}
                <span aria-hidden="true">⌄</span>
              </button>
              {datePickerOpen && (
                <div className="pd-date-popover" id="performance-date-popover">
                  <PerformanceCalendar
                    key={`${q.start}-${q.end}-${q.trendDays}`}
                    start={q.start}
                    end={q.end}
                    today={data.today}
                    period={q.trendDays}
                    employee={q.employee}
                  />
                </div>
              )}
            </div>
            <div className="pd-actions" hidden={!sourceConnected}>
              <div className="dashboard-refresh-wrap">
                <button
                  type="button"
                  className="button dashboard-refresh-button"
                  onClick={() => void refresh()}
                  disabled={loading || backfillActive}
                  data-testid="button-refresh"
                >
                  <RefreshCw
                    size={15}
                    aria-hidden="true"
                    className={
                      loading ? "dashboard-refresh-icon--busy" : undefined
                    }
                  />{" "}
                  {backfillActive
                    ? waitSeconds !== null
                      ? "Waiting for source…"
                      : "Retrieving history…"
                    : loading
                      ? "Refreshing…"
                      : phase === "paused"
                        ? "Resume refresh"
                        : "Refresh panels"}
                </button>
                {backfillActive && (
                  <button
                    type="button"
                    className="button button-outline button-sm"
                    onClick={pause}
                    disabled={phase === "pausing"}
                    data-testid="button-pause-refresh"
                  >
                    <Pause size={14} aria-hidden="true" />{" "}
                    {phase === "pausing" ? "Pausing…" : "Pause"}
                  </button>
                )}
              </div>
              <button
                type="button"
                className="button button-outline button-sm"
                onClick={panelLayout.reset}
                data-testid="button-reset-panel-layout"
              >
                <RotateCcw size={14} aria-hidden="true" /> Reset panels
              </button>
            </div>
          </div>
        </div>
        {((showSourceStatus && sourceConnected) ||
          panelLayout.showSaveStatus) && (
          <div
            className="pd-panel-layout-toolbar"
            data-testid="performance-action-status-row"
          >
            {panelLayout.showSaveStatus && (
              <>
                <div
                  className="pd-panel-layout-status"
                  role="status"
                  aria-live="polite"
                  data-testid="performance-layout-save-status"
                >
                  {panelLayout.saveStatus === "saving"
                    ? "Saving layout to your account…"
                    : panelLayout.saveStatus === "saved"
                      ? "Layout saved to your account"
                      : panelLayout.saveStatus === "error"
                        ? "Could not sync the layout to your account."
                        : "Layout changes save to your account automatically"}
                </div>
                {panelLayout.saveStatus === "error" && (
                  <button
                    type="button"
                    className="button button-outline button-sm"
                    onClick={panelLayout.retrySave}
                    data-testid="button-retry-panel-layout-save"
                  >
                    Retry save
                  </button>
                )}
              </>
            )}
            {showSourceStatus && sourceConnected && (
              <SourceRefreshIndicator
                status={sourceStatus}
                source="Georgia I/M"
              />
            )}
          </div>
        )}
        {sourceConnected && historyMessage && (
          <div className="pd-toolbar-feedback" role="status">
            {historyMessage}
          </div>
        )}
        {sourceConnected &&
          supportsTrendBackfill(q) &&
          data.backfill &&
          showBackfillStatus && (
            <div
              className="pd-backfill-status"
              role="status"
              data-testid="trend-backfill-progress"
            >
              {backfillActive && (
                <progress
                  max={data.backfill.totalDates}
                  value={data.backfill.totalDates - data.backfill.pendingDates}
                  aria-label="Historical trend retrieval progress"
                />
              )}
              <span>
                {phase === "pausing"
                  ? "Pausing after current batch"
                  : backfillActive && waitSeconds !== null
                    ? `Next batch in ${waitSeconds}s`
                    : backfillActive
                      ? "Retrieving history"
                      : phase === "paused"
                        ? "Paused · Refresh to resume"
                        : "Paused · Refresh to retry"}
              </span>
            </div>
          )}
      </section>

      {showConnectionGuidance && (
        <PerformanceConnectionGuidance canConfigure={canConfigure} />
      )}
      {!showConnectionGuidance && (message || data.error) && (
        <div className="notice warning" role="alert" style={{ margin: 0 }}>
          {message ?? data.error}
        </div>
      )}
      {!showConnectionGuidance && !!data.reportIssues?.length && (
        <div className="notice warning" role="status" style={{ margin: 0 }}>
          {data.reportIssues.map((issue) => (
            <div key={issue.date}>
              {longDate(issue.date)}: skipped {issue.rows} of{" "}
              {num(issue.sourceRows)} report{" "}
              {issue.sourceRows === 1 ? "row" : "rows"} (
              {[
                issue.vehicle
                  ? `${issue.vehicle} invalid or missing VIN`
                  : null,
                issue.inspector ? `${issue.inspector} missing inspector` : null,
                issue.outcome ? `${issue.outcome} missing result` : null,
              ]
                .filter(Boolean)
                .join(", ")}
              ).
            </div>
          ))}
          Skipped rows are excluded from counts and 30-day retest matching. A
          later repeat of an excluded VIN may be counted as paid.
        </div>
      )}
      {!showConnectionGuidance && !!data.vinReviewIssues?.length && (
        <div className="notice warning" role="status" style={{ margin: 0 }}>
          <p>
            VIN-uncertain inspections remain in physical-work totals, but are
            excluded from paid cars, estimated revenue, retest matching and
            commissions until an owner verifies each VIN against the saved
            station report.
          </p>
          {data.vinReviewIssues.map((issue) => (
            <div key={issue.date}>
              {longDate(issue.date)}: {num(issue.rows)}{" "}
              {issue.rows === 1 ? "inspection needs" : "inspections need"} VIN
              review.
            </div>
          ))}
          <Link href="/performance/history">
            Open Inspection history to review
          </Link>
        </div>
      )}

      <section
        className="pd-hero"
        id="performance-headline"
        aria-label="Headline numbers"
        hidden={showConnectionGuidance}
      >
        <div className="pd-today">
          <div className="lab" data-testid="text-headline-label">
            Cars tested
          </div>
          <strong className="pd-num" data-testid="text-cars">
            {num(s.cars)}
          </strong>
          {s.cars !== null ? (
            <>
              <div className="pd-split" aria-hidden>
                <span
                  style={{
                    width: pct(s.passed),
                    background: "var(--chart-green)",
                  }}
                />
                <span
                  style={{
                    width: pct(s.failed),
                    background: "var(--pd-amber)",
                  }}
                />
                <span
                  style={{
                    width: pct(s.aborted + s.other),
                    background: "var(--chart-neutral)",
                  }}
                />
              </div>
              <div className="pd-legend pd-num">
                <span>
                  <i style={{ background: "var(--chart-green)" }} />
                  Pass {s.passed}
                </span>
                <span>
                  <i style={{ background: "var(--pd-amber)" }} />
                  Fail {s.failed}
                </span>
                <span>
                  <i style={{ background: "var(--chart-neutral)" }} />
                  Abort {s.aborted}
                </span>
                {s.other > 0 && (
                  <span>
                    <i style={{ background: "var(--chart-neutral)" }} />
                    Other {s.other}
                  </span>
                )}
              </div>
            </>
          ) : (
            <small>
              {s.reportedTests != null
                ? `${num(s.reportedTests)} report rows loaded. ${
                    data.reportIssues?.length
                      ? "Paid totals pending report verification."
                      : "Paid car count pending 30-day retest history."
                  }`
                : loading
                  ? "Fetching selected counts..."
                  : "Selected counts not available yet."}
            </small>
          )}
        </div>
        <div className="pd-kpis pd-num">
          <div className="pd-kpi">
            <span className="lab">Retest count</span>
            <strong data-testid="text-retests">
              {s.cars === null ? "Pending" : num(s.freeRetests)}
            </strong>
            <small>Free VIN retests within 30 days</small>
          </div>
          <div className="pd-kpi accent">
            <span className="lab">Revenue (est.)</span>
            <strong data-testid="text-revenue">
              {usd(s.revenueCents, true)}
            </strong>
            <small>
              {formatTestPrice(data.testPriceCents ?? 2000)} per paid pass or
              fail · 30-day retests free
            </small>
          </div>
          <div
            className="pd-kpi"
            title="Median consecutive-test gap, paired separately for each employee and day. Free retests included; not measured inspection duration."
          >
            <span className="lab">Avg Test Time</span>
            <strong data-testid="text-inspection-interval">
              {inspectionTime(s.inspectionCadence.medianMinutes)}
            </strong>
            {s.inspectionCadence.coveredDays < s.expectedDays && (
              <small>
                Partial timing: {s.inspectionCadence.coveredDays}/
                {s.expectedDays} days fully timed
              </small>
            )}
          </div>
          {features.payrollTracking && (
            <div className="pd-kpi">
              <span className="lab">Staff pay (est.)</span>
              <strong data-testid="text-pay">{usd(s.payCents, true)}</strong>
              <small>
                Base {usd(s.baseCents, true)}
                {features.commissions
                  ? ` · Comm. ${usd(s.commissionCents, true)}`
                  : ""}
              </small>
            </div>
          )}
        </div>
      </section>

      <PerformanceDashboardPanels
        hidden={showConnectionGuidance}
        layout={visibleLayout}
        employeeRowCount={visibleEmployeeRows}
        onMove={(id, toIndex) => {
          const targetId = visibleLayout[toIndex]?.id;
          const fullIndex = targetId
            ? panelLayout.layout.findIndex((panel) => panel.id === targetId)
            : panelLayout.layout.length - 1;
          panelLayout.move(id, fullIndex);
        }}
        onResize={panelLayout.resize}
        onDrop={(id: DashboardPanelId, target: DashboardPanelId) => {
          const targetIndex = panelLayout.layout.findIndex(
            (panel) => panel.id === target,
          );
          panelLayout.move(id, targetIndex);
        }}
        afterPanel={(id) =>
          id === "trend" && data.repeatVehicleAnalysis ? (
            <RepeatVehicleAnalysis
              key={`${data.query.trendDays}:${data.repeatVehicleAnalysis.start}:${data.repeatVehicleAnalysis.end}:${data.query.employee ?? ""}`}
              report={data.repeatVehicleAnalysis}
              query={data.query}
              pendingDates={
                data.repeatVehicleAnalysis.retention?.coverage.missingPeriods
                  .length ?? 0
              }
              incompleteDates={
                data.repeatVehicleAnalysis.retention?.coverage.incompletePeriods
                  .length ?? 0
              }
            />
          ) : null
        }
        renderPanel={(id, controls) =>
          id === "trend" ? (
            <PerformanceTrend
              series={data.series}
              filtered={filtered}
              panelActions={controls}
              trendDays={q.trendDays}
              endDate={q.end}
              startDate={q.start}
              employeeName={empName}
            />
          ) : id === "busy-hours" ? (
            <PerformanceBusyHours
              data={data.busyHours}
              filtered={filtered}
              panelActions={controls}
            />
          ) : id === "commission-progress" ? (
            <PerformanceCommissionProgress
              key={`${q.start}:${q.end}:${q.employee ?? "station"}`}
              data={data.commissionProgress}
              selectedCommissionCents={s.commissionCents}
              filtered={filtered}
              panelActions={controls}
            />
          ) : (
            <EmployeeTable
              employees={data.employees}
              profiles={data.payPlan.profiles}
              overallCadence={s.inspectionCadence}
              selectedEmployeeId={q.employee}
              scopeLabel={empName ?? "All employees"}
              panelActions={controls}
              onVisibleRowsChange={setVisibleEmployeeRows}
              showCommissions={features.commissions}
            />
          )
        }
      />
    </div>
  );
}
