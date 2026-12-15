"use client";

import { useState } from "react";
import type { PersonalSummaryView, PersonalWorkspaceData } from "@/modules/personal/types";
import "./summary.css";
import { fmtDate, fmtStamp } from "./shared";

type NarrativeDraft = {
  narrative: string;
  sourceFingerprint: string;
  expectedRevision: number;
};

async function requestNarrativeDraft(summaryId: string): Promise<NarrativeDraft> {
  let response: Response;
  try {
    response = await fetch("/api/personal/summary-narrative", {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ summaryId }),
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }
  let body: { draft?: Partial<NarrativeDraft>; error?: string } = {};
  try {
    body = await response.json();
  } catch {
    // Report a useful request error below when the response isn't JSON.
  }
  const draft = body.draft;
  if (
    !response.ok ||
    !draft ||
    typeof draft.narrative !== "string" ||
    typeof draft.sourceFingerprint !== "string" ||
    !/^[a-f0-9]{64}$/.test(draft.sourceFingerprint) ||
    typeof draft.expectedRevision !== "number" ||
    !Number.isInteger(draft.expectedRevision) ||
    draft.expectedRevision < 0
  )
    throw new Error(body.error || `The narrative request failed (${response.status}).`);
  return draft as NarrativeDraft;
}

export function addDays(d: string, n: number) {
  const [y, m, dd] = d.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, dd + n));
  return t.toISOString().slice(0, 10);
}

export function SummaryControls({
  data,
  busy,
  mutate,
  onGenerated,
}: {
  data: PersonalWorkspaceData;
  busy: boolean;
  mutate: (b: Record<string, unknown>, ok?: string) => Promise<PersonalWorkspaceData | null>;
  onGenerated: (next: PersonalWorkspaceData, s: string, e: string) => void;
}) {
  const [start, setStart] = useState(addDays(data.today, -13));
  const [end, setEnd] = useState(data.today);
  const [first, setFirst] = useState(data.schedule?.firstDate ?? data.today);
  const [enabled, setEnabled] = useState(data.schedule?.enabled ?? false);
  const [intervalDays, setIntervalDays] = useState(data.schedule?.intervalDays ?? 14);
  const [time, setTime] = useState(data.schedule?.time ?? "00:00");
  const invalid = !start || !end || start > end;
  const sched = data.schedule;
  const schedDirty =
    !sched ||
    sched.firstDate !== first ||
    sched.enabled !== enabled ||
    sched.intervalDays !== intervalDays ||
    sched.time !== time;

  return (
    <div className="pw-sum-controls">
      <form
        className="pw-panel"
        onSubmit={async (e) => {
          e.preventDefault();
          if (invalid) return;
          const next = await mutate(
            { op: "summary.generate", startDate: start, endDate: end },
            "Summary saved.",
          );
          if (next) onGenerated(next, start, end);
        }}
      >
        <p className="pw-panel-title">Generate a summary</p>
        <div className="pw-range">
          <label>
            <span>From</span>
            <input
              type="date"
              value={start}
              max={end}
              onChange={(e) => setStart(e.target.value)}
              required
            />
          </label>
          <label>
            <span>To</span>
            <input
              type="date"
              value={end}
              min={start}
              onChange={(e) => setEnd(e.target.value)}
              required
            />
          </label>
        </div>
        {invalid && <p className="pw-error-text">Start date must be on or before the end date.</p>}
        <button
          type="submit"
          className="pw-btn pw-btn-sm pw-btn-primary"
          disabled={busy || invalid}
        >
          Generate task summary
        </button>
        <p className="pw-hint">
          Dates use America/New_York. This saves task history; it does not use AI.
        </p>
        <p className="pw-hint">
          To add performance-review prose, open the saved summary and draft it on demand.
        </p>
      </form>

      <form
        className="pw-panel"
        onSubmit={async (e) => {
          e.preventDefault();
          await mutate(
            { op: "schedule.save", firstDate: first, enabled, intervalDays, time },
            "Schedule saved.",
          );
        }}
      >
        <p className="pw-panel-title">Automatic in-app summaries</p>
        <label className="pw-inline">
          <span>Repeat</span>
          <select
            value={intervalDays}
            onChange={(event) => setIntervalDays(Number(event.target.value))}
          >
            {[7, 14, 28].map((days) => (
              <option key={days} value={days}>
                Every {days} days
              </option>
            ))}
          </select>
        </label>
        <label className="pw-inline">
          <span>Run time (Eastern)</span>
          <input
            type="time"
            value={time}
            required
            onChange={(event) => setTime(event.target.value)}
          />
        </label>
        <label className="pw-inline">
          <span>First period starts</span>
          <input type="date" value={first} onChange={(e) => setFirst(e.target.value)} required />
        </label>
        <label className="pw-switch">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span>Generate automatically</span>
        </label>
        <button
          type="submit"
          className="pw-btn pw-btn-sm pw-btn-quiet"
          disabled={busy || !first || !schedDirty}
        >
          Save schedule
        </button>
        <div
          className={`pw-runner ${sched?.enabled && data.runner.healthy ? "is-ok" : "is-warn"}`}
          role="status"
        >
          {!sched ? (
            <span>No schedule saved yet. Manual generation works anytime.</span>
          ) : !sched.enabled ? (
            <span>
              Automatic summaries are off. Next period would start {fmtDate(sched.nextDate)}.
            </span>
          ) : data.runner.healthy ? (
            <span>
              Scheduler checked in {fmtStamp(data.runner.lastRunAt)}. Next summary due{" "}
              {sched.nextDueAt
                ? fmtStamp(sched.nextDueAt)
                : fmtDate(addDays(sched.nextDate, sched.intervalDays))}
              . This shows recent activity, not a guarantee.
            </span>
          ) : (
            <span>
              <strong>Automatic generation is inactive.</strong> It is waiting for the independent
              jobs runner
              {data.runner.lastRunAt
                ? ` (last seen ${fmtStamp(data.runner.lastRunAt)})`
                : ", which has not run yet"}
              . Manual generation still works.
            </span>
          )}
          {sched?.lastRunAt && <small>Last schedule check: {fmtStamp(sched.lastRunAt)}</small>}
        </div>
      </form>
    </div>
  );
}

