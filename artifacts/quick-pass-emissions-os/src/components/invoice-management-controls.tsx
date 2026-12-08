import { randomUUID } from "node:crypto";
import { businessDate } from "@/lib/time";
import { ActionForm, Field } from "./action-form";
import { DateField, PaymentFields } from "./finance";
import { Money } from "./phase3";
import * as actions from "@/app/phase4-actions";
import type { invoiceDetail } from "@/modules/finance/service";
import { Ban } from "lucide-react";
import "./invoice-management-controls.css";
type InvoiceRecord = NonNullable<Awaited<ReturnType<typeof invoiceDetail>>["invoice"]>;
export function InvoiceVoidAction({ invoice: i }: { invoice: InvoiceRecord }) {
  if (
    i.archivedAt ||
    i.state === "VOIDED" ||
    i.payments.reduce((total, payment) => total + payment.amountCents, 0) !== 0 ||
    i.stripePaymentLink?.state === "PAID" ||
    i.stripePaymentLink?.state === "REVIEW"
  )
    return null;
  return (
    <ActionForm
      action={actions.voidDealerInvoice}
      submit="Void invoice"
      submitIcon={<Ban size={18} aria-hidden="true" />}
      submitTooltip="Void invoice and release services for rebilling"
      submitClassName="invoice-archive-icon invoice-delete-icon"
      footerClassName="invoice-archive-action-footer"
      className="invoice-action-form invoice-header-action-form"
      confirmEyebrow="Invoice cancellation"
      confirmTitle={`Void invoice ${i.number}?`}
      confirmConfirmLabel="Void invoice"
      confirmCancelLabel="Keep invoice"
      confirmOnSubmit="This cannot be undone. The app will close any unpaid Stripe payment page and release the saved services for a new invoice. This invoice remains in history as voided. Previously sent emails cannot be recalled. No replacement invoice will be created or sent."
    >
      <input type="hidden" name="id" value={i.id} />
      <input type="hidden" name="version" value={i.version} />
    </ActionForm>
  );
}
export function InvoiceReturnToDraft({
  invoice: i,
  resendUnresolved,
}: {
  invoice: InvoiceRecord;
  resendUnresolved: boolean;
}) {
  const onlinePaymentLink = i.stripePaymentLink;
  const paymentLinkNeedsCancellation =
    onlinePaymentLink && !["VOID", "FAILED"].includes(onlinePaymentLink.state);
  return (
    <>
      {i.state === "SENT" && !i.archivedAt && (
        <div className="invoice-integrated__return">
          {(i.payments.length > 0 ||
            onlinePaymentLink?.state === "PAID" ||
            paymentLinkNeedsCancellation ||
            resendUnresolved) && (
            <span className="invoice-integrated__return-label">Return to draft</span>
          )}
          {i.payments.length > 0 ? (
            <p className="invoice-integrated__caution" role="status">
              Recorded payments prevent returning this invoice to draft.
            </p>
          ) : onlinePaymentLink?.state === "PAID" ? (
            <p className="invoice-integrated__caution" role="status">
              Stripe reports a payment. Check its status before changing the invoice.
            </p>
          ) : paymentLinkNeedsCancellation ? (
            <p className="invoice-integrated__caution" role="status">
              {onlinePaymentLink?.state === "REVIEW"
                ? "Resolve the Stripe payment review before returning to draft."
                : "Cancel the active Stripe payment link first."}
            </p>
          ) : resendUnresolved ? (
            <p className="invoice-integrated__caution" role="status">
              Resolve the pending email attempt before returning to draft.
            </p>
          ) : (
            <ActionForm
              action={actions.returnSentInvoiceToDraft}
              submit="Return to draft"
              className="invoice-integrated__return-form"
              footerClassName="invoice-integrated__return-footer"
              confirmEyebrow="Invoice status"
              confirmTitle="Return this sent invoice to draft?"
              confirmConfirmLabel="Return to draft"
              confirmCancelLabel="Keep sent"
              confirmOnSubmit={`Return invoice ${i.number} to draft? The previous dealership email cannot be recalled; its delivery details remain in history. Any payment link must already be canceled, and invoices with recorded payments cannot be reopened.`}
            >
              <input type="hidden" name="id" value={i.id} />
              <input type="hidden" name="version" value={i.version} />
            </ActionForm>
          )}
        </div>
      )}
    </>
  );
}
export function InvoicePayments({
  invoice: i,
  remainingCents,
  paidCents,
  management,
  enteredBy,
}: {
  invoice: InvoiceRecord;
  remainingCents: number;
  paidCents: number;
  management: boolean;
  enteredBy: Record<string, string>;
}) {
  const onlinePaymentLink = i.stripePaymentLink;
  const canEnter =
    management && !!i.approvedAt && !i.archivedAt && ["SENT", "APPROVED"].includes(i.state);
  const canCollect =
    canEnter &&
    (i.state === "SENT" || i.paymentAuthorizedBeforeSend || i.payments.some((p) => !!p.method));
  const paymentStateLabel =
    onlinePaymentLink?.state === "OPEN"
      ? "Unpaid"
      : onlinePaymentLink?.state === "CREATING"
        ? "Preparing"
        : onlinePaymentLink?.state === "PAID"
          ? "Paid"
          : onlinePaymentLink?.state === "REVIEW"
            ? "Review needed"
            : i.stripePaymentToken && remainingCents > 0
              ? "Link ready"
              : onlinePaymentLink?.state === "VOID"
                ? "Link canceled"
                : onlinePaymentLink?.state === "FAILED"
                  ? "Link unavailable"
                  : remainingCents === 0
                    ? "No balance due"
                    : "Not created";
  return (
    <section
      className="invoice-integrated__payments"
      id="payments"
      aria-labelledby="payments-heading"
    >
      <div className="invoice-integrated__payments-head">
        <div>
          <p className="invoice-integrated__section-kicker">COLLECTION</p>
          <h2 id="payments-heading">Payments</h2>
        </div>
        <div
          className={`invoice-integrated__payment-status is-${(onlinePaymentLink?.state ?? "none").toLowerCase()}`}
          aria-live="polite"
        >
          <span className="invoice-integrated__status-dot" aria-hidden="true" />
          <span>{paymentStateLabel}</span>
          {onlinePaymentLink?.state === "OPEN" && <small>· balance still due</small>}
          {onlinePaymentLink?.state === "PAID" && <small>· confirmed by Stripe</small>}
        </div>
      </div>

      <dl className="invoice-integrated__payment-totals">
        <div>
          <dt>Original total</dt>
          <dd>
            <Money cents={i.totalCents} />
          </dd>
        </div>
        <div>
          <dt>Payments received</dt>
          <dd>
            <Money cents={paidCents} />
          </dd>
        </div>
        <div>
          <dt>Amount due</dt>
          <dd>
            <Money cents={remainingCents} />
          </dd>
        </div>
      </dl>
      {paidCents > i.totalCents && (
        <p className="notice warning" role="status">
          Overpayment of <Money cents={paidCents - i.totalCents} />. Review both receipts before
          taking any further payment action.
        </p>
      )}
      {canEnter && remainingCents > 0 && (
        <details className="invoice-integrated__manual-payment">
          <summary>Record a payment</summary>
          <p>
            Apply this receipt to <strong>{i.dealership.name}</strong>, invoice{" "}
            <strong>{i.number}</strong>.
          </p>
          <ActionForm action={actions.recordDealerPayment} submit="Record payment">
            <input type="hidden" name="invoiceId" value={i.id} />
            <input type="hidden" name="requestId" value={randomUUID()} />
            <Field label="Payment method">
              <select name="method" defaultValue="" required>
                <option value="" disabled>
                  Choose a method
                </option>
                <option value="CHECK">Check</option>
                <option value="CASH">Cash</option>
              </select>
            </Field>
            <Field label="Amount received (USD)">
              <input name="amount" inputMode="decimal" placeholder="0.00" maxLength={11} required />
            </Field>
            <DateField label="Received date" value={businessDate()} />
            <Field label="Check number or reference (optional)">
              <input name="payerReference" maxLength={120} />
            </Field>
            <Field label="Note (optional)">
              <textarea name="note" rows={2} maxLength={500} />
            </Field>
          </ActionForm>
        </details>
      )}
      {onlinePaymentLink?.state === "REVIEW" && (
        <p className="invoice-integrated__caution invoice-integrated__review" role="status">
          {onlinePaymentLink.reviewReason ??
            "Stripe confirmed a payment that needs review before it can be recorded."}
        </p>
      )}
      {remainingCents === 0 && onlinePaymentLink?.state !== "REVIEW" && (
        <p className="invoice-integrated__inline-info">
          {onlinePaymentLink?.state === "PAID"
            ? "Payment confirmed by Stripe."
            : "No unpaid balance."}
        </p>
      )}

      <div className="invoice-integrated__payment-tools">
        {canCollect && (
          <div className="invoice-integrated__stripe-tools">
            {onlinePaymentLink?.state === "REVIEW" ? null : i.stripePaymentToken &&
              remainingCents > 0 ? (
              <a
                className="invoice-integrated__payment-link"
                href={`/api/invoices/pay/${i.stripePaymentToken}`}
                target="_blank"
                rel="noreferrer"
              >
                Open secure payment page{" "}
                <span>
                  · <Money cents={remainingCents} /> due
                </span>
              </a>
            ) : remainingCents > 0 ? (
              <>
                <span className="invoice-integrated__inline-info">
                  {onlinePaymentLink?.state === "CREATING"
                    ? "Stripe is preparing the payment page."
                    : onlinePaymentLink?.state === "OPEN"
                      ? "The balance changed; refresh the link to match the amount due."
                      : "No active link for the remaining balance."}
                </span>
                <ActionForm
                  action={actions.createInvoicePaymentLink}
                  submit={i.payments.length ? "Create replacement link" : "Create payment link"}
                >
                  <input type="hidden" name="invoiceId" value={i.id} />
                </ActionForm>
              </>
            ) : null}

            {(onlinePaymentLink?.stripeInvoiceId || onlinePaymentLink?.retireRequested) && (
              <ActionForm action={actions.refreshInvoicePayment} submit="Check Stripe status">
                <input type="hidden" name="invoiceId" value={i.id} />
              </ActionForm>
            )}
            {onlinePaymentLink?.retireRequested && (
              <ActionForm
                action={actions.retryInvoicePaymentRetirement}
                submit="Retry link cancellation"
              >
                <input type="hidden" name="invoiceId" value={i.id} />
              </ActionForm>
            )}
            {onlinePaymentLink && ["CREATING", "OPEN"].includes(onlinePaymentLink.state) && (
              <ActionForm
                action={actions.cancelInvoicePaymentLink}
                submit="Cancel link"
                confirmEyebrow="Online payment"
                confirmCancelLabel="Keep payment link"
                confirmTitle="Cancel this online payment request?"
                confirmOnSubmit="The app will verify Stripe has not received payment, close any unpaid payment page, and disable the old email link. Your invoice and manual payment history will remain."
                confirmConfirmLabel="Cancel online payment"
              >
                <input type="hidden" name="invoiceId" value={i.id} />
              </ActionForm>
            )}
          </div>
        )}
        {onlinePaymentLink?.state === "OPEN" && (
          <p className="invoice-integrated__open-note">
            OPEN means unpaid; Stripe has not confirmed receipt.
          </p>
        )}
      </div>

      <div className="invoice-integrated__history">
        <div className="invoice-integrated__history-heading">
          <h3>Payment history</h3>
          <span>
            {i.payments.length} {i.payments.length === 1 ? "receipt" : "receipts"}
          </span>
        </div>
        {!i.payments.length ? (
          <p className="invoice-integrated__empty">No receipts recorded.</p>
        ) : (
          i.payments.map((p) => (
            <div className="invoice-integrated__receipt" key={p.id}>
              <div className="invoice-integrated__receipt-main">
                <strong>
                  {p.method === "CHECK"
                    ? "Check"
                    : p.method === "CASH"
                      ? "Cash"
                      : p.stripeInvoiceId
                        ? "Stripe"
                        : p.reference}
                  {p.payerReference && <> · {p.payerReference}</>}
                </strong>
                <span>
                  {p.date} · <Money cents={p.amountCents} />
                </span>
              </div>
              <p>
                {p.evidence}
                {p.reversesId ? " · Full reversal" : ""}
              </p>
              {p.stripeInvoiceId && (
                <p className="muted">Confirmed by Stripe. Refunds are managed in Stripe.</p>
              )}
              {!p.stripeInvoiceId && (
                <p className="muted">Entered by {enteredBy[p.createdBy] ?? "staff"}</p>
              )}
              {management &&
                p.amountCents > 0 &&
                !p.reversal &&
                !p.stripeInvoiceId &&
                i.state !== "VOIDED" && (
                  <details className="invoice-integrated__reverse">
                    <summary>Reverse this receipt</summary>
                    <ActionForm
                      action={actions.reverseDealerPayment}
                      submit="Reverse dealership payment"
                    >
                      <input type="hidden" name="id" value={p.id} />
                      <PaymentFields reversal />
                    </ActionForm>
                  </details>
                )}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
