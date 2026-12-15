import Link from "next/link";
import "./billing-workspace.css";

/** Shared presentation helpers for the Dealerships & Billing workspace (server-safe). */

export type Pagination = { page: number; pageSize: number; total: number; totalPages: number };

type Params = Record<string, string | undefined>;

/** Build a same-tab list URL that keeps the current search/filter context. */
export function listHref(base: string, params: Params, overrides: Params = {}) {
  const merged = { ...params, ...overrides };
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(merged)) if (value) qs.set(key, value);
  const s = qs.toString();
  return s ? `${base}?${s}` : base;
}

export function readPagination(data: unknown, shown: number): Pagination {
  const p = (data as { pagination?: Pagination }).pagination;
  return p ?? { page: 1, pageSize: shown || 1, total: shown, totalPages: 1 };
}

export function parsePage(raw: string | undefined) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n < 100000 ? n : 1;
}

export function BillingTabs({
  current,
  params = {},
}: {
  current: "dealerships" | "invoices" | "voided" | "archived" | "payments" | "collections";
  params?: Params;
}) {
  const tabs = [
    { id: "dealerships", label: "Dealerships", href: "/dealerships" },
    { id: "invoices", label: "Active invoices", href: "/invoices" },
    { id: "voided", label: "Voided invoices", href: "/invoices?view=voided" },
    { id: "archived", label: "Archived invoices", href: "/invoices?view=archived" },
    { id: "payments", label: "Payments", href: "/invoices?view=payments" },
    { id: "collections", label: "Collections", href: "/invoices/collections" },
  ] as const;
  return (
    <nav className="bw-tabs" aria-label="Dealerships and billing">
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          href={
            tab.id === "dealerships" || tab.id === "collections"
              ? tab.href
              : listHref("/invoices", params, {
                  page: undefined,
                  view:
                    tab.id === "archived"
                      ? "archived"
                      : tab.id === "voided"
                        ? "voided"
                        : tab.id === "payments"
                          ? "payments"
                          : undefined,
                  status: tab.id === "payments" || tab.id === "voided" ? undefined : params.status,
                })
          }
          className="bw-tab"
          aria-current={current === tab.id ? "page" : undefined}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

export function Pager({
  base,
  params,
  pagination,
  noun,
}: {
  base: string;
  params: Params;
  pagination: Pagination;
  noun: string;
}) {
  const { page, pageSize, total, totalPages } = pagination;
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(total, page * pageSize);
  return (
    <nav className="bw-pager" aria-label={`${noun} pages`}>
      <span aria-live="polite">{total ? `${from}–${to} of ${total} ${noun}` : `0 ${noun}`}</span>
      {totalPages > 1 && (
        <div className="bw-pager-links">
          {page > 1 ? (
            <Link
              className="button button-outline button-sm"
              href={listHref(base, params, { page: page > 2 ? String(page - 1) : undefined })}
              rel="prev"
            >
              Previous
            </Link>
          ) : (
            <span className="button button-outline button-sm bw-disabled" aria-disabled="true">
              Previous
            </span>
          )}
          <span className="bw-pager-count">
            Page {page} of {totalPages}
          </span>
          {page < totalPages ? (
            <Link
              className="button button-outline button-sm"
              href={listHref(base, params, { page: String(page + 1) })}
              rel="next"
            >
              Next
            </Link>
          ) : (
            <span className="button button-outline button-sm bw-disabled" aria-disabled="true">
              Next
            </span>
          )}
        </div>
      )}
    </nav>
  );
}

const tone: Record<string, string> = {
  PAID: "green",
  SENT: "blue",
  APPROVED: "blue",
  PARTIAL: "amber",
  OVERDUE: "danger",
  "PARTIALLY PAID · OVERDUE": "danger",
  "PARTIALLY PAID": "amber",
  DRAFT: "neutral",
  VOIDED: "neutral",
  ARCHIVED: "neutral",
};

export function StatusPill({ status }: { status: string }) {
  const key = status.toUpperCase();
  return (
    <span className={`bw-status bw-status-${tone[key] ?? "neutral"}`}>
      {key.charAt(0) + key.slice(1).toLowerCase()}
    </span>
  );
}

export function Figure({
  label,
  children,
  note,
  emphasis,
}: {
  label: string;
  children: React.ReactNode;
  note?: React.ReactNode;
  emphasis?: boolean;
}) {
  return (
    <div className={`bw-figure${emphasis ? " bw-figure-emphasis" : ""}`}>
      <span>{label}</span>
      <strong>{children}</strong>
      {note && <small>{note}</small>}
    </div>
  );
}
