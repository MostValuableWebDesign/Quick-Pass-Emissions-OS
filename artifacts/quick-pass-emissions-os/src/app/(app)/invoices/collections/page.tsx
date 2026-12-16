import Link from "next/link";
import { currentUser } from "@/lib/access";
import { hasBusinessWideAccess } from "@/lib/tenancy/scope";
import { BillingTabs, Pager, parsePage } from "@/components/billing-workspace";
import { PageHeader } from "@/components/shared";
import { collectionsDashboard } from "@/modules/collections/accounts";
import { ageLabels, standingLabels } from "@/modules/collections/rules";
import { invoiceMoney } from "@/modules/finance/invoice-email";

export default async function CollectionsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; standing?: string; sort?: string; page?: string }>;
}) {
  if (!(await hasBusinessWideAccess())) return null;
  const user = await currentUser();
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
  const data = await collectionsDashboard(user.id);
  const counters: [string, string | number][] = [
    ["Outstanding", invoiceMoney(data.outstanding)],
    ["Overdue", invoiceMoney(data.overdue)],
    ["Overdue invoices", data.overdueCount],
    ["Delinquent dealerships", data.delinquent],
    ["Due in the next 7 days", invoiceMoney(data.dueSoon)],
    ["On credit hold", data.held],
  ];
  const rows = data.rows.filter(
    (row) =>
      (row.outstanding || row.dealer.active || row.standing === "HOLD") &&
      (!q || `${row.dealer.name} ${row.dealer.code}`.toLowerCase().includes(q.toLowerCase())) &&
      (!params.standing || row.standing === params.standing),
  );
  rows.sort(
    (a, b) =>
      (params.sort === "days"
        ? b.oldestDays - a.oldestDays
        : params.sort === "name"
          ? a.dealer.name.localeCompare(b.dealer.name)
          : b.overdue - a.overdue) ||
      b.outstanding - a.outstanding ||
      a.dealer.name.localeCompare(b.dealer.name),
  );
  const pageSize = 20;
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(parsePage(params.page), totalPages);
  return (
    <>
      <PageHeader
        title="Collections"
        description="Review outstanding dealership balances, reminders, and credit holds."
      />
      <BillingTabs current="collections" />
      <div className="collection-actions">
        <Link href="/invoices/collections/policy">Collections policy</Link>
        <Link href="/invoices/collections/approvals">Review automatic email approvals</Link>
        {user.role === "OWNER" && <Link href="/automation#dealer-collections">Schedules</Link>}
      </div>
      <section aria-label="Receivables summary" className="collection-cards">
        {counters.map(([label, value]) => (
          <div key={label} className="collection-card">
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </section>
      <section aria-label="Receivables aging" className="collection-section">
        <h2>Receivables aging</h2>
        <div className="collection-cards">
          {ageLabels.map((label, index) => (
            <div className="collection-card" key={label}>
              <span>{label}</span>
              <strong>{invoiceMoney(data.aging[index])}</strong>
            </div>
          ))}
        </div>
      </section>
      <section aria-label="Dealership accounts" className="collection-section">
        <h2>Dealership accounts</h2>
        <p className="muted">
          Balances as of {data.today} · {data.timeZone}. Dealer billing is shared across the
          business.
        </p>
        <form method="get" className="collection-toolbar">
          <label className="field">
            <span>Search dealerships</span>
            <input name="q" type="search" defaultValue={q} />
          </label>
          <label className="field">
            <span>Account standing</span>
            <select name="standing" defaultValue={params.standing ?? ""}>
              <option value="">All standings</option>
              {Object.entries(standingLabels).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Sort</span>
            <select name="sort" defaultValue={params.sort ?? "overdue"}>
              <option value="overdue">Highest overdue balance</option>
              <option value="days">Most days overdue</option>
              <option value="name">Dealership name</option>
            </select>
          </label>
          <button type="submit" className="button button-outline">
            Apply filters
          </button>
        </form>
        <div className="collection-rows">
          {!rows.length && <p className="notice">No dealership accounts match these filters.</p>}
          {rows.slice((page - 1) * pageSize, page * pageSize).map((item) => (
            <details className="collection-row" key={item.dealer.id}>
              <summary>
                <strong>{item.dealer.name}</strong>
                {" · "}
                {invoiceMoney(item.outstanding)} outstanding{" · "}
                <span className="collection-standing" data-standing={item.standing}>
                  {standingLabels[item.standing]}
                </span>
              </summary>
              <dl className="collection-row-grid">
                <div>
                  <dt>Overdue</dt>
                  <dd>{invoiceMoney(item.overdue)}</dd>
                </div>
                <div>
                  <dt>Unpaid invoices</dt>
                  <dd>{item.count}</dd>
                </div>
                <div>
                  <dt>Oldest overdue invoice</dt>
                  <dd>
                    {item.oldest ? (
                      <Link href={`/invoices/${item.oldest.id}`}>{item.oldest.number}</Link>
                    ) : (
                      "—"
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Days overdue</dt>
                  <dd>{item.oldestDays || "—"}</dd>
                </div>
                <div>
                  <dt>Last payment</dt>
                  <dd>{item.lastPayment || "—"}</dd>
                </div>
                <div>
                  <dt>Last reminder accepted</dt>
                  <dd>
                    {item.lastReminder?.toLocaleDateString("en-US", { timeZone: data.timeZone }) ??
                      "—"}
                  </dd>
                </div>
                <div>
                  <dt>Next expected reminder</dt>
                  <dd>{item.next?.toLocaleString("en-US", { timeZone: data.timeZone }) ?? "—"}</dd>
                </div>
              </dl>
              <div className="collection-actions">
                <Link href={`/invoices/collections/${item.dealer.id}`}>
                  Open collections account
                </Link>
                {item.count > 0 && (
                  <Link href={`/invoices/collections/${item.dealer.id}?preview=statement`}>
                    Preview statement
                  </Link>
                )}
              </div>
            </details>
          ))}
        </div>
        <Pager
          noun="dealerships"
          base="/invoices/collections"
          params={{ q, standing: params.standing, sort: params.sort }}
          pagination={{ page, pageSize, total: rows.length, totalPages }}
        />
      </section>
    </>
  );
}
