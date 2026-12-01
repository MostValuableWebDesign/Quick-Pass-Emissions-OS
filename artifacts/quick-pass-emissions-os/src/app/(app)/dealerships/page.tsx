import Link from "next/link";
import { RecordLink } from "@/components/record-link";
import { currentUser } from "@/lib/access";
import { dealerOverview } from "@/modules/finance/service";
import { PageHeader, Empty } from "@/components/shared";
import { ActionForm } from "@/components/action-form";
import { DirectoryAddDialog } from "@/components/directory-add-dialog";
import { DemoNotice, Money, RecordId } from "@/components/phase3";
import { DealershipFields } from "@/components/dealership-fields";
import { saveDealer } from "@/app/phase4-actions";
import { DealerVirUpload } from "@/components/dealer-vir-upload";
import { dealerVirOptions } from "@/modules/finance/dealer-vir-service";
import { MonthlyBilling } from "@/components/monthly-billing";
import {
  BillingTabs,
  Pager,
  StatusPill,
  parsePage,
  readPagination,
} from "@/components/billing-workspace";

export default async function Dealers({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; partners?: string; page?: string }>;
}) {
  const actor = await currentUser(),
    params = await searchParams,
    q = params.q ?? "",
    scope =
      params.partners === "all" ? "all" : params.partners === "archived" ? "archived" : "active",
    page = parsePage(params.page),
    data = await dealerOverview(actor.id, q, scope, page),
    virDealers = await dealerVirOptions(actor.id),
    pagination = readPagination(data, data.dealers.length),
    listParams = { q: q || undefined, partners: scope === "active" ? undefined : scope };
  const scopeLabel =
    scope === "active"
      ? "Active partners"
      : scope === "archived"
        ? "Archived dealerships"
        : "All dealerships";
  return (
    <>
      <PageHeader
        title="Dealerships"
        description="Find an account, see what it owes, and start an invoice."
      >
        <DealerVirUpload dealers={virDealers} />
        <DirectoryAddDialog title="Add dealership">
          <ActionForm action={saveDealer} submit="Add dealership">
            <RecordId />
            <DealershipFields />
          </ActionForm>
        </DirectoryAddDialog>
        <Link className="button button-primary" href="/invoices/new">
          New invoice
        </Link>
      </PageHeader>
      <BillingTabs current="dealerships" />
      <DemoNotice demo={data.demo} />
      <MonthlyBilling actorId={actor.id} owner={actor.role === "OWNER"} />
      <section className="card" aria-label="Search dealerships">
        <form className="bw-filters" method="get" role="search">
          <label>
            Search name, contact, email or phone
            <input name="q" type="search" defaultValue={q} maxLength={160} />
          </label>
          <label>
            Partnerships
            <select name="partners" defaultValue={scope}>
              <option value="active">Active partners</option>
              <option value="archived">Archived dealerships</option>
              <option value="all">All dealerships</option>
            </select>
          </label>
          <div className="bw-filter-actions">
            <button className="button button-primary" type="submit">
              Search
            </button>
            {(q || scope !== "active") && (
              <Link className="button button-outline" href="/dealerships">
                Clear
              </Link>
            )}
          </div>
        </form>
      </section>
      <div className="bw-list-caption">
        <h2>{scopeLabel}</h2>
        <span>{pagination.total} accounts</span>
      </div>
      {data.dealers.length ? (
        <section className="card">
          <div className="table-scroll">
            <table className="bw-table bw-stack">
              <thead>
                <tr>
                  <th scope="col">Dealership</th>
                  <th scope="col">Contact</th>
                  <th scope="col" className="bw-num">
                    Balance due
                  </th>
                  <th scope="col">Latest invoice</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.dealers.map((d) => {
                  const contact = d.contacts[0];
                  const email = contact?.email || d.email;
                  const phone = contact?.phone || d.phone;
                  const showContactName =
                    contact?.name !== "Email contact" &&
                    !(scope === "active" && d.name === "John Miles Chevrolet Buick GMC");
                  return (
                    <tr key={d.id}>
                      <td className="bw-primary">
                        <RecordLink className="bw-strong-link" href={`/dealerships/${d.id}`}>
                          {d.name}
                        </RecordLink>
                        <small>{d.active ? "Active partner" : "Archived"}</small>
                      </td>
                      <td data-label="Contact">
                        {showContactName &&
                          (contact?.name || (email ? "Billing contact" : "Not added"))}
                        {email && (
                          <small>
                            <a href={`mailto:${email}`}>{email}</a>
                          </small>
                        )}
                        {phone && (
                          <small>
                            <a href={`tel:${phone}`}>{phone}</a>
                          </small>
                        )}
                      </td>
                      <td data-label="Balance due" className="bw-num">
                        <strong>
                          <Money cents={d.outstandingCents} />
                        </strong>
                      </td>
                      <td data-label="Latest invoice">
                        {d.latestInvoice ? (
                          <>
                            <RecordLink href={`/invoices/${d.latestInvoice.id}`}>
                              {d.latestInvoice.number}
                            </RecordLink>{" "}
                            <StatusPill status={d.latestInvoice.status} />
                            <small>
                              <Money cents={d.latestInvoice.totalCents} />
                            </small>
                          </>
                        ) : (
                          <span className="muted">No invoices yet</span>
                        )}
                      </td>
                      <td className="bw-actions-cell">
                        <div className="bw-row-actions">
                          <RecordLink
                            className="button button-outline button-sm"
                            href={`/dealerships/${d.id}`}
                            aria-label={`Open ${d.name} account`}
                          >
                            Open account
                          </RecordLink>
                          {d.active && (
                            <RecordLink
                              className="button button-primary button-sm"
                              href={`/invoices/new?dealershipId=${encodeURIComponent(d.id)}`}
                              aria-label={`Create invoice for ${d.name}`}
                            >
                              Create invoice
                            </RecordLink>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pager base="/dealerships" params={listParams} pagination={pagination} noun="accounts" />
        </section>
      ) : (
        <Empty
          title="No dealerships found"
          text="Adjust the search or partnership filter, or add a dealership partner."
        />
      )}
    </>
  );
}
