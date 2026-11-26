import Link from "next/link";
import { currentUser } from "@/lib/access";
import { businessDate } from "@/lib/time";
import { safeReturnPath } from "@/lib/navigation";
import { invoiceBuilderData } from "@/modules/finance/invoice-builder";
import { pendingDealerVirReview } from "@/modules/finance/dealer-vir-service";
import { PageHeader } from "@/components/shared";
import { DealerInvoiceWorkflow } from "@/components/dealer-invoice-workflow";
import { DealerVirUpload } from "@/components/dealer-vir-upload";

export default async function NewInvoice({
  searchParams,
}: {
  searchParams: Promise<{ dealershipId?: string; q?: string; from?: string }>;
}) {
  const actor = await currentUser();
  const params = await searchParams;
  const from = safeReturnPath(params.from, actor.role) || "/invoices";
  const data = await invoiceBuilderData(actor.id, params.dealershipId, params.q);
  const dealer = data.dealer;
  const pending = dealer?.active ? await pendingDealerVirReview(actor.id, dealer.id) : null;
  return (
    <>
      <PageHeader
        title="New invoice"
        description="Select completed work, review billing, and save a draft. Nothing is emailed or charged."
      >
        <Link className="button button-outline" href={from}>
          Back to billing
        </Link>
      </PageHeader>
      {dealer ? (
        <>
          <section className="card card-body">
            <h2>{dealer.name}</h2>
            <div className="form-footer">
              <Link href={`/invoices/new?from=${encodeURIComponent(from)}`}>
                Choose another dealership
              </Link>
              <Link href={`/dealerships/${dealer.id}?from=${encodeURIComponent(from)}`}>
                Open dealership account
              </Link>
              {dealer.active && (
                <DealerVirUpload dealershipId={dealer.id} resumeUploadId={pending?.id} />
              )}
            </div>
            {dealer.active && (
              <p className="muted">
                To add inspection reports, upload VIR PDFs here. Review and save them first; their
                eligible services will then appear in the invoice builder below. Uploading alone
                does not add a line to this invoice.
              </p>
            )}
            {pending && (
              <p className="notice warning">
                A VIR upload is awaiting review. Use Upload VIR PDFs to resume and save eligible
                services; this builder stays open behind the dialog.
              </p>
            )}
          </section>
          {dealer.active ? (
            <DealerInvoiceWorkflow
              key={`${actor.id}:${dealer.id}`}
              dealershipId={dealer.id}
              dealershipName={dealer.name}
              billingAddress={dealer.billingAddress}
              billingContacts={[
                ...dealer.contacts,
                ...(dealer.email &&
                !dealer.contacts.some(
                  (contact) => contact.email.toLowerCase() === dealer.email.toLowerCase(),
                )
                  ? [
                      {
                        name: dealer.name,
                        email: dealer.email,
                        phone: dealer.phone,
                        purpose: "Billing",
                      },
                    ]
                  : []),
              ]}
              termsReference={dealer.termsReference || ""}
              termsDays={dealer.termsDays}
              services={data.services.map((service) => ({ ...service, virReportCount: 0 }))}
              taxBps={dealer.taxBps}
              termsReady={
                !!dealer.termsAuthorizedAt && dealer.termsDays !== null && dealer.taxBps !== null
              }
              issueDate={businessDate()}
              returnTo={from}
              persistenceKey={`${actor.id}:${dealer.id}`}
            />
          ) : (
            <p className="notice warning">
              This dealership is archived. Restore it from its billing settings before creating an
              invoice.
            </p>
          )}
        </>
      ) : (
        <section className="card card-body">
          <h2>Select a dealership</h2>
          <form method="get" className="form-grid">
            <input type="hidden" name="from" value={from} />
            <label className="field">
              <span>Search active dealerships</span>
              <input name="q" defaultValue={params.q} maxLength={160} autoFocus />
            </label>
            <div className="form-footer">
              <button className="button" type="submit">
                Find dealership
              </button>
            </div>
          </form>
          <p className="muted">
            Up to 50 matching active dealerships. Refine your search if needed.
          </p>
          <ul className="dealer-picker-list">
            {data.dealers.map((d) => (
              <li key={d.id}>
                <Link
                  className="button button-outline"
                  href={`/invoices/new?dealershipId=${encodeURIComponent(d.id)}&from=${encodeURIComponent(from)}`}
                >
                  {d.name} → Create invoice
                </Link>
              </li>
            ))}
          </ul>
          {!data.dealers.length && (
            <p>
              No active dealerships match.{" "}
              <Link href="/dealerships">Open Dealerships to add or restore an account.</Link>
            </p>
          )}
        </section>
      )}
    </>
  );
}
