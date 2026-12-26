"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type {
  ApprovedVinCommissionAdjustment,
  PendingVinCommissionAdjustment,
} from "@/modules/payroll/vin-commission-adjustments";

function money(cents: number | null) {
  if (cents === null) return "Unavailable";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

export function PayrollVinCommissionAdjustments({
  items,
  approvedAdjustments,
}: {
  items: PendingVinCommissionAdjustment[];
  approvedAdjustments: ApprovedVinCommissionAdjustment[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function approve(
    event: React.FormEvent<HTMLFormElement>,
    item: PendingVinCommissionAdjustment,
  ) {
    event.preventDefault();
    if (item.unavailableReason) return;
    const form = event.currentTarget;
    const formData = new FormData(form);
    setBusy(true);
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
      setBusy(false);
    }
  }

  return (
    <section
      className="card card-body"
      aria-labelledby="vin-commission-adjustments-title"
    >
      <h2 id="vin-commission-adjustments-title">
        Post-approval commission adjustments
      </h2>
      <p className="muted">
        Open-period estimates remain live. A later verified VIN can change an
        estimate for an approved period, but the saved payroll and any paid
        record stay unchanged. Only an owner can approve a separate adjustment.
        Approval records the adjustment; it does not mark it paid.
      </p>
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {!items.length ? (
        <p>
          No post-approval VIN changes currently need a commission adjustment.
        </p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                <th>Pay period</th>
                <th>Original approved commission</th>
                <th>Revised estimate</th>
                <th>Difference from original</th>
                <th>Adjustment awaiting approval</th>
                <th>Owner action</th>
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
                  <td>
                    {money(item.pendingAdjustmentCents)}
                    <br />
                    {item.reviewedVinRows} later VIN review
                    {item.reviewedVinRows === 1 ? "" : "s"}
                  </td>
                  <td>
                    {item.unavailableReason ? (
                      <span className="muted">{item.unavailableReason}</span>
                    ) : (
                      <form
                        onSubmit={(event) => void approve(event, item)}
                        aria-label={`Approve commission adjustment for ${item.employeeName}`}
                      >
                        <label>
                          Approval reason
                          <textarea
                            name="reason"
                            rows={2}
                            maxLength={1000}
                            required
                          />
                        </label>
                        <button
                          className="button button-primary button-sm"
                          disabled={busy}
                        >
                          Approve separate adjustment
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
      <h3>Approved separate adjustments</h3>
      {!approvedAdjustments.length ? (
        <p>No commission adjustments have been approved.</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                <th>Pay period</th>
                <th>Original commission</th>
                <th>Revised estimate</th>
                <th>Difference from original</th>
                <th>Approved adjustment</th>
                <th>Owner approval</th>
              </tr>
            </thead>
            <tbody>
              {approvedAdjustments.map((item) => (
                <tr key={item.id}>
                  <td>{item.employeeName}</td>
                  <td>
                    {item.periodLabel}
                    <br />
                    <a href={`/payroll/${item.periodId}`}>
                      Open approved period
                    </a>
                  </td>
                  <td>{money(item.originalCommissionCents)}</td>
                  <td>{money(item.revisedEstimateCents)}</td>
                  <td>{money(item.differenceFromOriginalCents)}</td>
                  <td>{money(item.differenceCents)}</td>
                  <td>
                    {item.approvedBy}
                    <br />
                    {new Date(item.approvedAt).toLocaleString("en-US", {
                      timeZone: "America/New_York",
                    })}{" "}
                    Eastern
                    <br />
                    {item.reason}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
