"use client";
import { useCallback, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { reportAction } from "@/app/gcaf-report-actions";
import type { View } from "@/modules/gcaf/retrieval/view";
import { listenForPanelRefresh } from "./panel-refresh-event";
import styles from "./station-reports.module.css";

const labels: Record<string, string> = {
  PERFORMANCE: "Performance",
  CERTIFICATES: "Certificate balance and orders",
  HISTORY: "VIR history",
  MANUAL: "Manual CSV",
};
const display = (s: string) => s.replaceAll("_", " ").toLowerCase();
const when = (s: string) =>
  new Date(s).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
type Panel =
  "performance" | "certificates" | "history" | "schedules" | "activity";
export function StationReports({
  data,
  mode,
}: {
  data: View | null;
  mode: Panel;
}) {
  const router = useRouter();
  const [pending, transition] = useTransition();
  const [message, setMessage] = useState("");
  const kind = mode === "certificates" ? "CERTIFICATES" : "PERFORMANCE";
  const refresh =
    data?.connected &&
    (mode === "performance" || (mode === "certificates" && data.designated));
  const send = useCallback(
    async (form: FormData) => {
      setMessage("");
      const ok = await reportAction(form).catch(() => false);
      setMessage(
        ok
          ? form.get("action") === "queue"
            ? "Request recorded. Check progress below."
            : "Station activity updated."
          : "Could not save. Check station access, report format and dates, then try again.",
      );
      router.refresh();
    },
    [router],
  );
  const reload = useCallback(async () => {
    if (!data || !refresh) return;
    const form = new FormData();
    form.set("action", "queue");
    form.set("station", data.stationId);
    form.set("kind", kind);
    await send(form);
  }, [data, kind, refresh, send]);
  useEffect(
    () => (refresh ? listenForPanelRefresh(window, reload) : undefined),
    [refresh, reload],
  );
  const running = data?.jobs.some((j) => j.active);
  useEffect(() => {
    if (!running || mode === "schedules") return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 6000);
    return () => clearInterval(timer);
  }, [running, router, mode]);
  if (!data)
    return (
      <p className="notice">
        Select an active registered station to see its reports.
      </p>
    );
  const submit = (form: FormData) => transition(() => send(form));
  const s = data.stationId;
  const metric = data.performance;
  const button = (
    action: string,
    title: string,
    extra: Record<string, string> = {},
  ) => (
    <form action={submit}>
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="station" value={s} />
      {Object.entries(extra).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <button className="button button-outline" disabled={pending}>
        {title}
      </button>
    </form>
  );
  const range = (
    <>
      <label>
        From
        <input
          name="start"
          type="date"
          defaultValue={data.start}
          required
          max={data.today}
        />
      </label>
      <label>
        Through
        <input
          name="end"
          type="date"
          defaultValue={data.end}
          required
          max={data.today}
        />
      </label>
    </>
  );
  return (
    <section
      className={styles.panel}
      data-pull-refresh-panels={refresh ? "" : undefined}
      aria-label="Station reports"
    >
      <div className="card card-body">
        <div className={styles.row}>
          <div>
            <p className="eyebrow">Isolated workspace · Synthetic data</p>
            <h2>
              {mode === "schedules"
                ? "Daily station checks"
                : mode === "activity"
                  ? "Station import activity"
                  : mode === "certificates"
                    ? "Certificate inventory"
                    : mode === "history"
                      ? "Inspection history"
                      : "Performance"}
            </h2>
          </div>
          {refresh && (
            <button
              className="button button-primary"
              onClick={() => transition(reload)}
              disabled={pending}
            >
              <RefreshCw size={16} />
              Refresh today
            </button>
          )}
        </div>
        <form className={styles.row} method="get" key={s}>
          <label>
            Reporting station
            <select name="stationId" defaultValue={s}>
              {data.stations.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </select>
          </label>
          {(mode === "performance" || mode === "history") && range}
          <button className="button button-outline">Apply</button>
        </form>
        {data.dateError && (
          <p role="alert">Invalid dates. Showing this month through today.</p>
        )}
        {message && <p role="status">{message}</p>}
        {mode !== "activity" && !data.connected && (
          <p>
            Automatic retrieval is unavailable.{" "}
            <Link href="/settings/gcaf">Check connection</Link>
          </p>
        )}
        {mode === "schedules" && (
          <>
            <p>
              At 8 AM Eastern, queue yesterday’s performance and the latest
              available certificate reading. Requires a running daily worker.
            </p>
            {["PERFORMANCE", ...(data.designated ? ["CERTIFICATES"] : [])].map(
              (k) => {
                const schedule = data.schedules.find((p) => p.kind === k);
                return (
                  <div key={k} className={styles.row}>
                    <div>
                      <strong>{labels[k]}</strong>
                      <p>
                        {schedule?.enabled
                          ? !schedule.stale
                            ? (schedule.status === "DEFERRED"
                                ? "Queue full. Retry "
                                : "Next check ") +
                              when(schedule.nextAt) +
                              " ET"
                            : "Authorization changed. Disable and enable to confirm."
                          : schedule?.status === "SUSPENDED"
                            ? "Suspended. Check connection and re-enable."
                            : "Off"}
                      </p>
                    </div>
                    {(schedule?.enabled || data.connected) &&
                      button(
                        schedule?.enabled ? "disable" : "enable",
                        schedule?.enabled ? "Disable" : "Enable",
                        { kind: k },
                      )}
                  </div>
                );
              },
            )}
          </>
        )}
        {(mode === "performance" || mode === "history") && (
          <>
            {metric ? (
              <>
                <div className={styles.metrics}>
                  <strong>
                    {metric.total}
                    <small>Accepted inspections</small>
                  </strong>
                  <strong>
                    {metric.passes} / {metric.fails}
                    <small>Pass / Fail</small>
                  </strong>
                  <strong>
                    {metric.selected.returning} of {metric.selected.vehicles}
                    <small>Returning vehicles</small>
                  </strong>
                </div>
                <p className="muted">
                  Accepted station reports only. Coverage may be partial.{" "}
                  {metric.excluded} close repeat visits excluded by the 30-day
                  rule.
                </p>
              </>
            ) : (
              <p>
                Report too large to calculate safely. Select an earlier end
                date.
              </p>
            )}
            {mode === "performance" && (
              <Link
                href={`/performance/history?stationId=${encodeURIComponent(s)}`}
              >
                Import or review VIR history
              </Link>
            )}
          </>
        )}
        {mode === "certificates" &&
          (data.certificates ? (
            <>
              <div className={styles.metrics}>
                <strong>
                  {data.certificates.balance}
                  <small>Available at {when(data.certificates.at)} ET</small>
                </strong>
              </div>
              <h3>Order history</h3>
              {data.certificates.orders?.map((o, i) => (
                <p key={i}>
                  {o.saleDate} · {o.quantity} certificates
                </p>
              ))}
            </>
          ) : (
            <p>
              {data.designated
                ? "No saved reading yet."
                : "Choose the designated certificate station."}
            </p>
          ))}
      </div>
      {mode === "history" && (
        <div className="card card-body">
          {data.connected && (
            <>
              <h3>Retrieve historical VIRs</h3>
              <form action={submit} className={styles.row}>
                <input type="hidden" name="station" value={s} />
                <input type="hidden" name="kind" value="HISTORY" />
                <input type="hidden" name="action" value="queue" />
                {range}
                <button disabled={pending} className="button button-primary">
                  Queue history
                </button>
              </form>
            </>
          )}
          <h3>Import a CSV</h3>
          {data.manualAccess ? (
            <>
              <p>
                Use a UTF-8 report up to 500 KB and 500 rows. Include Station
                ID, Inspection ID, Test Date, VIN and Result. Keep the original
                column headings.
              </p>
              <form action={submit} className={styles.row} key={s}>
                <input type="hidden" name="station" value={s} />
                <input type="hidden" name="action" value="preview" />
                <label>
                  Original CSV
                  <input type="file" required accept=".csv" name="file" />
                </label>
                {range}
                <label>
                  Reported rows (optional)
                  <input type="number" name="total" min="0" max="500" />
                </label>
                <label>
                  <span>
                    <input type="checkbox" name="ack" required /> I have
                    permission to import this station report.
                  </span>
                </label>
                <button className="button button-primary" disabled={pending}>
                  Preview CSV
                </button>
              </form>
            </>
          ) : (
            <p>
              Ask the operator to verify manual report authority for this
              station.
            </p>
          )}
        </div>
      )}
      {mode !== "schedules" && (
        <div className="card card-body">
          <div className={styles.row}>
            <h3>Recent station jobs</h3>
            <button
              className="button button-outline"
              onClick={() => router.refresh()}
            >
              Update status
            </button>
          </div>
          {data.jobs.length === 0 && <p>No station jobs recorded yet.</p>}
          {data.jobs.map((j) => (
            <article key={j.id} className={styles.job}>
              <div className={styles.row}>
                <strong>
                  {labels[j.kind]} · {j.start}
                  {j.start !== j.end ? " – " + j.end : ""}
                </strong>
                <span className="setup-pill setup-pill-info">
                  {display(j.state)}
                </span>
              </div>
              <p>
                {j.scheduled ? "Scheduled" : "Owner request"} ·{" "}
                {when(j.updated)} ET · {j.cursor} / {j.steps}{" "}
                {j.kind === "MANUAL" ? "batches" : "windows"}
              </p>
              {j.active && (
                <progress
                  max={j.steps}
                  value={j.cursor}
                  aria-label="Import progress"
                />
              )}
              {j.reason && (
                <p>
                  {display(j.reason)}
                  {j.state === "RETRY" &&
                    ` · Attempt ${j.attempt}, retry after ${when(j.readyAt)} ET`}
                </p>
              )}
              {j.state === "PREVIEW" && j.preview ? (
                <div>
                  <p>
                    {j.preview.parsed} parsed · {j.preview.total ?? "Unknown"}{" "}
                    reported · {j.preview.summary.candidates} new ·{" "}
                    {j.preview.summary.duplicates} duplicates ·{" "}
                    {j.preview.summary.issues.length} held
                  </p>
                  <p>
                    Approval imports eligible rows only. Existing evidence stays
                    unchanged.{" "}
                    {j.preview.parsed !== j.preview.total &&
                      "The source total is unverified."}
                  </p>
                </div>
              ) : (
                j.kind !== "CERTIFICATES" && (
                  <p>
                    {j.accepted} accepted · {j.duplicates} duplicates · {j.held}{" "}
                    held
                  </p>
                )
              )}
              {j.sources.length > 0 && (
                <details open={j.state === "PREVIEW"}>
                  <summary>Source reports and review</summary>
                  {j.sources.map((src) => (
                    <div key={src.page}>
                      <a
                        target="_blank"
                        rel="noreferrer"
                        href={`/api/gcaf-report?job=${encodeURIComponent(j.id)}&page=${src.page}`}
                      >
                        Original report {src.page + 1} · {src.rows} rows
                      </a>
                      {src.issues.map((issue) => (
                        <p key={issue.row}>
                          Row {issue.row} · {issue.date} · {issue.reason}
                          {issue.prior && (
                            <a
                              target="_blank"
                              rel="noreferrer"
                              href={`/api/gcaf-report?job=${encodeURIComponent(issue.prior.job)}&page=${issue.prior.page}`}
                            >
                              Compare with saved row {issue.prior.row}
                            </a>
                          )}
                        </p>
                      ))}
                    </div>
                  ))}
                </details>
              )}
              {j.mine && j.state === "PREVIEW" && (
                <div className={styles.row}>
                  {button("APPROVE", "Approve eligible rows", { job: j.id })}
                  {button("DECLINE", "Decline import", { job: j.id })}
                </div>
              )}
              {j.mine &&
                j.state === "REVIEW" &&
                button("RETRY", "Retry checkpoint", { job: j.id })}
              <details>
                <summary>Recent events</summary>
                {j.events.map((e) => (
                  <p key={e.id}>
                    {when(e.at)} ET · {display(e.state)} · {e.cursor}/{j.steps}{" "}
                    {e.reason && display(e.reason)}
                  </p>
                ))}
              </details>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