export function SummaryDoc({
  summary,
  notify,
  busy,
  mutate,
}: {
  summary: PersonalSummaryView;
  notify: (t: "ok" | "err", s: string) => void;
  busy: boolean;
  mutate: (body: Record<string, unknown>, ok?: string) => Promise<PersonalWorkspaceData | null>;
}) {
  const s = summary.snapshot;
  const narrativeStale = Boolean(
    s.narrative && (s.narrativeStale || !s.narrativeSourceFingerprint),
  );
  const hasCurrentNarrative = Boolean(s.narrative && !narrativeStale);
  const [narrativeDraft, setNarrativeDraft] = useState("");
  const [narrativeSourceFingerprint, setNarrativeSourceFingerprint] = useState("");
  const [narrativeRevision, setNarrativeRevision] = useState(0);
  const [editingNarrative, setEditingNarrative] = useState(false);
  const [draftingNarrative, setDraftingNarrative] = useState(false);
  const [narrativeError, setNarrativeError] = useState("");

  const draftNarrative = async () => {
    setNarrativeError("");
    setDraftingNarrative(true);
    try {
      const draft = await requestNarrativeDraft(summary.id);
      setNarrativeDraft(draft.narrative);
      setNarrativeSourceFingerprint(draft.sourceFingerprint);
      setNarrativeRevision(draft.expectedRevision);
      setEditingNarrative(true);
    } catch (error) {
      setNarrativeError(
        error instanceof Error ? error.message : "The narrative draft could not be created.",
      );
    } finally {
      setDraftingNarrative(false);
    }
  };

  const editSavedNarrative = () => {
    if (!s.narrative || narrativeStale || !s.narrativeSourceFingerprint) return;
    setNarrativeDraft(s.narrative);
    setNarrativeSourceFingerprint(s.narrativeSourceFingerprint);
    setNarrativeRevision(s.narrativeRevision ?? 0);
    setNarrativeError("");
    setEditingNarrative(true);
  };

  const saveNarrative = async () => {
    if (!narrativeDraft.trim() || !narrativeSourceFingerprint) return;
    const next = await mutate(
      {
        op: "summary.narrative.save",
        summaryId: summary.id,
        text: narrativeDraft,
        sourceFingerprint: narrativeSourceFingerprint,
        expectedRevision: narrativeRevision,
      },
      "Performance-review narrative saved.",
    );
    if (next) {
      setEditingNarrative(false);
      setNarrativeDraft("");
      setNarrativeError("");
    }
  };

  const cancelNarrativeEdit = () => {
    setEditingNarrative(false);
    setNarrativeDraft("");
    setNarrativeSourceFingerprint("");
    setNarrativeError("");
  };

  const copy = async () => {
    if (!hasCurrentNarrative || !s.narrative) return;
    try {
      const content = `Performance review · ${fmtDate(summary.startDate)} – ${fmtDate(summary.endDate)}\n\n${s.narrative}`;
      await navigator.clipboard.writeText(content);
      notify("ok", "Summary copied.");
    } catch {
      notify("err", "Copy was blocked by the browser. Select the text and copy manually.");
    }
  };
  const print = () => {
    document.body.classList.add("pw-printing");
    const done = () => {
      document.body.classList.remove("pw-printing");
      window.removeEventListener("afterprint", done);
    };
    window.addEventListener("afterprint", done);
    window.print();
  };
  return (
    <article className="pw-editor">
      <div className="pw-toolbar">
        <span className="pw-stamp">Saved {fmtStamp(summary.createdAt)}</span>
        <div className="pw-toolbar-actions">
          <button
            type="button"
            className="pw-btn pw-btn-sm pw-btn-quiet"
            onClick={copy}
            disabled={!hasCurrentNarrative || busy || editingNarrative}
          >
            Copy text
          </button>
          <button
            type="button"
            className="pw-btn pw-btn-sm pw-btn-primary"
            onClick={print}
            disabled={!hasCurrentNarrative || busy || editingNarrative}
          >
            Print / PDF
          </button>
        </div>
      </div>
      <div className="pw-paper pw-summary-doc">
        <p className="pw-kicker">Personal summary · Quick Pass</p>
        <h2 className="pw-doc-title">
          {fmtDate(summary.startDate)} – {fmtDate(summary.endDate)}
        </h2>
        <section className="pw-performance-narrative" aria-labelledby="pw-narrative-title">
          <div className="pw-performance-narrative__heading">
            <div>
              <h3 id="pw-narrative-title">Performance review</h3>
              <p className="pw-hint">
                AI drafting uses your credits, reads only completed and in-progress task records,
                and runs only when requested. Nothing is saved until you approve it.
              </p>
            </div>
            <div className="pw-performance-narrative__buttons">
              <button
                type="button"
                className="pw-btn pw-btn-sm pw-btn-primary pw-narrative-trigger"
                onClick={() => void draftNarrative()}
                disabled={busy || draftingNarrative}
              >
                {draftingNarrative
                  ? "Drafting…"
                  : s.narrative
                    ? "Draft an update"
                    : "Draft narrative"}
              </button>
              {s.narrative && !narrativeStale && !editingNarrative && (
                <button
                  type="button"
                  className="pw-btn pw-btn-sm pw-btn-quiet pw-narrative-trigger"
                  onClick={editSavedNarrative}
                  disabled={busy || draftingNarrative}
                >
                  Edit saved text
                </button>
              )}
            </div>
          </div>
          {draftingNarrative && (
            <p className="pw-hint" role="status">
              Writing from the saved task history…
            </p>
          )}
          {narrativeError && (
            <p className="pw-error-text" role="alert">
              {narrativeError}
            </p>
          )}
          {s.narrative && !narrativeStale ? (
            <p className="pw-performance-narrative__saved">{s.narrative}</p>
          ) : narrativeStale ? (
            <p className="pw-performance-narrative__notice" role="status">
              The task details changed after this narrative was saved. Draft an update before
              copying or printing it.
            </p>
          ) : (
            <p className="pw-hint">
              Draft a concise first-person performance summary from this period&apos;s saved task
              history.
            </p>
          )}
          {editingNarrative && (
            <div className="pw-performance-narrative__editor">
              <label>
                <span>Review and edit before saving</span>
                <textarea
                  value={narrativeDraft}
                  onChange={(event) => setNarrativeDraft(event.currentTarget.value)}
                  maxLength={6000}
                  rows={7}
                  disabled={busy || draftingNarrative}
                />
              </label>
              <div className="pw-performance-narrative__actions">
                <button
                  type="button"
                  className="pw-btn pw-btn-sm pw-btn-primary"
                  onClick={() => void saveNarrative()}
                  disabled={busy || draftingNarrative || !narrativeDraft.trim()}
                >
                  Save narrative
                </button>
                <button
                  type="button"
                  className="pw-btn pw-btn-sm pw-btn-quiet"
                  onClick={cancelNarrativeEdit}
                  disabled={busy || draftingNarrative}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </article>
  );
}
