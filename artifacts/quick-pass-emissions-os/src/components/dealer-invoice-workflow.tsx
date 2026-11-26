"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Temporal } from "@js-temporal/polyfill";
import { useRouter } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import * as actions from "@/app/phase4-actions";
import { DealerVirUpload } from "@/components/dealer-vir-upload";
import {
  calculateInvoiceTotals,
  INVOICE_DUE_DAYS_AFTER_ISSUE,
} from "@/modules/finance/invoice-math";
import "./invoice-builder.css";

type SavedService = {
  id: string;
  date: string;
  description: string;
  quantity: number;
  unitCents: number;
  virReportCount: number;
  reference?: string;
};
const STEPS = ["Add services", "Review invoice", "Save draft"];
const PAGE_SIZE = 20;
const SELECTION_LIMIT = 100;
function money(cents: number) {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export function DealerInvoiceWorkflow({
  dealershipId,
  dealershipName = "Selected dealership",
  billingAddress = "",
  billingContacts = [],
  termsReference = "",
  termsDays = null,
  services,
  taxBps,
  termsReady,
  issueDate,
  returnTo = "/invoices",
  persistenceKey,
  resumeUploadId,
}: {
  dealershipId: string;
  dealershipName?: string;
  billingAddress?: string;
  billingContacts?: { name: string; email: string; phone?: string; purpose: string }[];
  termsReference?: string;
  termsDays?: number | null;
  services: SavedService[];
  taxBps: number | null;
  termsReady: boolean;
  issueDate: string;
  returnTo?: string;
  persistenceKey?: string;
  resumeUploadId?: string;
}) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(issueDate);
  const [notes, setNotes] = useState("");
  const [search, setSearch] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [page, setPage] = useState(1);
  const [restored, setRestored] = useState(!persistenceKey);
  const storageKey = persistenceKey ? `qp-invoice-builder:${persistenceKey}` : null;
  useEffect(() => {
    if (!storageKey) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || "null");
      if (saved && saved.savedAt > Date.now() - 4 * 60 * 60 * 1000) {
        // Restore only user input, not cached account/billing data.
        if (Array.isArray(saved.ids)) {
          // eslint-disable-next-line react-hooks/set-state-in-effect -- Restore tab-only input after hydration.
          setSelectedIds(saved.ids.filter((v: unknown) => typeof v === "string").slice(0, 100));
        }
        if (typeof saved.issueDate === "string") setInvoiceDate(saved.issueDate);
        if (typeof saved.number === "string") setInvoiceNumber(saved.number);
        if (typeof saved.notes === "string") setNotes(saved.notes);
      }
    } catch {
      /* Tab storage may be disabled. In-memory editing still works. */
    }
    setRestored(true);
  }, [storageKey]);
  useEffect(() => {
    if (!storageKey || !restored) return;
    try {
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({
          ids: selectedIds,
          issueDate: invoiceDate,
          number: invoiceNumber,
          notes,
          savedAt: Date.now(),
        }),
      );
    } catch {
      /* Saving the actual invoice remains server-backed. */
    }
  }, [storageKey, restored, selectedIds, invoiceDate, invoiceNumber, notes]);

  const availableIds = new Set(services.map((service) => service.id));
  const missingIds = selectedIds.filter((id) => !availableIds.has(id));
  const selected = services.filter((service) => selectedIds.includes(service.id));
  const filtered = useMemo(
    () =>
      services.filter(
        (service) =>
          (!start || service.date >= start) &&
          (!end || service.date <= end) &&
          (!search ||
            `${service.description} ${service.reference ?? ""} ${service.date}`
              .toLowerCase()
              .includes(search.toLowerCase())),
      ),
    [services, start, end, search],
  );
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  let amounts = { subtotalCents: 0, taxCents: 0, totalCents: 0 };
  let calculationError = "";
  try {
    if (selected.length) amounts = calculateInvoiceTotals(selected, taxBps ?? 0);
  } catch (error) {
    calculationError = error instanceof Error ? error.message : "Review the invoice amounts.";
  }
  const { subtotalCents: subtotal, taxCents: tax, totalCents: total } = amounts;
  const overflow = !!calculationError;
  let dueDate = "";
  try {
    dueDate = Temporal.PlainDate.from(invoiceDate)
      .add({ days: INVOICE_DUE_DAYS_AFTER_ISSUE })
      .toString();
  } catch {
    /* Invalid date blocks progression below. */
  }
  const hasServiceAfterIssueDate = selected.some((service) => service.date > invoiceDate);
  const ready =
    restored &&
    selected.length > 0 &&
    !missingIds.length &&
    termsReady &&
    !!dueDate &&
    invoiceDate <= issueDate &&
    !hasServiceAfterIssueDate &&
    !overflow;
  const builderPath = `/invoices/new?dealershipId=${encodeURIComponent(dealershipId)}&from=${encodeURIComponent(returnTo)}`;
  const settingsPath = `/dealerships/${dealershipId}?section=billing&from=${encodeURIComponent(builderPath)}#billing-terms`;

  function toggle(id: string, checked: boolean) {
    setSelectedIds((ids) =>
      checked
        ? ids.includes(id) || ids.length >= SELECTION_LIMIT
          ? ids
          : [...ids, id]
        : ids.filter((value) => value !== id),
    );
  }
  const totals = (
    <dl className="invoice-builder-totals">
      <div>
        <dt>Subtotal</dt>
        <dd>{money(subtotal)}</dd>
      </div>
      <div>
        <dt>Tax {taxBps !== null ? `(${taxBps / 100}%)` : ""}</dt>
        <dd>{taxBps === null ? "Not configured" : money(tax)}</dd>
      </div>
      <div>
        <dt>Total</dt>
        <dd>{money(total)}</dd>
      </div>
    </dl>
  );
  const billing = (
    <section className="invoice-builder-billing" aria-label="Billing information for this draft">
      <div>
        <h3>Bill to {dealershipName}</h3>
        <p className="preserve-lines">
          {billingAddress || "No billing address saved. Add it in Billing settings."}
        </p>
        {billingContacts.map((contact, index) => (
          <p key={`${contact.email}:${index}`}>
            {contact.name} · {contact.purpose}
            <br />
            {contact.email || "No email saved"}
            {contact.phone && (
              <>
                <br />
                {contact.phone}
              </>
            )}
          </p>
        ))}
        {!billingContacts.length && <p>No active billing contact saved. Add one before sending.</p>}
        <Link href={settingsPath}>Billing settings</Link>
      </div>
      <div>
        <p>
          Issue date: <strong>{invoiceDate || "Choose a date"}</strong>
        </p>
        <p>
          Due date: <strong>{dueDate || "Not set"}</strong>
        </p>
        <p className="muted">
          15 calendar days after issue. These billing details are saved as the draft snapshot.
        </p>
        <p>Recorded billing authorization: {termsReference || "Not configured"}</p>
        <p className="muted">
          Recorded account terms: {termsDays === null ? "Not configured" : `${termsDays} days`}. The
          15-day invoice due-date rule takes precedence.
        </p>
      </div>
    </section>
  );
  const lines = (
    <div className="table-scroll">
      <table>
        <caption className="sr-only">Selected invoice services</caption>
        <thead>
          <tr>
            <th>Date / service</th>
            <th>Quantity</th>
            <th>Rate</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {selected.map((service) => (
            <tr key={service.id}>
              <td>
                {service.date}
                <small>{service.description}</small>
              </td>
              <td>{service.quantity}</td>
              <td>{money(service.unitCents)}</td>
              <td>{money(service.quantity * service.unitCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <section
      className="card card-body space-top dealer-invoice-wizard"
      id="create-invoice"
      inert={!restored}
      aria-busy={!restored}
    >
      <div className="dealer-invoice-heading">
        <div>
          <p className="dealer-invoice-eyebrow">CREATE INVOICE · {dealershipName}</p>
          <h2>{STEPS[step - 1]}</h2>
        </div>
      </div>
      <ol className="dealer-invoice-steps" aria-label="Invoice creation progress">
        {STEPS.map((label, index) => (
          <li
            key={label}
            className={step === index + 1 ? "is-current" : index + 1 < step ? "is-complete" : ""}
            aria-current={step === index + 1 ? "step" : undefined}
          >
            <span>{index + 1}</span>
            {label}
          </li>
        ))}
      </ol>
      {!termsReady && (
        <p className="notice warning" role="alert">
          Owner-authorized billing terms and tax are missing. Only an owner can configure them.{" "}
          <Link href={settingsPath}>Open Billing settings</Link>
        </p>
      )}
      {!!missingIds.length && (
        <div className="notice warning" role="alert">
          <p>
            {missingIds.length} selected service(s) are no longer eligible. They may have been
            billed or voided. Other selections and inputs were kept.
          </p>
          <button
            className="button button-outline"
            type="button"
            onClick={() => setSelectedIds((ids) => ids.filter((id) => availableIds.has(id)))}
          >
            Remove unavailable selections
          </button>
        </div>
      )}
      {step === 1 && (
        <>
          <p className="muted">
            Upload and save reviewed VIRs above, or check saved services below. Nothing is added to
            the invoice until you select it. Up to 100 service rows can be selected per invoice;
            your selections stay selected across pages.
          </p>
          <section className="invoice-builder-upload" aria-label="Add inspection reports">
            <div>
              <h3>
                {resumeUploadId
                  ? "Finish reviewing an uploaded report"
                  : "Need to add inspection reports?"}
              </h3>
              <p>
                Upload VIR PDFs and review the extracted services. After you save the review,
                eligible services appear below. They are not selected for this invoice
                automatically.
              </p>
            </div>
            <DealerVirUpload dealershipId={dealershipId} resumeUploadId={resumeUploadId} />
          </section>
          <div className="invoice-builder-filters">
            <label className="field">
              <span>Filter saved services (optional)</span>
              <input
                type="search"
                placeholder="Service name, VIR reference, or date"
                value={search}
                maxLength={160}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
              <small>
                Leave blank to see every eligible service. This only filters the list; it does not
                add or remove invoice lines.
              </small>
            </label>
            <label className="field">
              <span>Service date from</span>
              <input
                type="date"
                value={start}
                onChange={(e) => {
                  setStart(e.target.value);
                  setPage(1);
                }}
              />
            </label>
            <label className="field">
              <span>Service date through</span>
              <input
                type="date"
                value={end}
                onChange={(e) => {
                  setEnd(e.target.value);
                  setPage(1);
                }}
              />
            </label>
          </div>
          {start && end && start > end && (
            <p className="notice warning">Choose an end date on or after the start date.</p>
          )}
          <p role="status">
            <strong>{selectedIds.length} selected</strong> · Running subtotal {money(subtotal)} ·{" "}
            {filtered.length} matching services
          </p>
          {!!visible.length && (
            <button
              className="button button-outline"
              type="button"
              onClick={() =>
                setSelectedIds((ids) =>
                  [...new Set([...ids, ...visible.map((service) => service.id)])].slice(
                    0,
                    SELECTION_LIMIT,
                  ),
                )
              }
            >
              Select this page
            </button>
          )}
          {!!selectedIds.length && (
            <button
              className="button button-outline"
              type="button"
              onClick={() => setSelectedIds([])}
            >
              Clear selection
            </button>
          )}
          <div className="dealer-invoice-service-list">
            {visible.map((service) => (
              <label className="dealer-invoice-service" key={service.id}>
                <input
                  type="checkbox"
                  checked={selectedIds.includes(service.id)}
                  disabled={!selectedIds.includes(service.id) && selectedIds.length >= 100}
                  onChange={(e) => toggle(service.id, e.target.checked)}
                />
                <span className="dealer-invoice-service-main">
                  <strong>{service.date}</strong>
                  <span>{service.description}</span>
                  {service.reference && <small>{service.reference}</small>}
                </span>
                <span className="dealer-invoice-service-amount">
                  {service.quantity} × {money(service.unitCents)}
                  <strong>{money(service.quantity * service.unitCents)}</strong>
                </span>
              </label>
            ))}
          </div>
          {!visible.length && (
            <div className="dealer-invoice-empty">
              <h3>
                {services.length
                  ? "No services match these filters"
                  : "No eligible unbilled services"}
              </h3>
              <p>
                {services.length
                  ? "Clear or adjust the service search and dates."
                  : "Services already billed or voided cannot be selected. Upload and review VIR PDFs above, or record a completed service."}
              </p>
              {!services.length && (
                <Link
                  className="button button-outline"
                  href={`/dealerships/${dealershipId}?section=services&from=${encodeURIComponent(builderPath)}#record-service`}
                >
                  Record completed service
                </Link>
              )}
            </div>
          )}
          <div className="invoice-builder-pages" aria-label="Service pages">
            <button
              type="button"
              className="button button-outline"
              disabled={currentPage === 1}
              onClick={() => setPage(currentPage - 1)}
            >
              Previous services
            </button>
            <span>
              Page {currentPage} of {pages}
            </span>
            <button
              type="button"
              className="button button-outline"
              disabled={currentPage >= pages}
              onClick={() => setPage(currentPage + 1)}
            >
              Next services
            </button>
          </div>
          <div className="dealer-invoice-step-actions">
            <span>{money(subtotal)} subtotal</span>
            <button
              className="button"
              type="button"
              disabled={!selected.length || !!missingIds.length}
              onClick={() => setStep(2)}
            >
              Review invoice
            </button>
          </div>
        </>
      )}
      {step === 2 && (
        <>
          <div className="invoice-builder-filters">
            <label className="field">
              <span>Invoice issue date</span>
              <input
                type="date"
                value={invoiceDate}
                max={issueDate}
                required
                onChange={(e) => setInvoiceDate(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Invoice number · optional</span>
              <input
                value={invoiceNumber}
                maxLength={40}
                placeholder={`QP-${invoiceDate.slice(0, 4)}-0001`}
                onChange={(e) => setInvoiceNumber(e.target.value)}
              />
              <small>Leave blank for the next yearly number.</small>
            </label>
            <label className="field">
              <span>Invoice notes · optional</span>
              <textarea value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
            </label>
          </div>
          {hasServiceAfterIssueDate && (
            <p role="alert" className="notice warning">
              A selected service is dated after the issue date. Change the date or remove that
              service.
            </p>
          )}
          {invoiceDate > issueDate && (
            <p role="alert" className="notice warning">
              The issue date cannot be in the future.
            </p>
          )}
          {overflow && (
            <p role="alert" className="notice warning">
              This selection exceeds the supported invoice amount. Select fewer services.
            </p>
          )}
          {billing}
          {lines}
          {totals}
          <div className="dealer-invoice-step-actions">
            <button className="button button-outline" type="button" onClick={() => setStep(1)}>
              Back to services
            </button>
            <button className="button" type="button" disabled={!ready} onClick={() => setStep(3)}>
              Continue to save draft
            </button>
          </div>
        </>
      )}
      {step === 3 && (
        <>
          {billing}
          {lines}
          {totals}
          <p>
            Invoice number: {invoiceNumber || "Next available yearly number, assigned when saved."}
          </p>
          {notes && <p className="preserve-lines">Notes: {notes}</p>}
          <p className="notice">
            Saving reserves these service rows and opens the actual draft. It does not approve,
            email, issue, or charge this invoice.
          </p>
          {ready ? (
            <ActionForm action={actions.createInvoice} submit="Save draft">
              <input type="hidden" name="dealershipId" value={dealershipId} />
              <input type="hidden" name="issueDate" value={invoiceDate} />
              <input type="hidden" name="number" value={invoiceNumber} />
              <input type="hidden" name="notes" value={notes} />
              <input type="hidden" name="returnTo" value={returnTo} />
              {selectedIds.map((id) => (
                <input key={id} type="hidden" name="serviceIds" value={id} />
              ))}
            </ActionForm>
          ) : (
            <p className="notice warning">
              Resolve the date, selection, or billing warning before saving.
            </p>
          )}
          <div className="dealer-invoice-step-actions">
            <button className="button button-outline" type="button" onClick={() => setStep(2)}>
              Back to review
            </button>
            <button
              className="button button-outline"
              type="button"
              onClick={() => {
                router.refresh();
                setStep(1);
              }}
            >
              Refresh service eligibility
            </button>
          </div>
          <p className="muted">
            If saving reports that a service changed, refresh eligibility. Your date, number, notes,
            and other selections are kept.
          </p>
        </>
      )}
    </section>
  );
}
