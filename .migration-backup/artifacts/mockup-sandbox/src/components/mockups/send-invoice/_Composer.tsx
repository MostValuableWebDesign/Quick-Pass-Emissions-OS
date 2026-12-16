"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { Download, Mail } from "lucide-react";
import { addDays } from "./_stubs";
import {
  buildInvoiceEmail,
  invoiceBccEmail,
  type InvoiceEmailDetails,
} from "./_email";
import { INVOICE_DUE_DAYS_AFTER_ISSUE } from "./_stubs";
import {
  sendInvoiceFromGmail,
  sendInvoiceTestToSelf,
  type InvoiceGmailSendState,
} from "./_stubs";

export function InvoiceEmailComposer({
  invoiceId,
  invoice,
  contacts,
  sender,
  isDraft = false,
  isResend = false,
  isReissue = false,
  resendRequestId,
  eligible,
  ineligibleMessage,
  issueDate = "",
  minIssueDate,
  maxIssueDate,
}: {
  invoiceId: string;
  invoice: InvoiceEmailDetails;
  contacts: { name: string; email: string; purpose?: string }[];
  sender: { name: string; email: string };
  isDraft?: boolean;
  isResend?: boolean;
  isReissue?: boolean;
  resendRequestId?: string;
  eligible: boolean;
  ineligibleMessage?: string;
  issueDate?: string;
  minIssueDate?: string;
  maxIssueDate?: string;
}) {
  const prefix = useId();
  const confirmation = useRef<HTMLDialogElement>(null);
  const approvedSend = useRef(false);
  const [confirmingSend, setConfirmingSend] = useState(false);
  const [selectedIssueDate, setSelectedIssueDate] = useState(issueDate);
  const [state, formAction, pending] = useActionState<InvoiceGmailSendState | null, FormData>(
    async (previous, data) => {
      const result = await sendInvoiceFromGmail(previous, data);
      setConfirmingSend(false);
      return result;
    },
    null,
  );
  const [testState, testFormAction, testPending] = useActionState<
    InvoiceGmailSendState | null,
    FormData
  >(sendInvoiceTestToSelf, null);
  const emailContacts = [
    ...new Map(
      contacts
        .filter((contact) => contact.email.trim())
        .map((contact) => [contact.email.trim().toLowerCase(), contact]),
    ).values(),
  ];
  const [selectedRecipients, setSelectedRecipients] = useState(
    emailContacts.map((contact) => contact.email.trim()),
  );
  const [additionalRecipients, setAdditionalRecipients] = useState("");
  const [paymentInstructions, setPaymentInstructions] = useState("");
  const [senderName, setSenderName] = useState(
    sender.name === "Quick Pass Emissions" ? "" : sender.name,
  );
  const senderEmail = sender.email;
  const [senderPhone, setSenderPhone] = useState("");
  const [includeBcc, setIncludeBcc] = useState(true);
  const additionalRecipientList = additionalRecipients
    .split(/[;,\n]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  const recipientList = [
    ...new Map(
      [...selectedRecipients, ...additionalRecipientList].map((email) => [
        email.toLowerCase(),
        email.trim(),
      ]),
    ).values(),
  ];
  const recipients = recipientList.join(", ");
  useEffect(() => {
    const dialog = confirmation.current;
    if (confirmingSend && dialog && !dialog.open) dialog.showModal();
    else if (!confirmingSend && dialog?.open) dialog.close();
  }, [confirmingSend]);
  const previewDueDate = (() => {
    try {
      return isDraft && selectedIssueDate
        ? addDays(selectedIssueDate, INVOICE_DUE_DAYS_AFTER_ISSUE)
        : invoice.dueDate;
    } catch {
      return invoice.dueDate;
    }
  })();
  const emailPreview = buildInvoiceEmail(
    { ...invoice, dueDate: previewDueDate },
    {
      paymentInstructions,
      senderName,
      senderEmail,
      senderPhone,
    },
    testState?.previewPaymentUrl,
  );
  const draftReady = !!senderEmail.trim();
  const sendMode = isResend ? "RESEND" : isReissue ? "REISSUE" : "ISSUE";

  return (
    <section className="card card-body space-top" aria-labelledby={`${prefix}-heading`}>
      <h2 id={`${prefix}-heading`}>{isResend ? "Resend invoice email" : "Send invoice email"}</h2>
      <p>
        <a className="button" href={`/api/invoices/${encodeURIComponent(invoiceId)}/pdf`} download>
          <Download size={17} aria-hidden="true" /> Download invoice PDF
        </a>
      </p>
      {eligible ? (
        <form
          className="form-grid"
          action={formAction}
          onSubmit={(event) => {
            const submitter = (event.nativeEvent as SubmitEvent).submitter;
            if (submitter instanceof HTMLButtonElement && submitter.dataset.testSend === "true")
              return;
            if (!approvedSend.current) {
              event.preventDefault();
              setConfirmingSend(true);
            } else {
              approvedSend.current = false;
            }
          }}
        >
          <input type="hidden" name="invoiceId" value={invoiceId} />
          <input type="hidden" name="sendMode" value={sendMode} />
          {isDraft && (
            <div className="field wide">
              <label htmlFor={`${prefix}-issue-date`}>Invoice issue date</label>
              <input
                id={`${prefix}-issue-date`}
                type="date"
                name="issueDate"
                value={selectedIssueDate}
                min={minIssueDate}
                max={maxIssueDate}
                required
                onChange={(event) => setSelectedIssueDate(event.currentTarget.value)}
              />
            </div>
          )}
          {(isResend || isReissue) && resendRequestId && (
            <input type="hidden" name="resendRequestId" value={resendRequestId} />
          )}
          {emailContacts.length > 0 && (
            <fieldset className="field wide invoice-recipient-picker">
              <legend>Send to dealership contacts</legend>
              <p className="muted">
                All saved email contacts are selected by default. Recipients can see one another in
                the To field.
              </p>
              <button
                className="button button-outline"
                type="button"
                onClick={() =>
                  setSelectedRecipients(
                    selectedRecipients.length === emailContacts.length
                      ? []
                      : emailContacts.map((contact) => contact.email.trim()),
                  )
                }
              >
                {selectedRecipients.length === emailContacts.length ? "Clear all" : "Select all"}
              </button>
              <div className="invoice-recipient-options">
                {emailContacts.map((contact, index) => {
                  const email = contact.email.trim();
                  const checked = selectedRecipients.some(
                    (recipient) => recipient.toLowerCase() === email.toLowerCase(),
                  );
                  return (
                    <label className="check-row" key={`${email}-${index}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => {
                          const isChecked = event.currentTarget.checked;
                          setSelectedRecipients((previous) =>
                            isChecked
                              ? [...previous, email]
                              : previous.filter(
                                  (recipient) => recipient.toLowerCase() !== email.toLowerCase(),
                                ),
                          );
                        }}
                      />
                      <span>
                        <strong>{contact.name}</strong>
                        {contact.purpose ? ` · ${contact.purpose}` : ""}
                        <br />
                        {email}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}
          {selectedRecipients.map((email, index) => (
            <input key={`${email}-${index}`} type="hidden" name="recipients" value={email} />
          ))}
          <div className="field wide">
            <label htmlFor={`${prefix}-additional-recipients`}>
              Additional email addresses (optional)
            </label>
            <input
              id={`${prefix}-additional-recipients`}
              name="additionalRecipients"
              type="text"
              inputMode="email"
              maxLength={6000}
              placeholder="Separate addresses with commas"
              value={additionalRecipients}
              onChange={(event) => setAdditionalRecipients(event.target.value)}
            />
            <small>Leave blank to use only the selected saved contacts.</small>
          </div>
          <div className="field wide">
            <label htmlFor={`${prefix}-payment`}>Additional payment note (optional)</label>
            <textarea
              id={`${prefix}-payment`}
              name="paymentInstructions"
              maxLength={500}
              value={paymentInstructions}
              onChange={(event) => setPaymentInstructions(event.target.value)}
            />
            <small>
              {invoice.remainingCents > 0
                ? "Test send authorizes the exact invoice link for real payment, even before the dealership is emailed."
                : "No payment link is added because no balance is outstanding."}
            </small>
          </div>
          <div className="field">
            <label htmlFor={`${prefix}-sender-name`}>Your name (optional)</label>
            <input
              id={`${prefix}-sender-name`}
              name="senderName"
              maxLength={160}
              placeholder="Leave blank to use the business name"
              value={senderName}
              onChange={(event) => setSenderName(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={`${prefix}-sender-email`}>Quick Pass email</label>
            <input
              id={`${prefix}-sender-email`}
              type="email"
              maxLength={254}
              required
              value={senderEmail}
              readOnly
            />
          </div>
          <label className="check-row wide">
            <input
              name="includeBcc"
              type="checkbox"
              checked={includeBcc}
              onChange={(event) => setIncludeBcc(event.currentTarget.checked)}
            />
            <span>
              Blind copy this invoice to <strong>{invoiceBccEmail}</strong>
            </span>
          </label>
          <div className="field">
            <label htmlFor={`${prefix}-sender-phone`}>Phone in signature (optional)</label>
            <input
              id={`${prefix}-sender-phone`}
              name="senderPhone"
              type="tel"
              maxLength={50}
              value={senderPhone}
              onChange={(event) => setSenderPhone(event.target.value)}
            />
          </div>
          <div className="field wide">
            <label htmlFor={`${prefix}-subject`}>Subject</label>
            <input id={`${prefix}-subject`} readOnly value={emailPreview.subject} />
          </div>
          <details className="field wide">
            <summary>Preview invoice email</summary>
            <label className="sr-only" htmlFor={`${prefix}-body`}>
              Invoice email preview
            </label>
            <textarea
              id={`${prefix}-body`}
              readOnly
              value={
                draftReady
                  ? emailPreview.body
                  : "Complete the sender details to preview your message."
              }
              rows={20}
            />
          </details>
          <div className="form-footer">
            <p className="muted">
              {isResend || isReissue
                ? "Sends this same invoice number and its saved VIR report totals again. It does not create another invoice."
                : `${isDraft ? "Sending issues this draft invoice. " : ""}Sends directly from qpemissions@gmail.com with the invoice PDF attached, then records the invoice as sent.`}
            </p>
            <button
              className="button"
              type="submit"
              name="sendMode"
              value={sendMode}
              disabled={
                !draftReady ||
                !recipientList.length ||
                pending ||
                !!state?.ok ||
                confirmingSend ||
                !!state?.uncertain
              }
            >
              <Mail size={17} aria-hidden="true" />
              {pending ? "Sending…" : isResend ? "Resend invoice email" : "Send invoice"}
            </button>
            <button
              className="button button-secondary"
              type="submit"
              formAction={testFormAction}
              data-test-send="true"
              disabled={!draftReady || pending || testPending}
            >
              <Mail size={17} aria-hidden="true" />
              {testPending ? "Sending test…" : "Test send invoice"}
            </button>
          </div>
          {testState && (
            <div className="field wide" role={testState.ok ? "status" : "alert"} aria-live="polite">
              <p>{testState.message}</p>
            </div>
          )}
          <dialog
            ref={confirmation}
            className="employee-removal-confirmation"
            role="alertdialog"
            aria-labelledby={`${prefix}-confirm`}
            aria-describedby={`${prefix}-confirm-description`}
            onCancel={(event) => {
              event.preventDefault();
              if (!pending) setConfirmingSend(false);
            }}
            onClose={() => setConfirmingSend(false)}
            onClick={(event) => {
              if (!pending && event.target === confirmation.current) setConfirmingSend(false);
            }}
          >
            <div className="card-body">
              <p className="employee-removal-eyebrow">Invoice email</p>
              <h2 id={`${prefix}-confirm`}>
                {isResend ? "Resend this invoice?" : "Send this invoice?"}
              </h2>
              <p id={`${prefix}-confirm-description`}>
                {isResend ? (
                  <>
                    Send the existing invoice <strong>{invoice.number}</strong> and the same saved
                    VIR report totals to <strong>{recipients}</strong> again? This does not create a
                    second invoice.
                  </>
                ) : (
                  <>
                    Send invoice <strong>{invoice.number}</strong> to <strong>{recipients}</strong>,
                    with the PDF attached? This sends the email now
                    {isDraft ? " and issues the invoice" : ""}. The app will record it as sent.
                  </>
                )}
              </p>
              <p>
                {includeBcc ? (
                  <>
                    Blind copy: <strong>{invoiceBccEmail}</strong> (hidden from the dealership)
                  </>
                ) : (
                  "No blind copy will be sent."
                )}
              </p>
              <div className="form-footer">
                <button
                  className="button button-secondary"
                  type="button"
                  autoFocus
                  disabled={pending}
                  onClick={() => setConfirmingSend(false)}
                >
                  Cancel
                </button>
                <button
                  className="button"
                  type="submit"
                  disabled={pending}
                  onClick={() => {
                    approvedSend.current = true;
                  }}
                >
                  {pending
                    ? "Sending…"
                    : isResend
                      ? "Confirm and resend invoice"
                      : "Confirm and send invoice"}
                </button>
              </div>
            </div>
          </dialog>
          {state && (
            <div className="field wide" role={state.ok ? "status" : "alert"} aria-live="polite">
              <p>{state.message}</p>
            </div>
          )}
        </form>
      ) : (
        <p className="muted" role={state?.ok && state.sent ? "status" : undefined}>
          {state?.ok && state.sent
            ? state.message
            : (ineligibleMessage ?? "Invoice email is unavailable.")}
        </p>
      )}
    </section>
  );
}
