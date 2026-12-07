"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ActionForm } from "./action-form";
import { savePayrollPresence } from "@/app/phase2-actions";
import { formatMoney } from "@/modules/payroll/calculations";
import { presenceDay, type PresenceDay } from "@/modules/payroll/presence-calculations";

const money = (value: number | null) => (value === null ? "Pending" : formatMoney(value));
export function PayrollAttendance({
  employeeId,
  name,
  days,
  showCommissions = true,
}: {
  employeeId: string;
  name: string;
  days: PresenceDay[];
  showCommissions?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<{
    source: PresenceDay[];
    values: Record<string, PresenceDay>;
  }>({ source: days, values: {} });
  const router = useRouter();
  return (
    <details className="card-body" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{name} · Daily attendance &amp; pay</summary>
      {open && (
        <div className="table-scroll">
          <table aria-label={`${name} daily attendance and pay`}>
            <thead>
              <tr>
                <th>Day</th>
                <th>Presence</th>
                <th>Tests</th>
                <th>Base pay</th>
                {showCommissions && <th>Commission</th>}
                <th>Total</th>
                <th>Correction</th>
              </tr>
            </thead>
            <tbody>
              {days.map((original) => {
                const day =
                  (saved.source === days ? saved.values[original.date] : undefined) ?? original;
                return (
                  <tr key={day.date}>
                    <td>
                      {new Intl.DateTimeFormat("en-US", {
                        weekday: "short",
                        month: "short",
                        day: "numeric",
                        timeZone: "UTC",
                      }).format(new Date(`${day.date}T12:00:00Z`))}
                    </td>
                    <td>
                      {day.status === "CLOSED"
                        ? "Closed"
                        : day.status === "PRESENT"
                          ? "Present · full day"
                          : "Absent · no pay"}
                      <small>{day.source}</small>
                    </td>
                    <td>{day.tests}</td>
                    <td>{money(day.base)}</td>
                    {showCommissions && <td>{money(day.commission)}</td>}
                    <td>{money(showCommissions ? day.total : day.base)}</td>
                    <td>
                      <details>
                        <summary>Correct attendance</summary>
                        <ActionForm
                          action={async (previous, form) => {
                            const result = await savePayrollPresence(previous, form);
                            if (result.ok && "correction" in result && result.correction) {
                              const correction = result.correction;
                              setSaved((current) => ({
                                source: days,
                                values: {
                                  ...(current.source === days ? current.values : {}),
                                  [day.date]: presenceDay(
                                    day.date,
                                    { tests: day.tests, shopCars: day.shopCars },
                                    day.dailyRate,
                                    day.eligible,
                                    correction,
                                  ),
                                },
                              }));
                              // Do not hold the save button pending during the overview refresh.
                              window.setTimeout(() => router.refresh(), 0);
                            }
                            return result;
                          }}
                          submit="Save attendance"
                        >
                          <input type="hidden" name="employeeId" value={employeeId} />
                          <input type="hidden" name="date" value={day.date} />
                          <input type="hidden" name="expectedId" value={day.correctionId} />
                          <label>
                            Presence for {day.date}
                            <select
                              key={day.correctionId}
                              name="status"
                              defaultValue={day.source === "Recorded absence" ? "ABSENT" : "AUTO"}
                            >
                              <option value="AUTO">Use employee test activity</option>
                              <option value="ABSENT">Absent · no pay</option>
                            </select>
                          </label>
                          <label>
                            Reason
                            <input
                              name="reason"
                              required
                              maxLength={500}
                              placeholder="Why is this being corrected?"
                            />
                          </label>
                        </ActionForm>
                      </details>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}
