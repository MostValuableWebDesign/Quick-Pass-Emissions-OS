"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { PendingVinCommissionAdjustment } from "@/modules/payroll/vin-commission-adjustments";
import type {
  ApprovedVinCommissionAdjustment,
  AwaitingPayrollEntry,
} from "@/modules/payroll/vin-commission-adjustment-ledger";

function money(cents: number | null) {
  if (cents === null) return "Unavailable";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

function eastern(value: string) {
  return new Date(value).toLocaleString("en-US", {
    timeZone: "America/New_York",
  });
}

export function PayrollVinCommissionAdjustments({
  items,
  approvedAdjustments,
  awaitingPayrollEntry,
}: {
  items: PendingVinCommissionAdjustment[];
  approvedAdjustments: ApprovedVinCommissionAdjustment[];
  awaitingPayrollEntry: AwaitingPayrollEntry[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  async function approve(
    event: FormEvent<HTMLFormElement>,
    item: PendingVinCommissionAdjustment,
  ) {
    event.preventDefault();
    if (item.unavailableReason) return;
    const form = event.currentTarget;
    const formData = new FormData(form);
    setBusy(item.payrollLineId);
    setMessage("");
    try {
      const response = await fetch("/api/payroll/vin-commission-adjustments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "APPROVE",
          payrollLineId: item.payrollLineId,
          sourceDigest: item.sourceDigest,
          reason: formData.get("reason"),
        }),
      });
      const result = await response.json();
      if (!response.ok || result.error)
        throw new Error(
          result.error || "Refresh and review the adjustment again.",
        );
      setMessage(
        result.duplicate
          ? "This adjustment was already approved; no duplicate was recorded."
          : "The separate commission adjustment was approved. The original payroll record was not changed.",
      );
      router.refresh();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "The adjustment could not be approved. Refresh and try again.",
      );
    } finally {
      setBusy("");
    }
  }

  async function mutate(
    event: FormEvent<HTMLFormElement>,
    payload: Record<string, string>,
    successMessage: string,
  ) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    setBusy(payload.adjustmentId || payload.reversalId || "action");
    setMessage("");
    try {
      const response = await fetch("/api/payroll/vin-commission-adjustments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, ...Object.fromEntries(formData) }),
      });
      const result = await response.json();
      if (!response.ok || result.error)
        throw new Error(result.error || "Refresh and try again.");
      setMessage(
        result.duplicate
          ? "This action was already recorded. No duplicate was added."
          : successMessage,
      );
      router.refresh();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "The action could not be saved.",
      );
    } finally {
      setBusy("");
    }
  }

  async function exportSelected() {
    if (!selectedIds.length) return;
    setBusy("export");
    setMessage("");
    try {
      const response = await fetch(
        "/api/payroll/vin-commission-adjustments/export",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ adjustmentIds: selectedIds }),
        },
      );
      if (!response.ok)
        throw new Error(
          (await response.text()) || "The export could not be created.",
        );
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "vin-commission-adjustments.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      setMessage(
        "CSV exported. Exporting does not change any adjustment status.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "The export could not be created.",
      );
    } finally {
      setBusy("");
    }
  }

  function toggleSelected(id: string) {
    setSelectedIds((current) =>
      current.includes(id)
        ? current.filter((selected) => selected !== id)
        : [...current, id],
    );
  }

  const includedInPayroll = approvedAdjustments.filter(
    (item) => item.status === "INCLUDED_IN_PAYROLL",
  );
  const reversedBeforePayroll = approvedAdjustments.filter(
    (item) => item.status === "REVERSED_BEFORE_PAYROLL",
  );

  return (
    <section
      className="card card-body"
      aria-labelledby="vin-commission-adjustments-title"
    >
      <h2 id="vin-commission-adjustments-title">VIN commission adjustments</h2>
      <p className="muted">
        Open-period estimates remain live. A later verified VIN can change an
        estimate for an approved period, but the saved payroll and any paid
        record stay unchanged. Owners review each adjustment, export selected
        entries, then record which approved payroll run included them. This app
        cannot independently confirm payment.
      </p>
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      <h3>Adjustments awaiting approval</h3>
      {!items.length ? (
        <p>No verified VIN changes currently need owner approval.</p>
      ) : (
        <div className="table-scroll">
          <table aria-label="VIN commission adjustments awaiting approval">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Original pay period</th>
                <th>Original commission</th>
                <th>Revised estimate</th>
                <th>Difference from original</th>
                <th>Adjustment amount</th>
                <th>Reason and approval</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={`${item.payrollLineId}:${item.sourceDigest}`}>
                  <td>{item.employeeName}</td>
                  <td>
                    {item.periodLabel}
                    <br />
                    {item.startDate}–{item.endDate}
                  </td>
                  <td>{money(item.originalCommissionCents)}</td>
                  <td>{money(item.revisedEstimateCents)}</td>
                  <td>{money(item.differenceFromOriginalCents)}</td>
                  <td>{money(item.pendingAdjustmentCents)}</td>
                  <td>
                    {item.unavailableReason ? (
                      <span className="muted">{item.unavailableReason}</span>
                    ) : (
                      <form
                        onSubmit={(event) => void approve(event, item)}
                        aria-label={`Approve commission adjustment for ${item.employeeName}`}
                      >
                        <label>
                          Reason
                          <textarea
                            name="reason"
                            rows={2}
                            maxLength={1000}
                            required
                          />
                        </label>
                        <button
                          className="button button-primary button-sm"
                          disabled={Boolean(busy)}
                        >
                          Approve adjustment
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3>Approved adjustments awaiting payroll entry</h3>
      {!awaitingPayrollEntry.length ? (
        <p>No approved adjustments are waiting for payroll entry.</p>
      ) : (
        <>
          <p className="muted">
            Select the entries you want in the CSV. Repeating an export does not
            change status.
          </p>
          <button
            className="button button-outline"
            type="button"
            disabled={!selectedIds.length || Boolean(busy)}
            onClick={() => void exportSelected()}
          >
            Export selected CSV ({selectedIds.length})
          </button>
          <div className="table-scroll">
            <table aria-label="Approved adjustments awaiting payroll entry">
              <thead>
                <tr>
                  <th>Select</th>
                  <th>Adjustment ID</th>
                  <th>Employee and original pay period</th>
                  <th>Amount</th>
                  <th>Reason</th>
                  <th>Payroll entry</th>
                  <th>Correction</th>
                </tr>
              </thead>
              <tbody>
                {awaitingPayrollEntry.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <label>
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(entry.id)}
                          onChange={() => toggleSelected(entry.id)}
                          aria-label={`Select adjustment ${entry.id} for ${entry.employeeName}`}
                        />{" "}
                        Select
                      </label>
                    </td>
                    <td>
                      <code>{entry.id}</code>
                      {entry.kind === "REVERSAL_CORRECTION" && (
                        <p className="muted">
                          Reverses <code>{entry.originalAdjustmentId}</code>
                        </p>
                      )}
                    </td>
                    <td>
                      {entry.employeeName}
                      <br />
                      {entry.originalPeriodLabel}
                    </td>
                    <td>{money(entry.amountCents)}</td>
                    <td>{entry.reason}</td>
                    <td>
                      {entry.eligiblePayrollRuns.length ? (
                        <form
                          onSubmit={(event) =>
                            void mutate(
                              event,
                              entry.kind === "REVERSAL_CORRECTION"
                                ? {
                                    action: "INCLUDE_CORRECTION",
                                    reversalId: entry.id,
                                  }
                                : {
                                    action: "INCLUDE",
                                    adjustmentId: entry.id,
                                  },
                              "Included in payroll. This records the run and time; it does not verify payment or alter the payroll snapshot.",
                            )
                          }
                          aria-label={`Record payroll entry for ${entry.employeeName}`}
                        >
                          <label>
                            Approved payroll run
                            <select
                              name="payrollDraftId"
                              required
                              defaultValue=""
                              aria-label={`Payroll run for ${entry.employeeName} adjustment ${entry.id}`}
                            >
                              <option value="" disabled>
                                Choose a payroll run
                              </option>
                              {entry.eligiblePayrollRuns.map((run) => (
                                <option
                                  key={run.payrollDraftId}
                                  value={run.payrollDraftId}
                                >
                                  {run.label} · {run.startDate}–{run.endDate}
                                </option>
                              ))}
                            </select>
                          </label>
                          <button
                            className="button button-primary button-sm"
                            disabled={Boolean(busy)}
                          >
                            Record included in payroll
                          </button>
                        </form>
                      ) : (
                        <span className="muted">
                          No later approved payroll run includes this employee.
                        </span>
                      )}
                    </td>
                    <td>
                      {entry.kind === "APPROVED_ADJUSTMENT" && (
                        <form
                          onSubmit={(event) =>
                            void mutate(
                              event,
                              { action: "REVERSE", adjustmentId: entry.id },
                              "Approval reversed before payroll entry. The approved payroll snapshot remains unchanged.",
                            )
                          }
                          aria-label={`Reverse commission adjustment for ${entry.employeeName}`}
                        >
                          <label>
                            Reversal reason
                            <textarea
                              name="reason"
                              rows={2}
                              maxLength={1000}
                              required
                            />
                          </label>
                          <button
                            className="button button-outline button-sm"
                            disabled={Boolean(busy)}
                          >
                            Reverse approval
                          </button>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h3>Already included in payroll</h3>
      {!includedInPayroll.length ? (
        <p>No adjustment has been marked included in payroll.</p>
      ) : (
        <div className="table-scroll">
          <table aria-label="Adjustments already included in payroll">
            <thead>
              <tr>
                <th>Employee and original pay period</th>
                <th>Amount</th>
                <th>Reason</th>
                <th>Included in payroll</th>
                <th>Corrections</th>
              </tr>
            </thead>
            <tbody>
              {includedInPayroll.map((item) => (
                <tr key={item.id}>
                  <td>
                    {item.employeeName}
                    <br />
                    {item.periodLabel}
                  </td>
                  <td>{money(item.differenceCents)}</td>
                  <td>{item.reason}</td>
                  <td>
                    {item.includedInPayroll ? (
                      <>
                        <strong>Included in payroll</strong>
                        <br />
                        {item.includedInPayroll.label}
                        <br />
                        {item.includedInPayroll.startDate}–
                        {item.includedInPayroll.endDate}
                        <br />
                        Recorded by {item.includedInPayroll.recordedBy} on{" "}
                        {eastern(item.includedInPayroll.recordedAt)} Eastern
                      </>
                    ) : (
                      "Included in payroll"
                    )}
                  </td>
                  <td>
                    {item.reversal ? (
                      <div>
                        <strong>
                          {item.reversal.status === "CORRECTION_REVIEW_REQUIRED"
                            ? "Correction awaiting review"
                            : item.reversal.status ===
                                "CORRECTION_AWAITING_PAYROLL_ENTRY"
                              ? "Correction awaiting future payroll entry"
                              : item.reversal.status ===
                                  "CORRECTION_INCLUDED_IN_PAYROLL"
                                ? "Correction included in payroll"
                                : "Reversed"}
                        </strong>
                        <p>
                          {money(item.reversal.amountCents)} ·{" "}
                          {item.reversal.reason}
                        </p>
                        {item.reversal.includedInPayroll && (
                          <p>
                            {item.reversal.includedInPayroll.label} · Recorded{" "}
                            {eastern(
                              item.reversal.includedInPayroll.recordedAt,
                            )}{" "}
                            Eastern
                          </p>
                        )}
                        {item.reversal.status ===
                          "CORRECTION_REVIEW_REQUIRED" && (
                          <form
                            onSubmit={(event) =>
                              void mutate(
                                event,
                                {
                                  action: "REVIEW_CORRECTION",
                                  reversalId: item.reversal!.id,
                                },
                                "Correction review recorded. It can now be entered in a future payroll run.",
                              )
                            }
                            aria-label={`Review payroll correction for ${item.employeeName}`}
                          >
                            <label>
                              Review reason
                              <textarea
                                name="reason"
                                rows={2}
                                maxLength={1000}
                                required
                              />
                            </label>
                            <button
                              className="button button-outline button-sm"
                              disabled={Boolean(busy)}
                            >
                              Confirm correction reviewed
                            </button>
                          </form>
                        )}
                      </div>
                    ) : (
                      <form
                        onSubmit={(event) =>
                          void mutate(
                            event,
                            { action: "REVERSE", adjustmentId: item.id },
                            item.includedInPayroll
                              ? "Reversal recorded. The correction is flagged for owner review before future payroll entry."
                              : "Approval reversed before payroll entry. The approved payroll snapshot remains unchanged.",
                          )
                        }
                        aria-label={`Reverse commission adjustment for ${item.employeeName}`}
                      >
                        <label>
                          Reversal reason
                          <textarea
                            name="reason"
                            rows={2}
                            maxLength={1000}
                            required
                          />
                        </label>
                        <button
                          className="button button-outline button-sm"
                          disabled={Boolean(busy)}
                        >
                          Reverse approval
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {reversedBeforePayroll.length > 0 && (
        <>
          <h3>Reversed before payroll entry</h3>
          <div className="table-scroll">
            <table aria-label="Adjustments reversed before payroll entry">
              <thead>
                <tr>
                  <th>Employee and original pay period</th>
                  <th>Amount</th>
                  <th>Reversal reason</th>
                  <th>Recorded by and when</th>
                </tr>
              </thead>
              <tbody>
                {reversedBeforePayroll.map((item) => (
                  <tr key={item.id}>
                    <td>
                      {item.employeeName}
                      <br />
                      {item.periodLabel}
                    </td>
                    <td>{money(item.differenceCents)}</td>
                    <td>{item.reversal?.reason}</td>
                    <td>
                      {item.reversal?.reversedBy}
                      <br />
                      {item.reversal && eastern(item.reversal.reversedAt)}{" "}
                      Eastern
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
