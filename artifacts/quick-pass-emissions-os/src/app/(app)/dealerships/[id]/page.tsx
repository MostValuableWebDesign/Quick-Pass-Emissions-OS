import { RecordLink } from "@/components/record-link";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/access";
import { collectionBusinessDate } from "@/modules/collections/accounts";
import { dealerDetail } from "@/modules/finance/service";
import { receivable } from "@/modules/finance/rules";
import { Empty, PageHeader } from "@/components/shared";
import { ActionForm, Field } from "@/components/action-form";
import { DemoNotice, RecordId, TextField, Reason, Money } from "@/components/phase3";
import { AmountField } from "@/components/finance";
import { DealershipFields } from "@/components/dealership-fields";
import { ContactPhoneField } from "@/components/contact-phone-field";
import { DirectoryAddDialog } from "@/components/directory-add-dialog";
import * as actions from "@/app/phase4-actions";
import { INVOICE_DUE_DAYS_AFTER_ISSUE } from "@/modules/finance/rules";
import { DealerVirUpload } from "@/components/dealer-vir-upload";
import Link from "next/link";
import { safeReturnPath } from "@/lib/navigation";
import { Figure, StatusPill } from "@/components/billing-workspace";
const sections = [
  { id: "overview", label: "Overview" },
  { id: "services", label: "Unbilled services" },
  { id: "invoices", label: "Invoices" },
  { id: "contacts", label: "Contacts" },
  { id: "vir", label: "VIR uploads" },
  { id: "billing", label: "Billing settings" },
] as const;

