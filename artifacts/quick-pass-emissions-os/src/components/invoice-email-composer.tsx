"use client";

import { useActionState, useEffect, useId, useRef, useState, useTransition } from "react";
import { Download, Mail } from "lucide-react";
import { addDays } from "@/lib/time";
import {
  buildInvoiceEmail,
  invoiceBccEmail,
  type InvoiceEmailDetails,
} from "@/modules/finance/invoice-email";
import {
  addUnbilledNote,
  editPaymentNote,
  invoicePaymentNoteLimit,
  invoiceSubjectLimit,
  type InvoiceEmailContent,
  previouslyUnbilledSuggestion,
  removeUneditedUnbilledNote,
  type PaymentNote,
} from "@/modules/finance/invoice-email-note";
import { INVOICE_DUE_DAYS_AFTER_ISSUE } from "@/modules/finance/invoice-math";
import {
  sendInvoiceFromGmail,
  sendInvoiceTestToSelf,
  type InvoiceGmailSendState,
} from "@/app/invoice-email-actions";
import { updateDraftInvoiceIssueDate } from "@/app/phase4-actions";
import "./invoice-email-composer.css";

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
  invoiceVersion,
  today = "",
  billingMonth,
  initialEmailContent,
  paymentAuthorizedBeforeSend,
  paymentUrl,
  paymentLinkNeeded,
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
  invoiceVersion?: number;
  today?: string;
  billingMonth?: string | null;
  initialEmailContent?: InvoiceEmailContent | null;
  paymentAuthorizedBeforeSend?: boolean;
  paymentUrl?: string | null;
  paymentLinkNeeded?: boolean;
}) {
  const prefix = useId();
  const confirmation = useRef<HTMLDialogElement>(null);
  const approvedSend = useRef(false);
  const [confirmingSend, setConfirmingSend] = useState(false);
  const [selectedIssueDate, setSelectedIssueDate] = useState(issueDate);
  const [issueDateSaveState, setIssueDateSaveState] = useState<{
    date: string;
    ok: boolean;
    message: string;
  } | null>(null);
  const [issueDateSaving, startIssueDateSave] = useTransition();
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
  const [selectedRecipients, setSelectedRecipients] = useState(() => {
    const primaryEmail = emailContacts[0]?.email.trim();
    return primaryEmail ? [primaryEmail] : [];
  });
  const [additionalRecipients, setAdditionalRecipients] = useState("");
  const initialUnbilledSuggestion =
    !isResend && (isDraft || paymentAuthorizedBeforeSend)
      ? previouslyUnbilledSuggestion(billingMonth, issueDate)
      : null;
  const basePaymentNote: PaymentNote = {
    text: initialEmailContent?.paymentInstructions ?? "",
  };
  const defaultIncludeUnbilledNote =
    !!initialUnbilledSuggestion &&
    addUnbilledNote(basePaymentNote, initialUnbilledSuggestion).text.length <=
      invoicePaymentNoteLimit;
  const [paymentNote, setPaymentNote] = useState<PaymentNote>(() =>
    defaultIncludeUnbilledNote && initialUnbilledSuggestion
      ? addUnbilledNote(basePaymentNote, initialUnbilledSuggestion)
      : basePaymentNote,
  );
  const [subject, setSubject] = useState<string | null>(initialEmailContent?.subject || null);
  const [includeUnbilledNote, setIncludeUnbilledNote] = useState(defaultIncludeUnbilledNote);
  const unbilledSuggestion =
    !isResend && (isDraft || paymentAuthorizedBeforeSend)
      ? previouslyUnbilledSuggestion(billingMonth, selectedIssueDate)
      : null;
  const unbilledNoteTooLong =
    !!unbilledSuggestion &&
    addUnbilledNote(paymentNote, unbilledSuggestion).text.length > invoicePaymentNoteLimit;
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
      subject: subject ?? undefined,
      paymentInstructions: paymentNote.text,
      senderName,
      senderEmail,
      senderPhone,
    },
    paymentUrl === undefined ? testState?.previewPaymentUrl : (paymentUrl ?? undefined),
  );
  const draftReady = !!senderEmail.trim();
  const balanceDue = isResend && (invoice.paidCents ?? 0) > 0 && invoice.remainingCents > 0;
  const sendMode = isResend ? "RESEND" : isReissue ? "REISSUE" : "ISSUE";
  const futureIssueDate = isDraft && !!today && selectedIssueDate > today;

  function changeIssueDate(value: string) {
    setSelectedIssueDate(value);
    if (includeUnbilledNote && !previouslyUnbilledSuggestion(billingMonth, value)) {
      setIncludeUnbilledNote(false);
      setPaymentNote(removeUneditedUnbilledNote);
    }
    setIssueDateSaveState(null);
    if (!isDraft || invoiceVersion === undefined || !today || value <= today || value === issueDate)
      return;

    const formData = new FormData();
    formData.set("id", invoiceId);
    formData.set("version", String(invoiceVersion));
    formData.set("issueDate", value);
    startIssueDateSave(async () => {
      const result = await updateDraftInvoiceIssueDate({ ok: false, message: "" }, formData);
      setIssueDateSaveState({
        date: value,
        ok: result.ok === true,
        message: result.message ?? "Unable to save the issue date. Refresh and try again.",
      });
    });
  }

  return (
    <section className="neat-invoice" aria-labelledby={`${prefix}-heading`}>
      <header className="neat-invoice__top">
        <div>
          <p className="neat-invoice__eyebrow">
            {sender.name.toUpperCase()} <span>•</span> INVOICE
          </p>
          <h2 id={`${prefix}-heading`}>{isResend ? "Resend invoice" : "Send invoice"}</h2>
          <p className="neat-invoice__dealer">
            {invoice.dealershipName} <span>·</span> {invoice.number}
          </p>
        </div>
        <div className="neat-invoice__amount">
          <small>Balance due</small>
          <strong>
            {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
              invoice.remainingCents / 100,
            )}
          </strong>
        </div>
      </header>
      {eligible ? (
        <form
          className="neat-invoice__form"
          action={formAction}
          onSubmit={(event) => {
            if (futureIssueDate || issueDateSaving) {
              event.preventDefault();
              return;
            }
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
          {(isResend || isReissue) && resendRequestId && (
            <input type="hidden" name="resendRequestId" value={resendRequestId} />
          )}

          <div className="neat-invoice__quick-row">
            {isDraft && (
              <div className="neat-invoice__date">
                <label htmlFor={`${prefix}-issue-date`}>Invoice issue date</label>
                <input
                  id={`${prefix}-issue-date`}
                  type="date"
                  name="issueDate"
                  value={selectedIssueDate}
                  min={minIssueDate}
                  max={maxIssueDate}
                  required
                  disabled={issueDateSaving}
                  onChange={(event) => changeIssueDate(event.currentTarget.value)}
                />
              </div>
            )}
            <a
              className="neat-invoice__pdf"
              href={`/api/invoices/${encodeURIComponent(invoiceId)}/pdf`}
              download
            >
              <Download size={16} aria-hidden="true" /> Download PDF
            </a>
          </div>
          {futureIssueDate && (
            <p
              className={
                issueDateSaveState?.date === selectedIssueDate && !issueDateSaveState.ok
                  ? "neat-invoice__result"
                  : "neat-invoice__hint"
              }
              role={
                issueDateSaveState?.date === selectedIssueDate && !issueDateSaveState.ok
                  ? "alert"
                  : "status"
              }
            >
              {issueDateSaving
                ? "Saving the future issue date…"
                : issueDateSaveState?.date === selectedIssueDate && issueDateSaveState.ok
                  ? `${issueDateSaveState.message} It will be approved when the scheduled job runs on or after the issue date; no email is sent automatically.`
                  : issueDateSaveState?.date === selectedIssueDate
                    ? issueDateSaveState.message
                    : "This stays in draft until the scheduled job runs on or after the issue date, then becomes Approved. No email is sent automatically."}
            </p>
          )}

          <fieldset className="neat-invoice__recipients">
            <legend className="neat-invoice__legend">Send to</legend>
            <div className="neat-invoice__section-head">
              {emailContacts.length > 1 && (
                <button
                  className="neat-invoice__text-button"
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
              )}
            </div>
            {emailContacts.length ? (
              <div className="neat-invoice__contact-list">
                {emailContacts.map((contact, index) => {
                  const email = contact.email.trim();
                  const checked = selectedRecipients.some(
                    (recipient) => recipient.toLowerCase() === email.toLowerCase(),
                  );
                  return (
                    <label className="neat-invoice__contact" key={`${email}-${index}`}>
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
                      <span className="neat-invoice__checkmark" aria-hidden="true" />
                      <span className="neat-invoice__contact-copy">
                        <strong>{contact.name}</strong>
                        <small>
                          {contact.purpose ? `${contact.purpose} · ` : ""}
                          {email}
                        </small>
                      </span>
                    </label>
                  );
                })}
              </div>
            ) : (
              <p className="neat-invoice__hint">Add an email address below to send this invoice.</p>
            )}
            {selectedRecipients.map((email, index) => (
              <input key={`${email}-${index}`} type="hidden" name="recipients" value={email} />
            ))}
          </fieldset>

          <details className="neat-invoice__optional">
            <summary>
              More email options <span>Note, signature, recipients and BCC</span>
            </summary>
            <div className="neat-invoice__optional-content">
              <div className="neat-invoice__field">
                <label htmlFor={`${prefix}-additional-recipients`}>
                  Additional email addresses (optional)
                </label>
                <input
                  id={`${prefix}-additional-recipients`}
                  name="additionalRecipients"
                  type="text"
                  inputMode="email"
                  maxLength={6000}
                  placeholder="name@dealership.com, another@dealership.com"
                  value={additionalRecipients}
                  onChange={(event) => setAdditionalRecipients(event.target.value)}
                />
              </div>
              <div className="neat-invoice__field">
                <label htmlFor={`${prefix}-payment`}>Additional payment note (optional)</label>
                {unbilledSuggestion && (
                  <>
                    <label className="neat-invoice__bcc">
                      <input
                        type="checkbox"
                        checked={includeUnbilledNote}
                        disabled={!includeUnbilledNote && unbilledNoteTooLong}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          setIncludeUnbilledNote(checked);
                          setPaymentNote((note) =>
                            checked
                              ? addUnbilledNote(note, unbilledSuggestion)
                              : removeUneditedUnbilledNote(note),
                          );
                        }}
                      />
                      <span>Includes previously unbilled inspections</span>
                    </label>
                    {!includeUnbilledNote && unbilledNoteTooLong && (
                      <p className="neat-invoice__hint">
                        Shorten your note to make room for the suggested paragraph.
                      </p>
                    )}
                  </>
                )}
                <textarea
                  id={`${prefix}-payment`}
                  name="paymentInstructions"
                  maxLength={invoicePaymentNoteLimit}
                  rows={includeUnbilledNote || paymentNote.text.length > 160 ? 6 : 2}
                  value={paymentNote.text}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setPaymentNote((note) => editPaymentNote(note, value));
                  }}
                />
              </div>
              <div className="neat-invoice__signature-grid">
                <div className="neat-invoice__field">
                  <label htmlFor={`${prefix}-sender-name`}>Name in signature</label>
                  <input
                    id={`${prefix}-sender-name`}
                    name="senderName"
                    maxLength={160}
                    placeholder="Your name"
                    value={senderName}
                    onChange={(event) => setSenderName(event.target.value)}
                  />
                </div>
                <div className="neat-invoice__field">
                  <label htmlFor={`${prefix}-sender-phone`}>
                    Phone <span>Optional</span>
                  </label>
                  <input
                    id={`${prefix}-sender-phone`}
                    name="senderPhone"
                    type="tel"
                    maxLength={50}
                    placeholder="(555) 555-5555"
                    value={senderPhone}
                    onChange={(event) => setSenderPhone(event.target.value)}
                  />
                </div>
              </div>
              <div className="neat-invoice__sender-row">
                <div className="neat-invoice__field neat-invoice__fixed-sender">
                  <label htmlFor={`${prefix}-sender-email`}>From</label>
                  <input
                    id={`${prefix}-sender-email`}
                    type="email"
                    maxLength={254}
                    required
                    value={senderEmail}
                    readOnly
                  />
                </div>
                <label className="neat-invoice__bcc">
                  <input
                    name="includeBcc"
                    type="checkbox"
                    checked={includeBcc}
                    onChange={(event) => setIncludeBcc(event.currentTarget.checked)}
                  />
                  <span>
                    Blind copy <strong>{invoiceBccEmail}</strong>
                  </span>
                </label>
              </div>
            </div>
          </details>

          <div className="neat-invoice__subject">
            <label htmlFor={`${prefix}-subject`}>Subject</label>
            <input
              id={`${prefix}-subject`}
              maxLength={invoiceSubjectLimit}
              value={subject ?? emailPreview.subject}
              onChange={(event) => setSubject(event.currentTarget.value)}
            />
            <input type="hidden" name="subject" value={subject ?? ""} />
          </div>
          <details className="neat-invoice__preview">
            <summary>Preview email</summary>
            <label className="sr-only" htmlFor={`${prefix}-body`}>
              Invoice email preview
            </label>
            <p className="neat-invoice__hint">Subject: {emailPreview.subject}</p>
            <textarea
              id={`${prefix}-body`}
              readOnly
              value={
                draftReady
                  ? emailPreview.body
                  : "Complete the sender details to preview your message."
              }
              rows={12}
            />
          </details>

          <footer className="neat-invoice__footer">
            {paymentLinkNeeded && (
              <p role="status">
                Create a link for the remaining balance in the Payments panel before sending.
              </p>
            )}
            <div className="neat-invoice__actions">
              <button
                className="neat-invoice__send"
                type="submit"
                name="sendMode"
                value={sendMode}
                disabled={
                  !draftReady ||
                  paymentLinkNeeded ||
                  !recipientList.length ||
                  pending ||
                  issueDateSaving ||
                  futureIssueDate ||
                  !!state?.ok ||
                  confirmingSend ||
                  !!state?.uncertain
                }
              >
                <Mail size={16} aria-hidden="true" />
                {pending
                  ? "Sending…"
                  : balanceDue
                    ? "Send balance-due email"
                    : isResend
                      ? "Resend invoice"
                      : "Send invoice"}
              </button>
              <button
                className="neat-invoice__test"
                type="submit"
                formAction={testFormAction}
                data-test-send="true"
                disabled={
                  !draftReady ||
                  paymentLinkNeeded ||
                  pending ||
                  testPending ||
                  issueDateSaving ||
                  futureIssueDate
                }
              >
                {testPending ? "Sending test…" : "Send a test"}
              </button>
            </div>
            <p>Sent from {senderEmail} with the invoice PDF attached.</p>
            {invoice.remainingCents > 0 && (
              <p>Test emails go only to Quick Pass. Their links accept real payment.</p>
            )}
          </footer>
          {testState && (
            <div
              className="neat-invoice__result"
              role={testState.ok ? "status" : "alert"}
              aria-live="polite"
            >
              {testState.message}
            </div>
          )}
          <dialog
            ref={confirmation}
            className="neat-invoice__dialog"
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
            <div className="neat-invoice__dialog-body">
              <p className="neat-invoice__eyebrow">READY TO SEND</p>
              <h2 id={`${prefix}-confirm`}>
                {balanceDue
                  ? "Send this balance-due email?"
                  : isResend
                    ? "Resend this invoice?"
                    : "Send this invoice?"}
              </h2>
              <p id={`${prefix}-confirm-description`}>
                {isResend ? (
                  <>
                    Send existing invoice <strong>{invoice.number}</strong> to{" "}
                    <strong>{recipients}</strong> again? This will not create another invoice.
                  </>
                ) : (
                  <>
                    Send <strong>{invoice.number}</strong> to <strong>{recipients}</strong> with the
                    PDF attached?{isDraft ? " This will also issue the invoice." : ""}
                  </>
                )}
              </p>
              <p className="neat-invoice__dialog-bcc">
                {includeBcc ? (
                  <>
                    Blind copy: <strong>{invoiceBccEmail}</strong>
                  </>
                ) : (
                  "No blind copy will be sent."
                )}
              </p>
              <div className="neat-invoice__dialog-actions">
                <button
                  className="neat-invoice__test"
                  type="button"
                  autoFocus
                  disabled={pending}
                  onClick={() => setConfirmingSend(false)}
                >
                  Cancel
                </button>
                <button
                  className="neat-invoice__send"
                  type="submit"
                  disabled={pending}
                  onClick={() => {
                    approvedSend.current = true;
                  }}
                >
                  {pending ? "Sending…" : isResend ? "Confirm and resend" : "Confirm and send"}
                </button>
              </div>
            </div>
          </dialog>
          {state && (
            <div
              className="neat-invoice__result"
              role={state.ok ? "status" : "alert"}
              aria-live="polite"
            >
              {state.message}
            </div>
          )}
        </form>
      ) : (
        <div className="neat-invoice__unavailable">
          <p role={state?.ok && state.sent ? "status" : undefined}>
            {state?.ok && state.sent
              ? state.message
              : (ineligibleMessage ?? "Invoice email is unavailable.")}
          </p>
          <a
            className="neat-invoice__pdf"
            href={`/api/invoices/${encodeURIComponent(invoiceId)}/pdf`}
            download
          >
            <Download size={16} aria-hidden="true" /> Download PDF
          </a>
        </div>
      )}
    </section>
  );
}
