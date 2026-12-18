import Link from "next/link";
import { RecordLink } from "@/components/record-link";
import { currentUser } from "@/lib/access";
import { collectionBusinessDate } from "@/modules/collections/accounts";
import { invoiceOverview, paymentOverview } from "@/modules/finance/service";
import { billingDealershipOptions } from "@/modules/finance/invoice-builder";
import { billingMonthLabel } from "@/modules/finance/monthly-billing-calendar";
import { invoiceBalanceForDisplay, receivable } from "@/modules/finance/rules";
import { PageHeader, Empty } from "@/components/shared";
import { Money, DemoNotice } from "@/components/phase3";
import {
  BillingTabs,
  Pager,
  StatusPill,
  parsePage,
  readPagination,
} from "@/components/billing-workspace";

const STATUSES = [
  "DRAFT",
  "APPROVED",
  "SENT",
  "PARTIAL",
  "OVERDUE",
  "PAID",
  "VOIDED",
] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function groupInvoicesByDealership<
  T extends { dealershipId: string; dealership: { name: string } },
>(invoices: T[]) {
  const groups = new Map<
    string,
    { dealershipId: string; dealershipName: string; invoices: T[] }
  >();
  for (const invoice of invoices) {
    const group = groups.get(invoice.dealershipId);
    if (group) group.invoices.push(invoice);
    else {
      groups.set(invoice.dealershipId, {
        dealershipId: invoice.dealershipId,
        dealershipName: invoice.dealership.name,
        invoices: [invoice],
      });
    }
  }
  return [...groups.values()];
}

