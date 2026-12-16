import "./_group.css";
import "./_integrated.css";
import {
  usePreview,
  Money,
  actions,
  formatDate,
  randomUUID,
  checkInvoiceResend,
  resolveInvoiceResendNotSent,
} from "./_fixture";
import { ActionForm } from "./_ActionForm";
import { PaymentFields } from "./_Finance";
import { InvoiceEmailComposer } from "./_Composer";

const previewStates = ["OPEN", "VOID", "PAID", "REVIEW"] as const;

export function Integrated() {
  const {
    i,
    onlinePaymentLink,
    summary,
    paymentLinkNeedsCancellation,
    resendUnresolved,
    latestResend,
    snap,
    emailBalanceCents,
    sendContacts,
    invoiceIssuer,
    reissueMode,
    minimumIssueDate,
    maximumIssueDate,
    canRecordPayment,
    management,
    paymentState,
    setPaymentState,
  } = usePreview();

  const paymentStateLabel =
    onlinePaymentLink?.state === "OPEN"
      ? "Unpaid"
      : onlinePaymentLink?.state === "CREATING"
        ? "Preparing"
        : onlinePaymentLink?.state === "PAID"
          ? "Paid"
          : onlinePaymentLink?.state === "REVIEW"
            ? "Review needed"
            : onlinePaymentLink
              ? "Link canceled"
              : "Not created";

  return (
    <div
      className="invoice-control-preview invoice-integrated"
      onClick={(event) => {
        const link = (event.target as HTMLElement).closest("a");
        if (link?.getAttribute("href")?.startsWith("/api/"))
          event.preventDefault();
      }}
    >
      <nav
        className="invoice-preview-switcher"
        aria-label="Design preview payment state"
      >
        <span>DESIGN PREVIEW · STATE</span>
        <div role="group" aria-label="Choose payment state">
          {previewStates.map((state) => (
            <button
              type="button"
              key={state}
              aria-pressed={paymentState === state}
              onClick={() => setPaymentState(state)}
            >
              {state}
            </button>
          ))}
        </div>
      </nav>

      <header className="invoice-integrated__heading">
        <p className="eyebrow">INVOICE DETAIL</p>
        <div className="invoice-integrated__title-row">
          <div>
            <h1>Invoice {i.number}</h1>
            <p className="invoice-integrated__dealer">
              {snap.name} <span>·</span> Sent
            </p>
          </div>
          <div className="invoice-integrated__due">
            <span>Balance due</span>
            <strong>
              <Money cents={summary.remainingCents} />
            </strong>
          </div>
        </div>
      </header>

      <div className="invoice-integrated__send-area" id="send">
        {i.state === "SENT" && !i.archivedAt && (
          <div className="invoice-integrated__return">
            {(i.payments.length > 0 ||
              onlinePaymentLink?.state === "PAID" ||
              paymentLinkNeedsCancellation ||
              resendUnresolved) && (
              <span className="invoice-integrated__return-label">
                Return to draft
              </span>
            )}
            {i.payments.length > 0 ? (
              <p className="invoice-integrated__caution" role="status">
                Recorded payments prevent returning this invoice to draft.
              </p>
            ) : onlinePaymentLink?.state === "PAID" ? (
              <p className="invoice-integrated__caution" role="status">
                Stripe reports a payment. Check its status before changing the
                invoice.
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

        {i.state === "SENT" && !i.archivedAt && (
          <p className="invoice-integrated__resend-note">
            <strong>Resending</strong> emails the current invoice again and
            records a new delivery. The invoice status and balance stay the
            same.
          </p>
        )}

        <InvoiceEmailComposer
          invoiceId={i.id}
          invoice={{
            number: i.number,
            dealershipName: snap.name,
            dueDate: i.dueDate,
            serviceDates: i.lines.map((line) => line.date),
            remainingCents: emailBalanceCents,
          }}
          contacts={sendContacts}
          sender={{ name: invoiceIssuer.name, email: invoiceIssuer.email }}
          isDraft={i.state === "DRAFT"}
          isResend={i.state === "SENT"}
          isReissue={reissueMode}
          resendRequestId={i.state === "SENT" ? randomUUID() : undefined}
          eligible={
            !i.archivedAt &&
            !resendUnresolved &&
            (i.state === "SENT" ||
              (reissueMode
                ? i.payments.length === 0 &&
                  (!onlinePaymentLink ||
                    ["VOID", "FAILED"].includes(onlinePaymentLink.state))
                : i.state === "DRAFT" && emailBalanceCents > 0) ||
              i.state === "APPROVED")
          }
          ineligibleMessage={
            i.archivedAt
              ? "This invoice is archived. Restore it before sending."
              : resendUnresolved
                ? "A previous resend needs to be checked before another email can be sent."
                : reissueMode && i.payments.length > 0
                  ? "This previously sent invoice has recorded payments and cannot be reissued from draft."
                  : reissueMode && paymentLinkNeedsCancellation
                    ? "Cancel the previous Stripe payment link before sending this invoice from draft."
                    : i.state === "SENT"
                      ? "This sent invoice cannot be resent in its current state."
                      : i.state === "VOIDED"
                        ? "Voided invoices cannot be sent."
                        : "This invoice has no unpaid balance."
          }
          issueDate={i.issueDate}
          minIssueDate={minimumIssueDate}
          maxIssueDate={maximumIssueDate}
        />
      </div>

      {latestResend && (
        <section
          className="invoice-integrated__email-history"
          aria-labelledby="invoice-resend-status"
        >
          <h2 id="invoice-resend-status">Latest email attempt</h2>
          <p>
            {latestResend.state} <span>·</span> {latestResend.recipient}{" "}
            <span>·</span>{" "}
            {formatDate(latestResend.sentAt ?? latestResend.createdAt)}
          </p>
          {resendUnresolved && (
            <div className="invoice-integrated__email-actions">
              <p className="invoice-integrated__caution">
                Check Gmail Sent before another resend; this attempt is blocked
                until reconciled.
              </p>
              <ActionForm action={checkInvoiceResend} submit="Check Gmail Sent">
                <input type="hidden" name="invoiceId" value={i.id} />
                <input type="hidden" name="attemptId" value={latestResend.id} />
              </ActionForm>
              <ActionForm
                action={resolveInvoiceResendNotSent}
                submit="I checked Sent; allow another resend"
                confirmEyebrow="Invoice email"
                confirmTitle="Release this resend attempt?"
                confirmConfirmLabel="Confirm no email was sent"
                confirmCancelLabel="Keep it blocked"
                confirmOnSubmit="Only continue after checking the connected Gmail Sent folder and confirming this resend is not there. If the email was sent, releasing it could allow a duplicate."
              >
                <input type="hidden" name="invoiceId" value={i.id} />
                <input type="hidden" name="attemptId" value={latestResend.id} />
                <input type="hidden" name="confirmNoEmail" value="true" />
              </ActionForm>
            </div>
          )}
        </section>
      )}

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
            <span
              className="invoice-integrated__status-dot"
              aria-hidden="true"
            />
            <span>{paymentStateLabel}</span>
            {onlinePaymentLink?.state === "OPEN" && (
              <small>· balance still due</small>
            )}
            {onlinePaymentLink?.state === "PAID" && (
              <small>· confirmed by Stripe</small>
            )}
          </div>
        </div>

        {onlinePaymentLink?.state === "REVIEW" && (
          <p
            className="invoice-integrated__caution invoice-integrated__review"
            role="status"
          >
            {onlinePaymentLink.reviewReason ??
              "Stripe confirmed a payment that needs review before it can be recorded."}
          </p>
        )}
        {summary.remainingCents === 0 &&
          onlinePaymentLink?.state !== "REVIEW" && (
            <p className="invoice-integrated__inline-info">
              {onlinePaymentLink?.state === "PAID"
                ? "Payment confirmed by Stripe."
                : "No unpaid balance."}
            </p>
          )}

        <div className="invoice-integrated__payment-tools">
          {i.state === "SENT" && !i.archivedAt && (
            <div className="invoice-integrated__stripe-tools">
              {i.stripePaymentToken && summary.remainingCents > 0 ? (
                <a
                  className="invoice-integrated__payment-link"
                  href={`/api/invoices/pay/${i.stripePaymentToken}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open secure payment page{" "}
                  <span>
                    · <Money cents={summary.remainingCents} /> due
                  </span>
                </a>
              ) : summary.remainingCents > 0 ? (
                <>
                  <span className="invoice-integrated__inline-info">
                    {onlinePaymentLink?.state === "CREATING"
                      ? "Stripe is preparing the payment page."
                      : onlinePaymentLink?.state === "OPEN"
                        ? "The balance changed; refresh the link to match the amount due."
                        : "No active link for the remaining balance."}
                  </span>
                  {!onlinePaymentLink ||
                  ["VOID", "FAILED"].includes(onlinePaymentLink.state) ? (
                    <ActionForm
                      action={actions.createInvoicePaymentLink}
                      submit="Create payment link"
                    >
                      <input type="hidden" name="invoiceId" value={i.id} />
                    </ActionForm>
                  ) : null}
                </>
              ) : null}

              {onlinePaymentLink?.stripeInvoiceId && (
                <ActionForm
                  action={actions.refreshInvoicePayment}
                  submit="Check Stripe status"
                >
                  <input type="hidden" name="invoiceId" value={i.id} />
                </ActionForm>
              )}
              {onlinePaymentLink &&
                ["CREATING", "OPEN"].includes(onlinePaymentLink.state) && (
                  <ActionForm
                    action={actions.cancelInvoicePaymentLink}
                    submit="Cancel link"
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
              {i.payments.length}{" "}
              {i.payments.length === 1 ? "receipt" : "receipts"}
            </span>
          </div>
          {!i.payments.length ? (
            <p className="invoice-integrated__empty">No receipts recorded.</p>
          ) : (
            i.payments.map((p) => (
              <div className="invoice-integrated__receipt" key={p.id}>
                <div className="invoice-integrated__receipt-main">
                  <strong>{p.reference}</strong>
                  <span>
                    {p.date} · <Money cents={p.amountCents} />
                  </span>
                </div>
                <p>
                  {p.evidence}
                  {p.reversesId ? " · Full reversal" : ""}
                </p>
                {p.stripeInvoiceId && (
                  <p className="muted">
                    Confirmed by Stripe. Refunds are managed in Stripe.
                  </p>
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

        {canRecordPayment && (
          <details className="invoice-integrated__manual" id="record-payment">
            <summary>Record a received payment</summary>
            <div className="invoice-integrated__manual-content">
              <p>
                For cash, check or another confirmed receipt. Any unpaid Stripe
                page closes before the balance changes.
              </p>
              <ActionForm
                action={actions.recordDealerPayment}
                submit="Record dealership payment"
              >
                <input type="hidden" name="invoiceId" value={i.id} />
                <PaymentFields />
              </ActionForm>
            </div>
          </details>
        )}
      </section>
    </div>
  );
}
