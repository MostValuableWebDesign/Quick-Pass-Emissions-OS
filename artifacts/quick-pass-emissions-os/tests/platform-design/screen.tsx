import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Activity,
  ArrowRight,
  BadgeCheck,
  BellDot,
  Building2,
  ChartNoAxesCombined,
  CheckCheck,
  CircleDollarSign,
  CircleHelp,
  Clock3,
  CreditCard,
  Gauge,
  LayoutDashboard,
  MapPin,
  Menu,
  RadioTower,
  ShieldCheck,
  Tags,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { pages, type View, type Release } from "./broker";
import { tier } from "@/modules/subscription/policy";

const icons: LucideIcon[] = [
  LayoutDashboard,
  UsersRound,
  BadgeCheck,
  CreditCard,
  Tags,
  Activity,
  RadioTower,
  CircleHelp,
  ShieldCheck,
];
const titles = ["Platform overview", ...pages.slice(1)];
const descriptions = [
  "Subscriptions and customer growth across all workspaces.",
  "Review owners and workspace access. Suspending access leaves billing and records intact.",
  "Review the independent evidence before deciding a claim. Approval does not activate a workspace.",
  "Recurring agreements and location coverage. References are shortened for display.",
  "Schedule future offers. Existing customers keep their agreed prices and features.",
  "Recent control changes, station decisions and support activity.",
  "Queue counters and simulated probes. Missing observations remain unknown.",
  "Only setup checks explicitly assigned to you appear here. Owner consent lasts 15 minutes.",
  "The latest 50 accepted actions and page visits. Operator references are shortened.",
];
const url = (page: string) => "/section/" + pages.findIndex((x) => x === page);
const money = (cents: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
const date = (d: Date) =>
  d.toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
const ref = (s: string) =>
  s.startsWith("trial-")
    ? s.slice(6, 14).toUpperCase()
    : s.length === 36
      ? s.slice(0, 8).toUpperCase()
      : s;
const names = ["blue", "green", "purple"];
function Badge({ value }: { value: string }) {
  const state = value.toLowerCase();
  return (
    <span
      className={
        "badge " +
        (["paid", "active", "verified", "healthy", "bound"].includes(state)
          ? "good"
          : ["unknown", "closed", "expired"].includes(state)
            ? "quiet"
            : [
                  "pending",
                  "review",
                  "suspended",
                  "failed",
                  "rejected",
                  "canceled",
                ].includes(state)
              ? "warn"
              : "info")
      }
    >
      {value}
    </span>
  );
}
function Kpi({
  icon: Icon,
  name,
  value,
  hint,
  tone = "blue",
}: {
  icon: LucideIcon;
  name: string;
  value: string | number;
  hint: string;
  tone?: string;
}) {
  return (
    <section className="card metric">
      <div className="line">
        <span>{name}</span>
        <Icon className={tone} size={19} />
      </div>
      <strong>{value}</strong>
      <small>{hint}</small>
    </section>
  );
}
function Link({
  view,
  to,
  children,
}: {
  view: View;
  to: (typeof pages)[number];
  children: React.ReactNode;
}) {
  return view.nav.includes(to) ? (
    <a className="link" href={url(to)}>
      {children}
      <ArrowRight size={15} />
    </a>
  ) : null;
}
type Summary = Extract<View, { page: "Overview" }>["summary"];
function Growth({ growth }: Pick<Summary, "growth">) {
  const top = Math.max(2, Math.ceil((growth.at(-1)?.locations ?? 0) / 2) * 2);
  const series = ["locations", "businesses"] as const;
  const points = [
    { businesses: 0, locations: 0 },
    ...growth.filter(
      (_, i) =>
        i === growth.length - 1 || (i + 1) % Math.ceil(growth.length / 8) === 0,
    ),
  ];
  const x = (i: number) => 30 + (456 * i) / Math.max(1, growth.length);
  const y = (v: number) => 156 - (138 * v) / top;
  return (
    <section className="card">
      <div className="line">
        <h2>Customer growth</h2>
        <small>By activation</small>
      </div>
      <div className="keys">
        <span>
          <i className="blue" />
          Businesses
        </span>
        <span>
          <i className="green" />
          Locations
        </span>
      </div>
      <svg
        viewBox="0 0 510 186"
        role="img"
        aria-label={
          "Cumulative businesses and registered locations per activated customer. " +
          growth.map((g) => g.businesses + " / " + g.locations).join(", ")
        }
        className="chart"
      >
        {[0, top / 2, top].map((n) => (
          <g key={n}>
            <text x={0} y={y(n) + 4}>
              {n}
            </text>
            <path
              d={"M30 " + y(n) + "H486"}
              stroke="#d8e2eb"
              strokeDasharray="4 4"
            />
          </g>
        ))}
        {points.map((p, i) => (
          <text key={i} x={x(i)} y={179} textAnchor="middle">
            {i === 0 ? "Start" : "#" + p.businesses}
          </text>
        ))}
        {series.map((k) => (
          <g key={k} className={k === "locations" ? "green" : "blue"}>
            {points.map((p, i) => (
              <rect
                key={i}
                x={x(i) + (k === "locations" ? 2 : -16)}
                y={y(p[k])}
                width="14"
                height={156 - y(p[k])}
                rx="3"
                fill="currentColor"
              >
                <title>{p[k] + " " + k}</title>
              </rect>
            ))}
          </g>
        ))}
      </svg>
    </section>
  );
}
function Distribution({ s }: { s: Summary }) {
  const share = (count: number) => (100 * count) / Math.max(s.active, 1);
  return (
    <section className="card">
      <h2>Subscription mix</h2>
      <small>Active paid plans</small>
      <div className="mix">
        <div className="ring">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle
              cx="60"
              cy="60"
              r="50"
              fill="none"
              strokeWidth="13"
              stroke="#eef3f6"
            />
            {s.distribution.map((p, i) => {
              const pct = share(p.count);
              const start = share(
                s.distribution.slice(0, i).reduce((sum, d) => sum + d.count, 0),
              );
              return p.count ? (
                <circle
                  key={p.name}
                  cx="60"
                  cy="60"
                  r="50"
                  transform="rotate(-90 60 60)"
                  fill="none"
                  className={names[i]}
                  stroke="currentColor"
                  strokeWidth="13"
                  pathLength="100"
                  strokeDasharray={Math.max(0.01, pct - 0.8) + " 100"}
                  strokeDashoffset={-start}
                />
              ) : null;
            })}
          </svg>
          <div>
            <strong>{s.active}</strong>
            <small>Active</small>
          </div>
        </div>
        <div>
          {s.distribution.map((p, i) => (
            <div key={p.name} className="line legend">
              <span>
                <i className={names[i]} />
                {p.name}
              </span>
              <b>{p.count}</b>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
function Overview({ v }: { v: Extract<View, { page: "Overview" }> }) {
  const s = v.summary;
  return (
    <>
      <div className="grid metrics">
        <Kpi
          name="Customers"
          value={s.businesses}
          icon={Building2}
          hint={s.locations + " registered locations"}
        />
        <Kpi
          name="Active subscriptions"
          value={s.active}
          tone="green"
          icon={CreditCard}
          hint={s.trials + " in trial · " + s.promos + " promotional"}
        />
        <Kpi
          name="Monthly recurring"
          icon={CircleDollarSign}
          value={money(s.mrr)}
          hint="MRR · SaaS only"
        />
        <Kpi
          name="Annual recurring"
          icon={ChartNoAxesCombined}
          tone="purple"
          value={money(s.arr)}
          hint="ARR · SaaS only"
        />
      </div>
      <div className="grid graphs">
        <Growth growth={s.growth} />
        <Distribution s={s} />
      </div>
      <div className="grid queues">
        <section className="card">
          <h2>
            <Clock3 />
            Trial conversion
          </h2>
          <strong className="rate">
            {s.conversion === null ? "—" : s.conversion + "%"}
          </strong>
          <small>
            {s.converted} of {s.businesses} trials converted to paid
          </small>
          <div className="pair">
            <div>
              <b>{v.setup}</b>
              <small>In setup</small>
            </div>
            <div>
              <b>{s.ending + s.canceled}</b>
              <small>Cancellations</small>
            </div>
          </div>
          <Link view={v} to="Subscriptions">
            View subscriptions
          </Link>
        </section>
        <section className="card">
          <h2>
            <BellDot />
            Review queue
          </h2>
          {[
            [v.pending, "Station requests"],
            [s.failed, "Payment failures"],
            [s.review, "Billing mismatches"],
          ].map(([n, label]) => (
            <div key={label} className="line stat">
              <span>{label}</span>
              <b className={n ? "amber" : ""}>{n}</b>
            </div>
          ))}
          <Link view={v} to={pages[2]}>
            Review stations
          </Link>
        </section>
        <section className="card">
          <h2>
            <Gauge />
            Service health
          </h2>
          {["Application", "Database", "Email delivery", "GCAF"].map((k) => (
            <div className="line stat" key={k}>
              {k}
              <Badge value={v.services.find((x) => x.name === k)!.status} />
            </div>
          ))}
          <Link view={v} to="Integration Health">
            Check all signals
          </Link>
        </section>
      </div>
      <details className="method">
        <summary>How metrics are calculated</summary>
        <p>
          MRR and ARR include active paid subscriptions and extra locations.
          Annual amounts are normalized before rounding. Free access, scheduled
          cancellations, payment failures and customer operating revenue are
          excluded. Conversion counts trials with a successful SaaS charge.
          Growth groups registered locations by customer activation order.
        </p>
      </details>
    </>
  );
}
function Factor() {
  return (
    <label>
      Authenticator or recovery code
      <input
        type="password"
        name="code"
        autoComplete="off"
        minLength={6}
        maxLength={64}
        required
      />
    </label>
  );
}
function Hidden({ name, value }: { name: string; value: string | number }) {
  return <input type="hidden" name={name} value={value} />;
}
function Plan({ r }: { r: Release }) {
  return (
    <div className="grid plans">
      {tier.options.map((name) => {
        const p = r.terms.plans[name];
        return (
          <section key={name} className="card">
            <h2>{name}</h2>
            <strong className="rate">
              {money(p.monthly)}
              <small> / month</small>
            </strong>
            <p>
              {money(p.annual)} per year · {p.included} included
            </p>
            <small>
              Extra location · {money(p.extraMonthly)} monthly or{" "}
              {money(p.extraAnnual)} annually
            </small>
            <p>
              {p.advanced ? "Performance enabled" : "Standard reports"} ·{" "}
              {p.features.length} feature grants
            </p>
            <details>
              <summary>Schedule revision</summary>
              <form method="post" action="/publish">
                <Hidden name="prior" value={r.version} />
                <Hidden name="plan" value={name} />
                {(
                  [
                    ["monthly", "Monthly rate"],
                    ["annual", "Annual rate"],
                    ["extraMonthly", "Extra monthly"],
                    ["extraAnnual", "Extra annual"],
                    ["included", "Included locations"],
                  ] as const
                ).map(([k, label]) => (
                  <label key={k}>
                    {label}
                    {k !== "included" ? " (¢)" : ""}
                    <input
                      type="number"
                      min="1"
                      name={k}
                      defaultValue={p[k]}
                      required
                    />
                  </label>
                ))}
                <label>
                  <input
                    type="checkbox"
                    name="advanced"
                    defaultChecked={p.advanced}
                  />{" "}
                  Performance reporting
                </label>
                <b>Catalog defaults</b>
                <label>
                  Trial days
                  <input
                    type="number"
                    name="days"
                    defaultValue={r.days}
                    required
                  />
                </label>
                <label>
                  Free offer days
                  <input
                    type="number"
                    name="promo"
                    defaultValue={r.promo}
                    required
                  />
                </label>
                <label>
                  Grace days
                  <input
                    type="number"
                    name="grace"
                    defaultValue={r.terms.graceDays}
                    required
                  />
                </label>
                <label>
                  Effective time (UTC)
                  <input type="datetime-local" name="effective" required />
                </label>
                <Factor />
                <button>Schedule new version</button>
              </form>
            </details>
          </section>
        );
      })}
    </div>
  );
}
function Body({ v }: { v: View }) {
  switch (v.page) {
    case "Overview":
      return <Overview v={v} />;
    case "Customers":
      return (
        <div className="grid accounts">
          {v.accounts.map((a) => (
            <section key={a.id} className="card">
              <div className="line">
                <h2>{a.name}</h2>
                <Badge value={a.held ? "Suspended" : a.status} />
              </div>
              <small>
                {ref(a.id)} · {a.state.toLowerCase()} · Owner{" "}
                {a.owners.join(", ") || "review needed"}
              </small>
              <div className="pair">
                <div>
                  <b>{a.tier}</b>
                  <small>Subscription</small>
                </div>
                <div>
                  <b>
                    {a.seats} / {a.locations}
                  </b>
                  <small>Covered locations</small>
                </div>
              </div>
              <small>Access term ends {date(a.expires)}</small>
              {a.limited && a.limited > new Date() && (
                <p>Performance paused until {date(a.limited)}</p>
              )}
              <details>
                <summary>Manage access</summary>
                <form method="post" action="/control">
                  <Hidden name="business" value={a.id} />
                  <Hidden name="revision" value={a.revision} />
                  <label>
                    Action
                    <select name="action">
                      {a.held ? (
                        <option value="REINSTATE">Reinstate workspace</option>
                      ) : (
                        <>
                          <option value="SUSPEND">Suspend workspace</option>
                          <option value="LIMIT_PERFORMANCE">
                            Pause performance reports for 1 hour
                          </option>
                        </>
                      )}
                    </select>
                  </label>
                  <label>
                    Reason
                    <select name="reason">
                      {a.held ? (
                        <option value="RESOLVED">Issue resolved</option>
                      ) : (
                        <>
                          <option value="INCIDENT">Security incident</option>
                          <option value="OWNER_REQUEST">Owner request</option>
                        </>
                      )}
                    </select>
                  </label>
                  <Factor />
                  <button>Confirm access change</button>
                </form>
              </details>
            </section>
          ))}
        </div>
      );
    case "Onboarding & Station Verification":
      return (
        <div className="grid accounts">
          {v.requests.length === 0 && <p>No open reviews.</p>}
          {v.requests.map((c) => (
            <section className="card" key={c.id}>
              <div className="line">
                <h2>{c.name}</h2>
                <Badge value={c.state} />
              </div>
              <p>
                {c.label} · {c.stage.toLowerCase()} ·{" "}
                {c.attested ? "Evidence recorded" : "Awaiting evidence"}
              </p>
              <small>Expires {date(c.expires)}</small>
              {c.attested &&
                c.state === "PENDING" &&
                c.expires > new Date() && (
                  <form method="post" action="/review">
                    <Hidden name="claim" value={c.id} />
                    <label>
                      Verified station number
                      <input name="number" required />
                    </label>
                    <label>
                      Evidence reference
                      <input name="evidence" required />
                    </label>
                    <Factor />
                    <div className="line">
                      <button name="approve" value="no" className="secondary">
                        Reject
                      </button>
                      <button name="approve" value="yes">
                        Approve claim
                      </button>
                    </div>
                  </form>
                )}
            </section>
          ))}
        </div>
      );
    case "Subscriptions":
      return (
        <section className="card">
          {v.agreements.map((a) => (
            <article key={a.business}>
              <div>
                <h2>{a.plan}</h2>
                <small>
                  {ref(a.business)} · {a.version} · {a.cadence}
                </small>
              </div>
              <span>
                <MapPin size={15} /> {a.seats} of {a.locations} locations
              </span>
              <span>{a.matched ? "Reconciled" : "Check sync"}</span>
              <Badge value={a.status} />
            </article>
          ))}
        </section>
      );
    case "Plans & Pricing":
      return (
        <>
          <section className="card">
            <h2>Release history</h2>
            {v.plans.map((p) => (
              <article key={p.version}>
                <b>{p.terms.version}</b>
                <span>
                  {p.version === 1 ? "Initial catalog" : date(p.effective)}
                </span>
                <span>
                  {p.days} days trial · {p.promo} promotional ·{" "}
                  {p.terms.graceDays} grace
                </span>
              </article>
            ))}
          </section>
          <h2>Latest terms · {v.plans[0].terms.version}</h2>
          <Plan r={v.plans[0]} />
        </>
      );
    case "Platform Activity":
    case "Security & Audit":
      return (
        <section className="card">
          {!v.events.length && <p>No actions yet.</p>}
          {v.events.map((e) => (
            <article key={String(e.seq)}>
              <div>
                <b>{e.action.replaceAll("_", " ")}</b>
                <small>{date(e.at)}</small>
              </div>
              <span>Actor {ref(e.actor)}</span>
              <span>{ref(e.target)}</span>
              <span>{e.reason.replaceAll("_", " ")}</span>
            </article>
          ))}
        </section>
      );
    case "Support":
      return (
        <div className="grid accounts">
          {!v.tickets.length && <p>No assigned cases.</p>}
          {v.tickets.map((t) => (
            <section className="card" key={t.id}>
              <h2>Setup check · {ref(t.id)}</h2>
              <small>
                {t.closed
                  ? "Closed"
                  : t.expires <= new Date()
                    ? "Expired"
                    : "Consent ends " + date(t.expires)}
              </small>
              {!t.closed && t.expires > new Date() && (
                <form action="/ticket" method="post">
                  <Hidden name="id" value={t.id} />
                  <Factor />
                  <div className="line">
                    <button name="task" value="check">
                      Check setup
                    </button>
                    <button name="task" value="close" className="secondary">
                      Close case
                    </button>
                  </div>
                </form>
              )}
            </section>
          ))}
        </div>
      );
    case "Integration Health":
      return (
        <div className="grid accounts">
          {v.services.map((s) => (
            <section key={s.name} className="card">
              <div className="line">
                <h2>{s.name}</h2>
                <Badge value={s.status} />
              </div>
              <p>{s.value}</p>
              <small>{s.next}</small>
            </section>
          ))}
        </div>
      );
  }
}
export function render(v: View, notice?: string) {
  const i = pages.indexOf(v.page);
  return (
    "<!doctype html>" +
    renderToStaticMarkup(
      <html lang="en">
        {/* Standalone Playwright document, rendered outside Next.js. */}
        {/* eslint-disable-next-line @next/next/no-head-element */}
        <head>
          <title>{titles[i] + " · Quick Pass OS"}</title>
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          {/* eslint-disable-next-line @next/next/no-css-tags */}
          <link href="/platform.css" rel="stylesheet" />
        </head>
        <body>
          <aside>
            <div className="logo">
              <CheckCheck size={32} strokeWidth={3} /> QUICK PASS{" "}
              <span>OS</span>
            </div>
            <details className="mobile">
              <summary aria-label="Navigation">
                <Menu />
              </summary>
            </details>
            <nav aria-label="Platform">
              <div className="cap">Administration</div>
              {v.nav.map((page) => {
                const I = icons[pages.indexOf(page)];
                return (
                  <a
                    key={page}
                    href={url(page)}
                    aria-current={v.page === page ? "page" : undefined}
                  >
                    <I size={19} />
                    {page}
                  </a>
                );
              })}
            </nav>
            <div className="identity">
              <ShieldCheck size={22} />
              <div>
                <b>{v.duty}</b>
                <span>MFA verified</span>
              </div>
            </div>
          </aside>
          <main>
            <header>
              <div className="cap">Platform administration</div>
              <span className="sandbox">
                <i />
                Synthetic data
              </span>
            </header>
            <h1>{titles[i]}</h1>
            <p className="description">{descriptions[i]}</p>
            {notice && <p role="status">{notice}</p>}
            <Body v={v} />
          </main>
        </body>
      </html>,
    )
  );
}