export default async function Invoices({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    view?: string;
    dealershipId?: string;
    status?: string;
    start?: string;
    end?: string;
    page?: string;
  }>;
}) {
  const actor = await currentUser(),
    params = await searchParams,
    q = params.q ?? "",
    isPayments = params.view === "payments",
    isVoided = params.view === "voided",
    isArchived = params.view === "archived",
    view = isPayments
      ? "payments"
      : isArchived
        ? "archived"
        : isVoided
          ? "voided"
          : undefined,
    page = parsePage(params.page),
    dealershipId = params.dealershipId?.slice(0, 64) || undefined,
    status =
      !isVoided && (isArchived || params.status !== "VOIDED")
        ? (STATUSES.find((s) => s === params.status) ?? undefined)
        : undefined,
    start = params.start && DATE.test(params.start) ? params.start : undefined,
    end = params.end && DATE.test(params.end) ? params.end : undefined,
    asOf = await collectionBusinessDate(actor.id),
    dealers = await billingDealershipOptions(actor.id),
    data = isPayments
      ? await paymentOverview(actor.id, q, { dealershipId, start, end, page })
      : await invoiceOverview(
          actor.id,
          q,
          isArchived ? "archived" : isVoided ? "voided" : "active",
          {
            dealershipId,
            status,
            start,
            end,
            page,
          },
        ),
    listParams = {
      view,
      q: q || undefined,
      dealershipId,
      status: isPayments || isVoided ? undefined : status,
      start,
      end,
    },
    filtered = !!(q || dealershipId || status || start || end);
  const rows = "payments" in data ? data.payments : data.invoices;
  const pagination = readPagination(data, rows.length);
  const invoiceGroups =
    "invoices" in data ? groupInvoicesByDealership(data.invoices) : [];
  return (
    <>
      <PageHeader
        title={
          isPayments
            ? "Payments"
            : isVoided
              ? "Voided invoices"
              : isArchived
                ? "Archived invoices"
                : "Invoices"
        }
        description={
          isPayments
            ? "Received dealership payments and reversals."
            : isVoided
              ? "Voided invoices stay in history and are excluded from active invoices."
              : isArchived
                ? "Archived invoices stay in history and reports."
                : "Every active dealership invoice, newest first."
        }
      >
        <RecordLink className="button button-primary" href="/invoices/new">
          New invoice
        </RecordLink>
      </PageHeader>
      <BillingTabs
        current={
          isPayments
            ? "payments"
            : isVoided
              ? "voided"
              : isArchived
                ? "archived"
                : "invoices"
        }
        params={listParams}
      />
      <p className="muted" role="note">
        Draft invoices can be prepared before payments are connected. Live
        payment links require this business&apos;s own connected Stripe account.
      </p>
      <DemoNotice demo={data.demo} />
      <section
        className="card"
        aria-label={isPayments ? "Filter payments" : "Filter invoices"}
      >
        <form className="bw-filters" method="get" role="search">
          {view && <input type="hidden" name="view" value={view} />}
          <label>
            {isPayments
              ? "Search reference, invoice or dealership"
              : "Search invoice or dealership"}
            <input name="q" type="search" defaultValue={q} maxLength={160} />
          </label>
          <label>
            Dealership
            <select name="dealershipId" defaultValue={dealershipId ?? ""}>
              <option value="">All dealerships</option>
              {dealers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                  {d.active ? "" : " (Archived)"}
                </option>
              ))}
            </select>
          </label>
          {!isPayments && !isVoided && (
            <label>
              Status
              <select name="status" defaultValue={status ?? ""}>
                <option value="">Any status</option>
                {(isArchived
                  ? STATUSES
                  : STATUSES.filter((s) => s !== "VOIDED")
                ).map((s) => (
                  <option key={s} value={s}>
                    {s.charAt(0) + s.slice(1).toLowerCase()}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {isPayments ? "Paid from" : "Issued from"}
            <input name="start" type="date" defaultValue={start} />
          </label>
          <label>
            To
            <input name="end" type="date" defaultValue={end} />
          </label>
          <div className="bw-filter-actions">
            <button className="button button-primary" type="submit">
              Apply
            </button>
            {filtered && (
              <Link
                className="button button-outline"
                href={view ? `/invoices?view=${view}` : "/invoices"}
              >
                Clear
              </Link>
            )}
          </div>
        </form>
      </section>
      <div className="bw-list-caption">
        <h2>
          {isPayments
            ? "Payments"
            : isVoided
              ? "Voided invoices"
              : isArchived
                ? "Archived invoices"
                : "Active invoices"}
        </h2>
        <span>
          {pagination.total} {isPayments ? "payments" : "invoices"}
          {filtered ? " match" : ""}
        </span>
      </div>
      {"payments" in data ? (
        data.payments.length ? (
          <section className="card">
            <div className="table-scroll">
              <table className="bw-table bw-stack">
                <thead>
                  <tr>
                    <th scope="col">Invoice</th>
                    <th scope="col">Dealership</th>
                    <th scope="col">Date</th>
                    <th scope="col">Method</th>
                    <th scope="col">Reference</th>
                    <th scope="col" className="bw-num">
                      Receipt amount
                    </th>
                    <th scope="col" className="bw-num">
                      Original total
                    </th>
                    <th scope="col" className="bw-num">
                      Payments received
                    </th>
                    <th scope="col" className="bw-num">
                      Amount due
                    </th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.payments.map((payment) => {
                    const paid = payment.invoice.payments.reduce(
                      (sum, item) => sum + item.amountCents,
                      0,
                    );
                    const due =
                      payment.invoice.state === "VOIDED"
                        ? 0
                        : Math.max(0, payment.invoice.totalCents - paid);
                    return (
                      <tr key={payment.id}>
                        <td className="bw-primary">
                          <RecordLink
                            className="bw-strong-link"
                            href={`/invoices/${payment.invoiceId}#payments`}
                          >
                            {payment.invoice.number}
                          </RecordLink>
                        </td>
                        <td data-label="Dealership">
                          {payment.invoice.dealership.name}
                        </td>
                        <td data-label="Date">{payment.date}</td>
                        <td data-label="Method">
                          {payment.method === "CHECK"
                            ? "Check"
                            : payment.method === "CASH"
                              ? "Cash"
                              : payment.stripeInvoiceId
                                ? "Stripe"
                                : "—"}
                        </td>
                        <td data-label="Reference">
                          {payment.payerReference ??
                            (payment.method ? "—" : payment.reference)}
                        </td>
                        <td data-label="Receipt amount" className="bw-num">
                          <Money
                            cents={
                              payment.reversesId
                                ? -Math.abs(payment.amountCents)
                                : payment.amountCents
                            }
                          />
                        </td>
                        <td data-label="Original total" className="bw-num">
                          <Money cents={payment.invoice.totalCents} />
                        </td>
                        <td data-label="Payments received" className="bw-num">
                          <Money cents={paid} />
                        </td>
                        <td data-label="Amount due" className="bw-num">
                          <Money cents={due} />
                        </td>
                        <td data-label="Status">
                          {payment.reversesId
                            ? "Reversal"
                            : payment.reversal
                              ? "Reversed"
                              : "Received"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pager
              base="/invoices"
              params={listParams}
              pagination={pagination}
              noun="payments"
            />
          </section>
        ) : (
          <Empty
            title="No payments found"
            text={
              filtered
                ? "No payments match these filters."
                : "Recorded payments appear here."
            }
          />
        )
      ) : data.invoices.length ? (
        <section
          className="invoice-dealership-groups"
          aria-label="Invoices grouped by dealership"
        >
          {invoiceGroups.map((group) => (
            <details
              className="card invoice-dealership-group"
              key={group.dealershipId}
            >
              <summary>
                <strong>{group.dealershipName}</strong>
                <span>
                  {group.invoices.length} invoice
                  {group.invoices.length === 1 ? "" : "s"} shown
                </span>
              </summary>
              <div className="table-scroll">
                <table
                  className="bw-table bw-stack"
                  aria-label={`${group.dealershipName} invoices`}
                >
                  <thead>
                    <tr>
                      <th scope="col">Invoice</th>
                      <th scope="col">Dealership</th>
                      <th scope="col">Due</th>
                      <th scope="col" className="bw-num">
                        Original total
                      </th>
                      <th scope="col" className="bw-num">
                        Payments received
                      </th>
                      <th scope="col" className="bw-num">
                        Outstanding
                      </th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.invoices.map((i) => {
                      const state = {
                        ...i,
                        state: i.approvedAt ? i.state : "DRAFT",
                      } as typeof i;
                      const s = receivable(state, i.payments, asOf);
                      return (
                        <tr key={i.id}>
                          <td className="bw-primary">
                            <RecordLink
                              className="bw-strong-link"
                              href={`/invoices/${i.id}`}
                            >
                              {i.number}
                            </RecordLink>
                            <small>Issued {i.issueDate}</small>
                            {i.billingMonth && (
                              <small
                                className={
                                  !isArchived && !isVoided
                                    ? "invoice-service-month-highlight"
                                    : undefined
                                }
                              >
                                {billingMonthLabel(i.billingMonth)} services
                              </small>
                            )}
                          </td>
                          <td data-label="Dealership">
                            <RecordLink href={`/dealerships/${i.dealershipId}`}>
                              {i.dealership.name}
                            </RecordLink>
                          </td>
                          <td data-label="Due">{i.dueDate}</td>
                          <td data-label="Original total" className="bw-num">
                            <Money cents={i.totalCents} />
                          </td>
                          <td data-label="Payments received" className="bw-num">
                            <Money cents={s.paidCents} />
                          </td>
                          <td data-label="Outstanding" className="bw-num">
                            <strong>
                              <Money
                                cents={invoiceBalanceForDisplay(
                                  state,
                                  i.payments,
                                  asOf,
                                )}
                              />
                            </strong>
                          </td>
                          <td data-label="Status">
                            <StatusPill
                              status={i.archivedAt ? "ARCHIVED" : s.status}
                            />
                            {s.paidCents > 0 && s.remainingCents > 0 && (
                              <small>Partially paid</small>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </details>
          ))}
          <section className="card">
            <Pager
              base="/invoices"
              params={listParams}
              pagination={pagination}
              noun="invoices"
            />
          </section>
        </section>
      ) : (
        <Empty
          title={
            isVoided
              ? "No voided invoices"
              : isArchived
                ? "No archived invoices"
                : "No invoices found"
          }
          text={
            filtered
              ? "No invoices match these filters. Clear filters to see everything."
              : isVoided
                ? "Voided invoices will appear here."
                : isArchived
                  ? "Archived invoices will appear here."
                  : "Use New invoice to bill a dealership's completed services."
          }
        />
      )}
    </>
  );
}
