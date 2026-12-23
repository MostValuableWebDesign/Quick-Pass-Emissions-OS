"use client";
import { useEffect, useState, type FormEvent } from "react";
import {
  Check,
  ArrowRight,
  Building2,
  CreditCard,
  Download,
  ShieldCheck,
  RefreshCw,
} from "lucide-react";
import type { View } from "@/modules/identity/membership";
import type { Overview } from "@/modules/subscription/service";
import type {
  Action,
  Selection,
  Quote,
  Tier,
} from "@/modules/subscription/policy";
import type { preview } from "@/modules/subscription/broker";
import ui from "./business-settings.module.css";
import css from "./subscription.module.css";

type Ready = Extract<View, { stage: "ready" }>;
type Payer = Ready["payers"][number];
type Offer = Awaited<ReturnType<typeof preview>>;
type Review = { action: Action; offer: Offer; request: string };
const money = (c: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: c % 100 ? 2 : 0,
  }).format(c / 100);
const date = (n: number | string) =>
  new Date(n).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "America/New_York",
  });
const word: Record<string, string> = {
  trial: "Free trial",
  paid: "Paid",
  ending: "Ends at renewal",
  failed: "Payment failed",
  declined: "Declined",
  promo: "Promotional access",
  archive: "Export access",
  closed: "Expired",
  grace: "Payment due",
  scheduled: "Plan change scheduled",
  canceled: "Canceled",
};
const factor = (
  <label>
    Authenticator or recovery code
    <input
      required
      name="code"
      autoComplete="one-time-code"
      minLength={6}
      maxLength={64}
      type="password"
    />
  </label>
);
const names: Record<string, string> = {
  employeeManagement: "Staff & roles",
  inspectorCertification: "Certification reminders",
  payrollTracking: "Payroll",
  commissions: "Commissions",
  dealershipBilling: "Dealer billing",
  dailyOwnerEmail: "Scheduled reports",
};
function features(plan: Overview["book"]["plans"][Tier]) {
  return [
    "Dashboard & manual imports",
    "Certificate inventory",
    ...plan.features.map((f) => names[f] ?? f),
    ...(plan.advanced ? ["Advanced Performance"] : []),
    ...(plan.consolidated ? ["Consolidated reporting"] : []),
  ];
}
export function Subscription({
  view,
  refreshSession,
}: {
  view: Ready;
  refreshSession: () => void;
}) {
  const [member, select] = useState(view.selected?.memberId);
  const payer =
    view.payers.find((p) => p.member === member) ??
    (!member && view.payers.length === 1 ? view.payers[0] : undefined);
  return (
    <div className={ui.main} data-testid="billing">
      <div className={css.row}>
        <span className={ui.eyebrow}>Settings / {payer?.business}</span>
        <span className={css.badge}>
          <ShieldCheck size={15} /> Isolated billing
        </span>
      </div>
      <h1>Subscription &amp; Billing</h1>
      {!payer ? (
        view.payers.length ? (
          <section className={ui.panel}>
            <h2>Choose a billing workspace</h2>
            <div className={ui.buttons}>
              {view.payers.map((p, i) => (
                <button key={p.member} onClick={() => select(p.member)}>
                  {p.business} · {i + 1}
                </button>
              ))}
            </div>
          </section>
        ) : (
          <p>Only an authorized business owner can manage a subscription.</p>
        )
      ) : (
        <>
          {view.payers.length > 1 && (
            <label className={ui.compact}>
              Billing workspace
              <select
                value={payer.member}
                onChange={(e) => select(e.target.value)}
              >
                {view.payers.map((p, i) => (
                  <option key={p.member} value={p.member}>
                    {p.business} · {i + 1}
                  </option>
                ))}
              </select>
            </label>
          )}
          {payer.internal ? (
            <section className={ui.panel}>
              <h2>Internal access</h2>
              <p>
                Your existing features and station permissions are included. No
                subscription or payment is required.
              </p>
            </section>
          ) : (
            <Billing
              key={view.nonce + payer.member + payer.revision}
              payer={payer}
              nonce={view.nonce}
              refreshSession={refreshSession}
            />
          )}
        </>
      )}
      <p>
        <a href="/settings/account">Account &amp; access</a>
      </p>
    </div>
  );
}
async function request<T>(operation: string, payload: object) {
  const response = await fetch("/api/workspace", {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "subscription", operation, payload }),
  });
  if (!response.ok) throw Error();
  return (await response.json()).value as T;
}
function Billing({
  payer,
  nonce,
  refreshSession,
}: {
  payer: Payer;
  nonce: string;
  refreshSession: () => void;
}) {
  const { member, revision } = payer;
  const target = { member, revision, nonce };
  const [data, set] = useState<Overview>();
  const [selection, choose] = useState<Selection>();
  const [review, reviewing] = useState<Review>();
  const [portal, open] = useState(false);
  const [busy, wait] = useState(false);
  const [message, tell] = useState("");
  const [error, fail] = useState(false);
  useEffect(() => {
    let active = true;
    void request<Overview>("view", { member, revision, nonce })
      .then((v) => {
        if (active) {
          set(v);
          choose(v.state.current);
        }
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [member, revision, nonce]);
  if (!data || !selection)
    return (
      <p role="status">
        {error
          ? "Billing is unavailable. Check your access and refresh."
          : "Loading subscription…"}
      </p>
    );
  const { state, mode, book, locations, history, pending } = data;
  const { interval, tier, sites } = selection;
  const current = state.current;
  const plan = book.plans[tier];
  const extra = Math.max(0, sites.length - plan.included);
  const rate = interval === "annual" ? plan.extraAnnual : plan.extraMonthly;
  const cost = plan[interval] + rate * extra;
  const active = state.status === "paid";
  const same =
    active &&
    tier === current.tier &&
    interval === current.interval &&
    sites.length === current.sites.length &&
    sites.every((s) => current.sites.includes(s));
  const pick = (s: Selection) => {
    choose(s);
    reviewing(undefined);
    tell("");
  };
  const list = (ids: string[]) =>
    locations
      .filter((s) => ids.includes(s.id))
      .map((s) => s.name)
      .join(", ");
  async function run(task: () => Promise<string>, reload = true) {
    if (busy) return;
    wait(true);
    tell("");
    fail(false);
    try {
      const result = await task();
      if (reload) {
        const fresh = await request<Overview>("view", target);
        set(fresh);
        choose(fresh.state.current);
        reviewing(undefined);
        open(false);
        refreshSession();
      }
      tell(result);
    } catch {
      fail(true);
      tell(
        "Check your code and workspace access. Refresh to check any interrupted payment before trying again.",
      );
    } finally {
      wait(false);
    }
  }
  const refresh = () =>
    run(async () => {
      await request("sync", target);
      return "Billing checked.";
    });
  const inspect = (action: Action) =>
    run(async () => {
      const offer = await request<Offer>("preview", { ...target, action });
      reviewing({ action, offer, request: crypto.randomUUID() });
      open(false);
      return "";
    }, false);
  const finish = async (id: string) => {
    const status = await request<string>("finish", { ...target, id });
    if (status.startsWith("https://checkout.stripe.com/")) {
      window.location.assign(status);
      return "Opening Stripe test checkout…";
    }
    return status === "declined"
      ? "Payment declined. Update the test payment method in the portal."
      : "Subscription updated.";
  };
  function submit(
    e: FormEvent<HTMLFormElement>,
    task: (code: string, f: FormData) => Promise<string>,
    reload = true,
  ) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    e.currentTarget.reset();
    void run(() => task(String(form.get("code")), form), reload);
  }
  const reviewPanel = (q: Quote, action: Action) => (
    <div className={css.review}>
      <h2>
        {q.change === "cancel"
          ? "Review cancellation"
          : q.change === "resume"
            ? "Continue subscription"
            : "Review checkout"}
      </h2>
      <strong>
        {payer.business} ·{" "}
        {action.kind === "choose" ? action.selection.tier : current.tier}
      </strong>
      {action.kind === "choose" && (
        <p>
          {action.selection.interval === "annual" ? "Annual" : "Monthly"} ·{" "}
          {list(action.selection.sites)}
        </p>
      )}
      <p>
        {q.change === "next"
          ? "Changes at renewal"
          : q.change === "cancel"
            ? "Access ends"
            : "Effective"}{" "}
        {date(q.starts)}
        {q.promoDays > 0 && " · " + q.promoDays + " promotional days"}
      </p>
      <div className={css.row}>
        <span>
          Due now <b>{money(q.nowCents)}</b>
        </span>
        <span>
          Next term <b>{money(q.nextCents)}</b>
        </span>
      </div>
      {action.kind === "choose" && q.change === "next" && (
        <p>
          Removed locations lose operational access at renewal. Their records
          remain available for export.
        </p>
      )}
      {q.change === "cancel" && (
        <p>
          Scheduled changes will be cleared. Owner exports remain available for{" "}
          {book.archiveDays} days after access ends.
        </p>
      )}
    </div>
  );
  return (
    <fieldset className={css.stack} disabled={busy}>
      <section className={css.summary}>
        <div className={css.row}>
          <span className={css.badge}>{word[mode]}</span>
          <button className={ui.secondary} onClick={refresh}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
        <div className={css.row}>
          <div>
            <h2>{current.tier}</h2>
            <p>
              {list(current.sites)} · {current.sites.length}{" "}
              {current.sites.length === 1 ? "location" : "locations"}
            </p>
          </div>
          <div>
            <strong>
              {state.status === "trial"
                ? "No payment required"
                : word[state.status] +
                  " · " +
                  money(data.total) +
                  " / " +
                  (current.interval === "monthly" ? "month" : "year")}
            </strong>
            <p>
              {state.status === "trial"
                ? "Trial ends"
                : state.status === "failed"
                  ? "Grace ends"
                  : state.status === "ending" || state.status === "canceled"
                    ? "Access ends"
                    : "Renews"}{" "}
              {date(data.deadline)}
            </p>
          </div>
        </div>
        {state.pending && (
          <p>
            At renewal · {state.pending.tier} · {list(state.pending.sites)}
          </p>
        )}
        <details>
          <summary>Included features</summary>
          <p>{features(book.plans[current.tier]).join(" · ")}</p>
        </details>
        <div className={ui.buttons}>
          <button
            onClick={() => {
              open(!portal);
              reviewing(undefined);
            }}
          >
            <CreditCard size={17} />
            {portal ? "Close portal" : "Billing portal"}
          </button>
          {!pending &&
            !data.blocking &&
            !data.sync &&
            (active ||
              state.status === "promo" ||
              state.status === "ending") && (
              <button
                className={ui.secondary}
                onClick={() =>
                  inspect({
                    kind: state.status === "ending" ? "resume" : "cancel",
                  })
                }
              >
                {state.status === "ending"
                  ? "Keep subscription"
                  : "Cancel subscription"}
              </button>
            )}
        </div>
      </section>
      <div role="status" className={css.status}>
        {busy ? "Checking billing…" : message}
      </div>
      <section className={ui.panel}>
        <h2>Connection health</h2>
        {data.connections.map((c) => (
          <div key={c.name}>
            <h3>{c.name}</h3>
            <p>
              {c.status} · Last success{" "}
              {c.success ? new Date(c.success).toLocaleString() : "unavailable"}
            </p>
            <p>{c.setup}</p>
          </div>
        ))}
      </section>
      {portal && data.stripe && (
        <section className={ui.panel}>
          <h2>Stripe test portal</h2>
          <form
            onSubmit={(e) =>
              submit(e, async (code) => {
                const url = await request<string>("portal", {
                  ...target,
                  code,
                });
                if (!url.startsWith("https://billing.stripe.com/"))
                  throw Error();
                window.location.assign(url);
                return "Opening Stripe…";
              })
            }
          >
            {factor}
            <button>Open billing portal</button>
          </form>
        </section>
      )}
      {portal && !data.stripe && (
        <section className={ui.panel}>
          <h2>Customer billing portal</h2>
          <p>
            Local test payment method ·{" "}
            {data.method === "ready" ? "Ready" : "Declines payments"}. No card
            details or real charges.
          </p>
          <form
            onSubmit={(e) =>
              submit(e, async (code, f) => {
                const token = await request<string>("portal", {
                  ...target,
                  code,
                });
                await request("visit", {
                  ...target,
                  token,
                  method: f.get("method"),
                });
                return "Test payment method updated.";
              })
            }
          >
            <label>
              Test payment method
              <select
                aria-label="Test payment method"
                name="method"
                defaultValue={data.method}
              >
                <option value="ready">Successful payment</option>
                <option value="decline">Declined payment</option>
              </select>
            </label>
            {factor}
            <button>Save payment method</button>
          </form>
        </section>
      )}
      {data.stripe && state.status === "failed" && (
        <p>
          Update your payment method and pay the open invoice in the billing
          portal.
        </p>
      )}
      {!data.stripe && state.status === "failed" && (
        <section className={ui.panel}>
          <h2>Payment failed</h2>
          <p>
            Update the test method before retrying. Grace ends{" "}
            {date(data.deadline)}.
          </p>
          <form
            onSubmit={(e) =>
              submit(e, async (code) =>
                (await request("recover", { ...target, code })) === "failed"
                  ? "Payment still declined."
                  : "Payment recovered.",
              )
            }
          >
            {factor}
            <button>Retry payment</button>
          </form>
        </section>
      )}
      {data.sync || data.blocking ? (
        <section className={ui.panel}>
          <h2>Checkout pending</h2>
          <p>
            {data.sync
              ? "Refresh to reconcile the processor receipt."
              : "An approval from another session is still open. Complete it there or wait up to 30 minutes."}
          </p>
        </section>
      ) : pending ? (
        <section className={ui.panel}>
          {reviewPanel(pending.quote, pending.action)}
          <button onClick={() => run(() => finish(pending.id))}>
            Resume checkout
          </button>
        </section>
      ) : review ? (
        <section className={ui.panel}>
          {reviewPanel(review.offer.quote, review.action)}
          <form
            onSubmit={(e) =>
              submit(e, async (code) =>
                finish(
                  await request<string>("order", {
                    ...target,
                    ...review,
                    code,
                    confirm: true,
                  }),
                ),
              )
            }
          >
            {factor}
            <div className={ui.buttons}>
              <button>
                {review.action.kind === "cancel"
                  ? "Confirm cancellation"
                  : review.action.kind === "resume"
                    ? "Confirm renewal"
                    : "Confirm checkout"}
              </button>
              <button
                type="button"
                className={ui.secondary}
                onClick={() => reviewing(undefined)}
              >
                Back
              </button>
            </div>
          </form>
        </section>
      ) : (
        !state.pending &&
        (active || state.status === "trial" || state.status === "canceled") && (
          <section className={ui.panel}>
            <div className={css.row}>
              <h2>
                {active
                  ? "Change plan"
                  : state.status === "canceled"
                    ? "Reactivate"
                    : "Choose your plan"}
              </h2>
              <div
                className={ui.scope}
                aria-label="Billing interval"
                role="group"
              >
                {(["monthly", "annual"] as const).map((i) => (
                  <button
                    key={i}
                    aria-pressed={interval === i}
                    onClick={() => pick({ ...selection, interval: i })}
                  >
                    {i === "annual" ? "Annual" : "Monthly"}
                  </button>
                ))}
              </div>
            </div>
            <div className={css.cards}>
              {(Object.keys(book.plans) as Tier[]).map((t) => {
                const p = book.plans[t];
                return (
                  <button
                    key={t}
                    aria-pressed={t === tier}
                    onClick={() => pick({ ...selection, tier: t })}
                  >
                    <span className={css.row}>
                      {t} {t === tier && <Check size={17} />}
                    </span>
                    <span>
                      <b>{money(p[interval])}</b> /{" "}
                      {interval === "monthly" ? "month" : "year"}
                    </span>
                    <span>
                      {p.included} {p.included === 1 ? "location" : "locations"}{" "}
                      included ·{" "}
                      {money(
                        interval === "monthly" ? p.extraMonthly : p.extraAnnual,
                      )}{" "}
                      per extra
                    </span>
                    <span>
                      {p.consolidated
                        ? "Consolidated reporting"
                        : p.advanced
                          ? "Payroll, billing & Performance"
                          : "Core emissions operations"}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className={css.locations}>
              <h3>
                <Building2 size={17} /> Covered locations
              </h3>
              {locations.map((s) => (
                <label key={s.id}>
                  <input
                    type="checkbox"
                    checked={sites.includes(s.id)}
                    disabled={!s.eligible && !sites.includes(s.id)}
                    onChange={(e) =>
                      pick({
                        ...selection,
                        sites: e.target.checked
                          ? [...sites, s.id]
                          : sites.filter((id) => id !== s.id),
                      })
                    }
                  />
                  {s.name}
                  {!s.eligible && " · Unavailable"}
                </label>
              ))}
              <a href="/settings/account">Register a station</a>
            </div>
            <div className={css.row}>
              <div>
                <strong>
                  {money(cost)} / {interval === "monthly" ? "month" : "year"}
                </strong>
                <p>
                  {extra
                    ? extra + " extra × " + money(rate)
                    : "No extra location fees"}{" "}
                  · Provisional USD
                </p>
              </div>
              <button
                disabled={same || !sites.length}
                onClick={() => inspect({ kind: "choose", selection })}
              >
                Review checkout <ArrowRight size={16} />
              </button>
            </div>
          </section>
        )
      )}
      {data.support?.eligible && (
        <section className={ui.panel}>
          <h2>Need more trial time?</h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const values = Object.fromEntries(new FormData(form));
              form.reset();
              try {
                await request("extension", {
                  ...target,
                  ...values,
                  days: Number(values.days),
                });
                set(await request<Overview>("view", target));
                tell("Trial extension sent for review.");
              } catch {
                tell(
                  "Unable to submit the request. Check your code and refresh.",
                );
              }
            }}
          >
            <label>
              Reason
              <select name="reason">
                <option value="SETUP">Complete setup</option>
                <option value="VERIFICATION">Station verification</option>
              </select>
            </label>
            <label>
              Extra days
              <input type="number" min="1" max="90" name="days" required />
            </label>
            <label>
              Authenticator or recovery code
              <input type="password" name="code" autoComplete="off" required />
            </label>
            <button type="submit">Request extension</button>
          </form>
        </section>
      )}
      {data.support && (
        <SupportCases
          data={data.support}
          locations={locations.filter(
            (l) => l.eligible && current.sites.includes(l.id),
          )}
          respond={async (id, action, code, site) => {
            await request("support", { ...target, id, action, code, site });
            set(await request<Overview>("view", target));
          }}
        />
      )}
      <section className={ui.panel}>
        <h2>Billing history</h2>
        {history.map((h, i) => (
          <div className={css.entry} key={i}>
            <span>{date(h.date)}</span>
            <strong>{h.tier}</strong>
            <span>{word[h.status]}</span>
            <b>{h.amount === null ? "—" : money(h.amount)}</b>
          </div>
        ))}
      </section>
      <section className={ui.panel}>
        <h2>Historical exports</h2>
        {mode === "closed" ? (
          <p>
            The self-service window ended. Contact support for a records review.
          </p>
        ) : (
          <>
            <p>
              Download station inspections and business records including
              invoices, payments, approved payroll and authorized certificate
              history.{" "}
              {mode === "archive"
                ? "Available until " + date(data.archiveUntil) + "."
                : "Owner access continues for " +
                  book.archiveDays +
                  " days after expiration."}
            </p>
            <form
              onSubmit={(e) =>
                submit(
                  e,
                  async (code, f) => {
                    const rows = await request("archive", {
                      ...target,
                      site: f.get("site"),
                      code,
                    });
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(
                      new Blob([JSON.stringify(rows)], {
                        type: "application/json",
                      }),
                    );
                    a.download = "emissions-history.json";
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
                    return "Export prepared.";
                  },
                  false,
                )
              }
            >
              <label>
                Station
                <select name="site">
                  {locations.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              {factor}
              <button className={ui.secondary}>
                <Download size={16} /> Download history
              </button>
            </form>
          </>
        )}
      </section>
    </fieldset>
  );
}

function SupportCases({
  data,
  respond,
  locations,
}: {
  data: NonNullable<Overview["support"]>;
  locations: Overview["locations"];
  respond: (
    id: string,
    action: string,
    code: string,
    site?: string,
  ) => Promise<void>;
}) {
  const [status, setStatus] = useState("");
  return (
    <section className={ui.panel}>
      <h2>Platform support</h2>
      {data.held && (
        <p>
          Operations are suspended. Billing and approved historical exports
          remain available.
        </p>
      )}
      <p>Give support this reference to request a setup check.</p>
      <code style={{ overflowWrap: "anywhere" }}>{data.reference}</code>
      <p>
        Approval allows only the named agent to check which setup sections are
        incomplete for 15 minutes. You can revoke access early.
      </p>
      {!data.tickets.length && <p>No support requests.</p>}
      {data.tickets.map((t) => (
        <div key={t.id}>
          <h3>
            {t.purpose === "ACTIVATION" ? "Activation help" : "Missing feature"}{" "}
            · {t.state.toLowerCase()}
          </h3>
          <p>
            Agent {t.agent}
            {t.site &&
              " · " +
                (locations.find((l) => l.id === t.site)?.name ??
                  "Location unavailable")}{" "}
            ·{" "}
            {new Date(t.expires).toLocaleString("en-US", {
              timeZone: "America/New_York",
            })}{" "}
            ET
          </p>
          {["REQUESTED", "APPROVED"].includes(t.state) && (
            <div>
              {t.state === "REQUESTED" && (
                <label>
                  Station for setup check
                  <select id={"station-" + t.id} defaultValue="">
                    <option disabled value="">
                      Select a covered location
                    </option>
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Authenticator or recovery code
                <input
                  id={"consent-" + t.id}
                  type="password"
                  autoComplete="off"
                />
              </label>
              {(t.state === "APPROVED"
                ? ["REVOKED"]
                : ["APPROVED", "REFUSED"]
              ).map((action) => (
                <button
                  key={action}
                  type="button"
                  onClick={async () => {
                    const input = document.getElementById(
                      "consent-" + t.id,
                    ) as HTMLInputElement;
                    const code = input.value;
                    input.value = "";
                    try {
                      await respond(
                        t.id,
                        action,
                        code,
                        action === "APPROVED"
                          ? (
                              document.getElementById(
                                "station-" + t.id,
                              ) as HTMLSelectElement
                            ).value
                          : undefined,
                      );
                      setStatus("Support permission updated.");
                    } catch {
                      setStatus(
                        "Check the code and refresh the request. Access may have expired.",
                      );
                    }
                  }}
                >
                  {action === "APPROVED"
                    ? "Approve setup check"
                    : action === "REFUSED"
                      ? "Refuse"
                      : "Revoke access"}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
      <p role="status">{status}</p>
    </section>
  );
}