export default async function Dealer({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ section?: string; from?: string }>;
}) {
  const actor = await currentUser(),
    data = await dealerDetail(actor.id, (await params).id),
    d = data.dealer;
  if (!d) notFound();
  const query = await searchParams,
    requestedSection = query.section,
    origin = safeReturnPath(query.from, actor.role),
    originParam = origin ? `&from=${encodeURIComponent(origin)}` : "";
  const management = true,
    unbilled = data.unbilled,
    section = sections.find((item) => item.id === requestedSection)?.id ?? "overview",
    asOf = await collectionBusinessDate(actor.id),
    latestInvoice = d.invoices[0],
    latestSummary = latestInvoice
      ? receivable(
          { ...latestInvoice, state: latestInvoice.approvedAt ? latestInvoice.state : "DRAFT" },
          latestInvoice.payments,
          asOf,
        )
      : null,
    primaryContact = d.contacts.find((contact) => contact.active) ?? null,
    extra = data as { unbilledCount?: number; unbilledTotalCents?: number },
    unbilledCount = extra.unbilledCount ?? unbilled.length,
    unbilledTotalCents =
      extra.unbilledTotalCents ?? unbilled.reduce((sum, s) => sum + s.quantity * s.unitCents, 0),
    termsReady = !!d.termsAuthorizedAt && d.termsDays !== null && d.taxBps !== null,
    newInvoiceHref = `/invoices/new?dealershipId=${encodeURIComponent(d.id)}`,
    tab = (id: string) => `/dealerships/${d.id}?section=${id}${originParam}`;
  return (
    <>
      <PageHeader
        title={d.name}
        description={d.active ? "Active dealership partner" : "Archived dealership"}
      >
        {d.active && (
          <>
            <DealerVirUpload dealershipId={d.id} />
            <RecordLink className="button button-primary" href={newInvoiceHref}>
              Create invoice
            </RecordLink>
          </>
        )}
        <Link className="button button-outline" href={`/invoices/collections/${d.id}`}>
          Collections account
        </Link>
        {d.active ? (
          <ActionForm
            action={actions.saveDealer}
            submit="Archive dealership"
            className="inline-form"
            confirmEyebrow="Dealership partnership"
            confirmTitle="Archive this dealership?"
            confirmConfirmLabel="Archive dealership"
            confirmCancelLabel="Keep active"
            confirmOnSubmit={`Archive ${d.name}? It will leave the active partner list and cannot receive new invoices. Existing services, invoices, and payments will remain in history. You can restore it later.`}
          >
            <RecordId id={d.id} version={d.version} />
            <input type="hidden" name="name" value={d.name} />
            <input type="hidden" name="notes" value={d.notes} />
            <input type="hidden" name="active" value="false" />
          </ActionForm>
        ) : (
          <ActionForm
            action={actions.saveDealer}
            submit="Restore dealership"
            className="inline-form"
          >
            <RecordId id={d.id} version={d.version} />
            <input type="hidden" name="name" value={d.name} />
            <input type="hidden" name="notes" value={d.notes} />
            <input type="hidden" name="active" value="true" />
          </ActionForm>
        )}
      </PageHeader>
      <DemoNotice demo={data.demo} />
      <div className="dealer-workspace">
        <nav className="dealer-section-nav" aria-label="Dealership sections">
          {sections.map((item) => (
            <Link
              key={item.id}
              className="dealer-section-link"
              href={tab(item.id)}
              aria-current={section === item.id ? "page" : undefined}
            >
              {item.label}
              {item.id === "contacts" && <span>{d.contacts.filter((c) => c.active).length}</span>}
              {item.id === "vir" && d.virRecords.length > 0 && <span>{d.virRecords.length}</span>}
              {item.id === "services" && unbilledCount > 0 && <span>{unbilledCount}</span>}
              {item.id === "invoices" && d.invoices.length > 0 && <span>{d.invoices.length}</span>}
            </Link>
          ))}
        </nav>
        <div className="dealer-workspace-content">
          {section === "overview" && (
            <div className="dealer-overview">
              <section className="bw-figures" aria-label="Account summary">
                <Figure
                  label="Balance due"
                  emphasis
                  note={`Issued and draft invoices · through ${asOf}`}
                >
                  <Money cents={d.outstandingCents} />
                </Figure>
                <Figure
                  label="Unbilled work"
                  note={
                    <Link href={tab("services")}>
                      {unbilledCount} service{unbilledCount === 1 ? "" : "s"} ready to bill
                    </Link>
                  }
                >
                  <Money cents={unbilledTotalCents} />
                </Figure>
                <Figure
                  label="Latest invoice"
                  note={
                    latestInvoice ? (
                      <RecordLink href={`/invoices/${latestInvoice.id}`}>
                        {latestInvoice.number}
                      </RecordLink>
                    ) : (
                      "Create one when services are ready"
                    )
                  }
                >
                  {latestSummary ? <StatusPill status={latestSummary.status} /> : "None yet"}
                </Figure>
                <Figure
                  label="Billing terms"
                  note={<Link href={`${tab("billing")}#billing-terms`}>Billing settings</Link>}
                >
                  {termsReady ? `Due in ${INVOICE_DUE_DAYS_AFTER_ISSUE} days` : "Not authorized"}
                </Figure>
              </section>
              <nav className="bw-quick-links" aria-label="Account shortcuts">
                <Link className="button button-outline button-sm" href={tab("contacts")}>
                  Contacts
                </Link>
                <Link className="button button-outline button-sm" href={tab("services")}>
                  Unbilled services ({unbilledCount})
                </Link>
                <Link className="button button-outline button-sm" href={tab("invoices")}>
                  Invoices ({d.invoices.length})
                </Link>
                <Link className="button button-outline button-sm" href={tab("billing")}>
                  Billing settings
                </Link>
              </nav>
              {d.active && (
                <section className="card bw-create-card" aria-label="Next step">
                  <div>
                    <h2>
                      {unbilledCount > 0
                        ? `${unbilledCount} service${unbilledCount === 1 ? "" : "s"} ready to invoice`
                        : "No unbilled services"}
                    </h2>
                    <p className="muted">
                      {!termsReady
                        ? actor.role === "OWNER"
                          ? "Authorize billing terms before drafting invoices."
                          : "The owner must authorize billing terms before invoices can be drafted."
                        : unbilledCount > 0
                          ? "Open the invoice builder to select services and save a draft."
                          : "Upload VIR PDFs or record a completed service to bill this account."}
                    </p>
                  </div>
                  <div className="bw-row-actions">
                    {!termsReady && (
                      <Link
                        className="button button-outline"
                        href={`${tab("billing")}#billing-terms`}
                      >
                        Billing settings
                      </Link>
                    )}
                    <RecordLink className="button button-primary" href={newInvoiceHref}>
                      Create invoice
                    </RecordLink>
                  </div>
                </section>
              )}
              <section className="card dealer-overview-card">
                <div className="dealer-section-heading">
                  <div>
                    <h2>Primary dealership contact</h2>
                    <p className="muted">
                      Used for billing, invoices, and account communications
                    </p>
                  </div>
                  <Link className="button button-outline button-sm" href={tab("contacts")}>
                    All contacts
                  </Link>
                </div>
                {primaryContact ? (
                  <div className="dealer-primary-contact">
                    <strong>{primaryContact.name}</strong>
                    <span>{primaryContact.purpose}</span>
                    <span>
                      {primaryContact.email ? (
                        <a href={`mailto:${primaryContact.email}`}>{primaryContact.email}</a>
                      ) : (
                        "No email saved"
                      )}
                    </span>
                    <span>
                      {primaryContact.phone ? (
                        <a href={`tel:${primaryContact.phone}`}>{primaryContact.phone}</a>
                      ) : (
                        "No phone saved"
                      )}
                    </span>
                  </div>
                ) : (
                  <p>No active contact is saved for this dealership.</p>
                )}
              </section>
              <section className="card dealer-overview-card">
                <div className="dealer-section-heading">
                  <div>
                    <h2>Billing address</h2>
                    <p className="muted">Billing address and account contact information</p>
                  </div>
                  <Link className="button button-outline button-sm" href={tab("billing")}>
                    Billing settings
                  </Link>
                </div>
                <p className="preserve-lines">{d.billingAddress}</p>
                <div className="dealer-contact-actions">
                  {d.phone && <a href={`tel:${d.phone}`}>{d.phone}</a>}
                  {d.email && <a href={`mailto:${d.email}`}>{d.email}</a>}
                </div>
              </section>
            </div>
          )}
          {section === "billing" && (
            <>
              <section className="card card-body">
                <h2>Account & billing details</h2>
                <p className="preserve-lines">{d.billingAddress}</p>
                {d.phone && (
                  <p>
                    <a href={`tel:${d.phone}`}>{d.phone}</a>
                  </p>
                )}
                {d.email && (
                  <p>
                    <a href={`mailto:${d.email}`}>{d.email}</a>
                  </p>
                )}
                <p>{d.notes}</p>
                <details className="bw-edit">
                  <summary>Edit account details</summary>
                  <ActionForm action={actions.saveDealer} submit="Save dealership">
                    <RecordId id={d.id} version={d.version} />
                    <DealershipFields dealer={d} />
                  </ActionForm>
                </details>
              </section>
              <section className="card card-body space-top" id="billing-terms">
                <h2>Authorized billing terms</h2>
                <p>
                  {d.termsDays === null
                    ? "Unconfigured. Owner must confirm terms, rate and tax before drafting invoices."
                    : `Tax ${d.taxBps} basis points (100 = 1%) · Authorized ${d.termsDays}-day account term on file`}
                </p>
                <p className="notice">
                  New invoices are currently due {INVOICE_DUE_DAYS_AFTER_ISSUE} calendar days after
                  the issue date for every dealership. The authorized day count above is the legacy
                  account term kept for the record; it does not change new invoice due dates.
                </p>
                <p>
                  Default service rate: <Money cents={d.defaultRateCents} />
                </p>
                <p>{d.termsReference}</p>
                <p className="muted">
                  Tax applies to the invoice subtotal, rounded half up once. A zero tax rate must be
                  explicitly authorized. Confirm applicable tax with your accountant. New terms
                  affect new drafts; invoice snapshots retain their original terms.
                </p>
                {actor.role !== "OWNER" && (
                  <p className="muted">Only the owner can authorize or change billing terms.</p>
                )}
                {actor.role === "OWNER" && d.active && (
                  <details className="bw-edit">
                    <summary>Authorize billing terms</summary>
                    <ActionForm action={actions.authorizeTerms} submit="Authorize dealership terms">
                      <RecordId id={d.id} version={d.version} />
                      <AmountField
                        label="Payment terms · days after issue"
                        name="termsDays"
                        min={0}
                        max={365}
                        value={d.termsDays}
                      />
                      <AmountField
                        label="Default service rate · integer USD cents"
                        name="defaultRateCents"
                        value={d.defaultRateCents}
                      />
                      <AmountField
                        label="Authorized tax · basis points, 0 explicitly tax-free"
                        name="taxBps"
                        min={0}
                        max={10000}
                        value={d.taxBps}
                      />
                      <TextField
                        name="termsReference"
                        label="Verified contract / tax authorization source"
                        value={d.termsReference ?? ""}
                        area
                      />
                    </ActionForm>
                  </details>
                )}
              </section>
            </>
          )}
          {section === "vir" &&
            (d.virRecords.length ? (
              <section className="space-top">
                {unbilledCount > 0 && (
                  <div className="dealer-unbilled-notice">
                    <div>
                      <strong>
                        {unbilledCount} saved service{unbilledCount === 1 ? "" : "s"} ready for
                        invoice review
                      </strong>
                      <span>
                        These uploaded reports are saved and don’t need to be uploaded again.
                      </span>
                    </div>
                    <RecordLink className="button button-primary" href={newInvoiceHref}>
                      Invoice saved services
                    </RecordLink>
                  </div>
                )}
                <div className="card">
                  <div className="card-heading">
                    <h2>Uploaded VIR inspections</h2>
                  </div>
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Certificate / Test ID</th>
                          <th>Result</th>
                          <th>Billing</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.virRecords.map((report) => {
                          const service = d.services.find((item) => item.id === report.serviceId);
                          const readyService = data.unbilled.find(
                            (item) => item.id === report.serviceId,
                          );
                          return (
                            <tr key={report.id}>
                              <td>{report.date}</td>
                              <td>
                                {report.certificate || report.testNumber}
                                {report.certificate && report.testNumber && (
                                  <small>Test ID {report.testNumber}</small>
                                )}
                              </td>
                              <td>{report.outcome}</td>
                              <td>
                                {report.billing === "FREE" ? (
                                  "Free · not invoiced"
                                ) : service?.invoice ? (
                                  <RecordLink href={`/invoices/${service.invoice.id}`}>
                                    {service.invoice.number}
                                  </RecordLink>
                                ) : readyService ? (
                                  <RecordLink href={newInvoiceHref}>
                                    Ready to invoice · saved report
                                  </RecordLink>
                                ) : service?.voidDate ? (
                                  "Service voided"
                                ) : (
                                  "Saved service"
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
            ) : (
              <Empty
                title="No VIR uploads yet"
                text="Upload dealership inspection reports to review them and prepare billing."
              />
            ))}
          {section === "contacts" && (
            <section className="card card-body dealer-contacts">
              <div className="dealer-section-heading">
                <div>
                  <h2>Contacts</h2>
                  <p className="muted">Billing and service people for this account.</p>
                </div>
                {d.active && (
                  <DirectoryAddDialog title="Add contact">
                    <ActionForm action={actions.saveContact} submit="Add contact">
                      <RecordId />
                      <input type="hidden" name="dealershipId" value={d.id} />
                      <TextField name="name" label="Contact person" />
                      <Field label="Contact email">
                        <input
                          name="email"
                          type="email"
                          autoComplete="email"
                          maxLength={254}
                          placeholder="name@dealership.com"
                        />
                      </Field>
                      <ContactPhoneField label="Contact phone" />
                      <TextField name="purpose" label="Contact responsibility" />
                      <TextField name="source" label="Contact source / checked reference" area />
                    </ActionForm>
                  </DirectoryAddDialog>
                )}
              </div>
              {d.contacts.length ? (
                <div className="dealer-contact-grid">
                  {d.contacts.map((contact) => (
                    <article className="dealer-contact-card" key={contact.id}>
                      <div className="dealer-section-heading">
                        <div>
                          <h3>{contact.name}</h3>
                          <p className="muted">{contact.purpose}</p>
                        </div>
                        <span className={`badge ${contact.active ? "green" : "neutral"}`}>
                          {contact.active ? "Active" : "Archived"}
                        </span>
                      </div>
                      <div className="dealer-contact-links">
                        {contact.email ? (
                          <a href={`mailto:${contact.email}`}>{contact.email}</a>
                        ) : (
                          <span>No email saved</span>
                        )}
                        {contact.phone ? (
                          <a href={`tel:${contact.phone}`}>{contact.phone}</a>
                        ) : (
                          <span>No phone saved</span>
                        )}
                      </div>
                      <details>
                        <summary>Edit contact</summary>
                        <ActionForm action={actions.saveContact} submit="Save contact">
                          <RecordId id={contact.id} version={contact.version} />
                          <input type="hidden" name="dealershipId" value={d.id} />
                          <TextField name="name" label="Contact person" value={contact.name} />
                          <Field label="Contact email">
                            <input
                              name="email"
                              type="email"
                              autoComplete="email"
                              maxLength={254}
                              placeholder="name@dealership.com"
                              defaultValue={contact.email}
                            />
                          </Field>
                          <ContactPhoneField label="Contact phone" value={contact.phone} />
                          <TextField
                            name="purpose"
                            label="Contact responsibility"
                            value={contact.purpose}
                          />
                          <TextField
                            name="source"
                            label="Contact source / checked reference"
                            value={contact.source}
                            area
                          />
                        </ActionForm>
                      </details>
                    </article>
                  ))}
                </div>
              ) : (
                <Empty
                  title="No contacts yet"
                  text="Add a billing or service contact for this account."
                />
              )}
            </section>
          )}
          {section === "services" && (
            <>
              <section className="card bw-create-card" id="create-invoice">
                <div>
                  <h2>
                    {unbilledCount} unbilled service{unbilledCount === 1 ? "" : "s"} ·{" "}
                    <Money cents={unbilledTotalCents} />
                  </h2>
                  <p className="muted">
                    {d.active
                      ? "Select services, review totals, and save a draft in the invoice builder."
                      : "Restore this dealership before creating new invoices."}
                  </p>
                </div>
                {d.active && (
                  <div className="bw-row-actions">
                    <DealerVirUpload dealershipId={d.id} />
                    <RecordLink className="button button-primary" href={newInvoiceHref}>
                      Open invoice builder
                    </RecordLink>
                  </div>
                )}
              </section>
              {d.active && (
                <section className="card card-body space-top bw-anchor-target" id="record-service">
                  <details className="bw-edit">
                    <summary>Record a completed service manually</summary>
                    <p className="muted">
                      For work without a VIR upload. Recorded services become available in the
                      invoice builder.
                    </p>
                    <ActionForm action={actions.recordService} submit="Record service">
                      <input type="hidden" name="dealershipId" value={d.id} />
                      <Field label="Service date">
                        <input type="date" name="date" max={asOf} defaultValue={asOf} required />
                      </Field>
                      <TextField name="description" label="Service description" />
                      <AmountField
                        label="Quantity"
                        name="quantity"
                        min={1}
                        max={100000}
                        value={1}
                      />
                      <AmountField
                        label="Unit rate · integer USD cents"
                        name="unitCents"
                        value={d.defaultRateCents}
                      />
                      <TextField name="reference" label="Reference (stock, VIN or test ID)" />
                      <TextField name="evidence" label="Evidence / how it was verified" area />
                    </ActionForm>
                  </details>
                </section>
              )}
              <section className="card space-top">
                <div className="card-heading">
                  <h2>Completed services · latest 100</h2>
                </div>
                {d.services.length ? (
                  <div className="table-scroll dealer-services-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Date / source</th>
                          <th>Service</th>
                          <th>Quantity / rate</th>
                          <th>Billing</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.services.map((service) => (
                          <tr key={service.id}>
                            <td>
                              {service.date}
                              <small>{service.reference}</small>
                            </td>
                            <td>
                              {service.description}
                              <small>{service.evidence}</small>
                            </td>
                            <td>
                              {service.quantity} × <Money cents={service.unitCents} />
                            </td>
                            <td>
                              {service.voidDate ? (
                                `Voided ${service.voidDate}`
                              ) : service.invoice ? (
                                <RecordLink href={`/invoices/${service.invoice.id}`}>
                                  {service.invoice.number}
                                </RecordLink>
                              ) : (
                                <>
                                  Unbilled
                                  {management && (
                                    <details>
                                      <summary>Void incorrect service</summary>
                                      <ActionForm
                                        action={actions.voidService}
                                        submit="Void service"
                                      >
                                        <input type="hidden" name="id" value={service.id} />
                                        <Reason label="Reason for voiding service" />
                                      </ActionForm>
                                    </details>
                                  )}
                                </>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="card-body">
                    <Empty
                      title="No completed services"
                      text="Services will appear here after they are recorded."
                    />
                  </div>
                )}
              </section>
            </>
          )}
          {section === "invoices" && (
            <>
              <section className="card card-body space-top">
                <div className="dealer-section-heading">
                  <h2>Invoices</h2>
                  <Link
                    className="button button-outline button-sm"
                    href={`/invoices?dealershipId=${encodeURIComponent(d.id)}`}
                  >
                    Search in invoice list
                  </Link>
                </div>
                {d.invoices.length ? (
                  <div className="dealer-invoice-list">
                    {d.invoices.map((invoice) => (
                      <div className="dealer-invoice-row" key={invoice.id}>
                        <div>
                          <RecordLink href={`/invoices/${invoice.id}`}>{invoice.number}</RecordLink>
                          <span>
                            {invoice.issueDate} · Due {invoice.dueDate} ·{" "}
                            {
                              receivable(
                                {
                                  ...invoice,
                                  state: invoice.approvedAt ? invoice.state : "DRAFT",
                                },
                                invoice.payments,
                                asOf,
                              ).status
                            }
                            {invoice.archivedAt ? " · Archived" : ""}
                          </span>
                        </div>
                        <Money cents={invoice.totalCents} />
                      </div>
                    ))}
                  </div>
                ) : (
                  <Empty title="No invoices yet" text="New invoices will appear here." />
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </>
  );
}
