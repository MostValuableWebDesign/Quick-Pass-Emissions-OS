"use client";

import {
  createContext,
  useActionState,
  useContext,
  useEffect,
  useId,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import type { ActionState } from "@/app/actions";
import { Button } from "@/components/ui/button";

const noEditorAnchors: string[] = [];

export const HourlyAutomationStatus = createContext<{
  enabled: boolean;
  nextCheck: string;
} | null>(null);

type ScheduleToggleInput = {
  label?: string;
  enabled: boolean;
  action: (state: ActionState, data: FormData) => Promise<ActionState>;
  fields: Record<string, string | number | readonly string[]>;
  disabled?: boolean;
  disabledReason?: string;
};
export function ScheduleToggle({
  title,
  label,
  enabled,
  action,
  fields,
  disabled = false,
  disabledReason,
  editButton,
}: ScheduleToggleInput & { title: string; editButton?: ReactNode }) {
  const [result, submit, pending] = useActionState(action, {});
  return (
    <>
      <form action={submit} className="schedule-toggle">
        {label && <span className="schedule-toggle-label">{label}</span>}
        {Object.entries(fields).flatMap(([name, value]) =>
          (Array.isArray(value) ? value : [value as string | number]).map(
            (item, index) => (
              <input
                key={`${name}-${index}`}
                type="hidden"
                name={name}
                value={String(item)}
              />
            ),
          ),
        )}
        <Button
          type="submit"
          variant="outline"
          role="switch"
          aria-label={label ?? `${title} schedule`}
          aria-checked={enabled}
          aria-busy={pending}
          disabled={pending || disabled}
          title={disabled ? disabledReason : undefined}
        >
          <span className="schedule-toggle-track" aria-hidden="true" />
          {enabled ? "On" : "Off"}
        </Button>
      </form>
      {editButton}
      {disabled && disabledReason && (
        <span className="schedule-toggle-feedback muted">{disabledReason}</span>
      )}
      {result.message && !pending && (
        <p
          role={result.ok ? "status" : "alert"}
          className={`schedule-toggle-feedback ${result.ok ? "success" : "error-text"}`}
        >
          {result.ok
            ? `${title} turned ${enabled ? "on" : "off"}.`
            : result.message}
        </p>
      )}
    </>
  );
}

export function ScheduleRow({
  title,
  description,
  cadence,
  next,
  status,
  last,
  links,
  toggle,
  editor,
  setupAction = false,
  editorLabel,
  hideStatus = false,
  hourlyControlled = false,
  nextUnavailable,
  anchorId,
  notice,
  statusDetails,
  editorAnchors = noEditorAnchors,
  nextFieldLabel = "Next run",
  configureLink,
}: {
  title: string;
  description: string;
  cadence?: string;
  next?: string | null;
  status: "Active" | "On" | "Off" | "Paused" | "Setup required";
  last?: string | null;
  links?: ReactNode;
  toggle?: ScheduleToggleInput;
  editor?: ReactNode;
  setupAction?: boolean;
  editorLabel?: string;
  hideStatus?: boolean;
  hourlyControlled?: boolean;
  nextUnavailable?: string;
  anchorId?: string;
  notice?: ReactNode;
  statusDetails?: ReactNode;
  editorAnchors?: string[];
  nextFieldLabel?: string;
  configureLink?: { href: string; label: string };
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const setup = status === "Setup required";
  const paused =
    toggle?.enabled === false || status === "Off" || status === "Paused";
  const hourlyStatus = useContext(HourlyAutomationStatus);
  const hourly = hourlyControlled ? hourlyStatus : null;
  const workspacePaused = hourly?.enabled === false && toggle?.enabled;
  useEffect(() => {
    if (!editorAnchors.length) return;
    function openBookmark() {
      if (editorAnchors.includes(window.location.hash.slice(1))) {
        setExpanded(true);
        requestAnimationFrame(() =>
          document
            .getElementById(window.location.hash.slice(1))
            ?.scrollIntoView(),
        );
      }
    }
    openBookmark();
    window.addEventListener("hashchange", openBookmark);
    return () => window.removeEventListener("hashchange", openBookmark);
  }, [editorAnchors]);
  const nextLabel = workspacePaused
    ? "Paused by Hourly automation"
    : paused
      ? toggle
        ? "Off"
        : (nextUnavailable ?? "Off")
      : (nextUnavailable ??
        hourly?.nextCheck ??
        next ??
        "Awaiting first check");
  const editButton = editor ? (
    <Button
      type="button"
      variant={setupAction ? "default" : "outline"}
      aria-expanded={expanded}
      aria-controls={`${id}-editor`}
      onClick={() => setExpanded((value) => !value)}
    >
      {editorLabel ?? (setupAction ? "Set up schedule" : "Configure")}
      <ChevronDown size={16} aria-hidden="true" />
    </Button>
  ) : configureLink ? (
    <Button variant={setupAction ? "default" : "outline"} asChild>
      <Link href={configureLink.href}>{configureLink.label}</Link>
    </Button>
  ) : null;
  return (
    <article
      className="schedule-row"
      id={anchorId}
      aria-labelledby={`${id}-title`}
    >
      <div className="schedule-row-main">
        <div className="schedule-name">
          <h3 id={`${id}-title`}>{title}</h3>
          <p>{description}</p>
          {links && <div className="schedule-links">{links}</div>}
        </div>
        <div className="schedule-row-field">
          <span className="schedule-field-label">Cadence</span>
          <span>{cadence ?? "—"}</span>
        </div>
        <div className="schedule-row-field">
          <span className="schedule-field-label">{nextFieldLabel}</span>
          <span
            className={paused || workspacePaused || !next ? "muted" : undefined}
          >
            {nextLabel}
          </span>
          {last && <small className="schedule-last-result">{last}</small>}
        </div>
        <div className="schedule-row-controls">
          <span className="schedule-field-label">Saved status</span>
          {toggle ? (
            <>
              <ScheduleToggle
                title={title}
                {...toggle}
                editButton={editButton}
              />
            </>
          ) : (
            <>
              {!hideStatus && (
                <span
                  className={`badge ${setup ? "amber" : paused ? "neutral" : "green"}`}
                >
                  {status}
                </span>
              )}
              {editButton}
            </>
          )}
          {toggle && setup && (
            <div className="schedule-status-details">
              <span className="badge amber">{status}</span>
            </div>
          )}
          {statusDetails && (
            <div className="schedule-status-details">{statusDetails}</div>
          )}
        </div>
      </div>
      {notice && <div className="schedule-row-note">{notice}</div>}
      {editor && (
        <div className="schedule-editor" id={`${id}-editor`} hidden={!expanded}>
          {editor}
        </div>
      )}
    </article>
  );
}
