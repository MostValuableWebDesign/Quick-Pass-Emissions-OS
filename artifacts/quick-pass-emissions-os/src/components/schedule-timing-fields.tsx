"use client";

import { useState } from "react";
import { allDays, cadenceLabel, dayNames } from "@/modules/schedules/calendar";

export function ScheduleTimingFields({
  time: initialTime,
  days: initialDays,
  single,
  explanation,
}: {
  time: string;
  days: number[];
  single?: "weekday" | "weekdays";
  explanation?: string;
}) {
  const [time, setTime] = useState(initialTime);
  const [days, setDays] = useState(initialDays.length ? initialDays : allDays);
  return (
    <>
      <label className="field">
        <span>Run time (Eastern)</span>
        <input
          name="time"
          type="time"
          required
          value={time}
          onChange={(event) => setTime(event.target.value)}
        />
      </label>
      {single ? (
        <label className="field">
          <span>Weekday</span>
          <select
            name={single}
            value={days[0]}
            onChange={(event) => setDays([Number(event.target.value)])}
          >
            {dayNames.map((day, index) => (
              <option key={day} value={index + 1}>
                {day}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <fieldset>
          <legend>Days</legend>
          <input type="hidden" name="daysProvided" value="1" />
          {dayNames.map((day, index) => (
            <label key={day} className="check-row">
              <input
                type="checkbox"
                name="weekdays"
                value={index + 1}
                checked={days.includes(index + 1)}
                onChange={(event) =>
                  setDays(
                    days
                      .filter((value) => value !== index + 1)
                      .concat(event.target.checked ? [index + 1] : [])
                      .sort((a, b) => a - b),
                  )
                }
              />
              {day}
            </label>
          ))}
        </fieldset>
      )}
      <p aria-live="polite" className="muted">
        {time && days.length
          ? cadenceLabel(time, days) + "."
          : "Choose a time and at least one day."}{" "}
        {explanation}
      </p>
    </>
  );
}
