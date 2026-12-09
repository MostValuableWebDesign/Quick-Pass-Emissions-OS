"use client";

import { useState } from "react";
import { ActionForm } from "./action-form";
import { ScheduleTimingFields } from "./schedule-timing-fields";
import { saveWorkspaceScheduleAction } from "@/app/workspace-schedule-actions";
import { localTimeLabel } from "@/modules/schedules/calendar";
import type { EditableKind } from "@/modules/schedules/workspace";

export function WorkspaceScheduleForm({
  kind,
  enabled,
  time,
  weekdays,
  intervalMinutes,
  businessDay,
  version,
  explanation,
}: {
  kind: EditableKind;
  enabled: boolean;
  time: string;
  weekdays: number[];
  intervalMinutes: number;
  businessDay: number;
  version: number;
  explanation: string;
}) {
  const [interval, setInterval] = useState(intervalMinutes);
  const [day, setDay] = useState(businessDay);
  const [invoiceTime, setInvoiceTime] = useState(time);
  return (
    <ActionForm action={saveWorkspaceScheduleAction} submit="Save schedule">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="version" value={version} />
      <label className="field">
        <span>Schedule status</span>
        <select name="enabled" defaultValue={String(enabled)}>
          <option value="true">Active</option>
          <option value="false">Paused</option>
        </select>
      </label>
      {kind === "REMINDERS" ? (
        <>
          <input type="hidden" name="time" value={time} />
          <input type="hidden" name="weekdays" value="1" />
          <label className="field">
            <span>Check frequency</span>
            <select
              name="intervalMinutes"
              value={interval}
              onChange={(event) => setInterval(Number(event.target.value))}
            >
              {[
                [15, "Every 15 minutes"],
                [30, "Every 30 minutes"],
                [60, "Hourly"],
                [120, "Every 2 hours"],
                [240, "Every 4 hours"],
                [1440, "Daily"],
              ].map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <p aria-live="polite" className="muted">
            {interval === 1440 ? "Checks daily" : `Checks every ${interval} minutes`}. {explanation}
          </p>
        </>
      ) : kind === "INVOICES" ? (
        <>
          <input type="hidden" name="weekdays" value="1" />
          <label className="field">
            <span>Monthly draft rule</span>
            <select
              name="businessDay"
              value={day}
              onChange={(event) => setDay(Number(event.target.value))}
            >
              <option value="1">First non-holiday weekday</option>
              <option value="5">Fifth non-holiday weekday</option>
              <option value="10">Tenth non-holiday weekday</option>
            </select>
          </label>
          <label className="field">
            <span>Run time (Eastern)</span>
            <input
              type="time"
              name="time"
              required
              value={invoiceTime}
              onChange={(event) => setInvoiceTime(event.target.value)}
            />
          </label>
          <p aria-live="polite" className="muted">
            Monthly on the {day === 1 ? "first" : day === 5 ? "fifth" : "tenth"} non-holiday weekday
            {invoiceTime && ` at ${localTimeLabel(invoiceTime)} Eastern`}. {explanation}
          </p>
        </>
      ) : (
        <ScheduleTimingFields
          time={time}
          days={weekdays}
          single={kind === "STAFFING" ? undefined : "weekdays"}
          explanation={explanation}
        />
      )}
      <p className="muted">
        Saving replaces the next target. Pausing stops future runs and keeps existing results.
      </p>
    </ActionForm>
  );
}
