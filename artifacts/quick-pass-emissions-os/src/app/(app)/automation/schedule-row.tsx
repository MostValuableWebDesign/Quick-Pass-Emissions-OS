"use client";

import {
  createContext,
  useActionState,
  useContext,
  useId,
  useState,
  type ReactNode,
} from "react";
import { ChevronDown } from "lucide-react";
import type { ActionState } from "@/app/actions";
import { Button } from "@/components/ui/button";

export const HourlyAutomationEnabled = createContext<boolean | null>(null);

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
  nextUnavailable,
  anchorId,
  notice,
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
  nextUnavailable?: string;
  anchorId?: string;
  notice?: ReactNode;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const setup = status === "Setup required";
  const paused = status === "Off" || status === "Paused";
  const workspacePaused =
    useContext(HourlyAutomationEnabled) === false && toggle?.enabled;
  const nextLabel = workspacePaused
    ? "Paused by Hourly automation"
    : paused
      ? status
      : (next ?? nextUnavailable ?? "—");
  const editButton = editor && (
    <Button
      type="button"
      variant={setupAction ? "default" : "outline"}
      aria-expanded={expanded}
      aria-controls={`${id}-editor`}
      onClick={() => setExpanded((value) => !value)}
    >
      {editorLabel ?? (setupAction ? "Set up schedule" : "Edit schedule")}
      <ChevronDown size={16} aria-hidden="true" />
    </Button>
  );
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
          <span className="schedule-field-label">Next run</span>
          <span
            className={paused || workspacePaused || !next ? "muted" : undefined}
          >
            {nextLabel}
          </span>
          {last && <small className="schedule-last-result">{last}</small>}
        </div>
        <div className="schedule-row-controls">
          {toggle ? (
            <>
              {setup && <span className="badge amber">{status}</span>}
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
