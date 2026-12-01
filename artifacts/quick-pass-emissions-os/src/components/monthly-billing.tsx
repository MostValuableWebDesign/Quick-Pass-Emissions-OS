import Link from "next/link";
import { ActionForm } from "./action-form";
import { saveMonthlyBilling, checkMonthlyBilling } from "@/app/monthly-billing-actions";
import { monthlyBillingOverview } from "@/modules/finance/monthly-billing";
import {
  billingMonthLabel,
  monthlyBillingPeriod,
  previousBillingMonth,
} from "@/modules/finance/monthly-billing-calendar";
import { businessDate, formatDate } from "@/lib/time";
import "./monthly-billing.css";

export async function MonthlyBilling({ actorId, owner }: { actorId: string; owner: boolean }) {
  const { schedule } = await monthlyBillingOverview(actorId);
  const month = schedule?.nextMonth ?? previousBillingMonth(businessDate());
  const period = monthlyBillingPeriod(month);
  return (
    <details className="card monthly-billing" id="monthly-billing">
      <summary>
        <strong>Monthly invoice drafts</strong>
        {" · "}
        {schedule?.enabled ? "Enabled" : "Not enabled"}
      </summary>
      <div className="stack" style={{ marginTop: "1rem" }}>
        <p>
          One draft per dealership for the previous calendar month. Prepared on the first weekday
          excluding observed U.S. federal holidays, at 9:00 AM Eastern. You review and send each
          invoice.
        </p>
        <p>
          <strong>{billingMonthLabel(month)}</strong>
          {" · "}Preparation date: {period.issueDate}
          {" · "}Due 15 days after issue.
        </p>
        <p className="muted">
          {schedule?.lastCheckedAt
            ? `Last preparation check: ${formatDate(schedule.lastCheckedAt)}.`
            : "No scheduled check recorded yet. A persistent scheduler must run the invoice job; opening this page does not prepare drafts."}{" "}
          Existing invoices are not changed. Services uploaded after a monthly run remain available
          for a separate manual invoice.
        </p>
        {schedule?.lastError && <p role="alert">{schedule.lastError}</p>}
        {owner && (
          <div className="monthly-billing-controls">
            <ActionForm
              action={saveMonthlyBilling}
              submit={schedule?.enabled ? "Pause monthly drafts" : "Enable monthly drafts"}
              className="monthly-billing-form"
              footerClassName="monthly-billing-footer"
            >
              <input type="hidden" name="version" value={schedule?.version ?? -1} />
              <input type="hidden" name="enabled" value={String(!schedule?.enabled)} />
              {!schedule && (
                <label>
                  First service month
                  <input
                    type="month"
                    name="firstMonth"
                    defaultValue={month}
                    min={previousBillingMonth(businessDate())}
                    max="9998-12"
                    required
                  />
                </label>
              )}
            </ActionForm>
            {schedule?.enabled && (
              <ActionForm
                action={checkMonthlyBilling}
                submit="Prepare due drafts"
                className="monthly-billing-form"
                footerClassName="monthly-billing-footer"
              />
            )}
            <Link className="button button-outline" href="/invoices?status=DRAFT">
              Review drafts
            </Link>
          </div>
        )}
      </div>
    </details>
  );
}
