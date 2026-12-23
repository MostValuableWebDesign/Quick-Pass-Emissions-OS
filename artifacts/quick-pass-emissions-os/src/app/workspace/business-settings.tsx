"use client";
import { useEffect, useState, type FormEvent } from "react";
import {
  Building2,
  MapPin,
  History,
  CalendarDays,
  Check,
  ArrowRight,
} from "lucide-react";
import { addDays } from "@/lib/time";
import { readBusinessHours } from "@/lib/business-hours";
import {
  effective,
  stationSections,
  type Change,
  type Section,
} from "@/modules/configuration/contract";
import type { SettingsView } from "@/modules/configuration/service";
import type { summarize } from "@/modules/configuration/report";
import type { Props } from "./operations";
import { Fields, fromForm, names, label } from "./settings-fields";
import ui from "./business-settings.module.css";

type Send = Props["send"];
type Selection = {
  consolidated?: boolean;
  subscription?: boolean;
  managed: boolean;
  business: string;
  station: string;
  stationId: string;
};
type Preview = {
  affected: string[];
  preview: string;
  revision: number;
  due: string | null;
  dailyCents: number | null;
  change: Change;
};
const money = (n: number | null) =>
  n === null
    ? "Unavailable"
    : new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
      }).format(n / 100);
function initialValues(model: SettingsView, k: Section, target: string) {
  const { current: c } = model;
  if (k === "pay" && target) {
    const agreement = model.agreements.find((a) => a.employeeId === target);
    const policy = model.commissions.find((a) => a.employeeId === target);
    if (agreement || policy)
      return {
        ...agreement,
        ...policy,
        kind: agreement?.kind === "FIXED" ? "" : agreement?.kind,
      };
  }
  if (k === "profile")
    return {
      name: c.name,
      address: c.address,
      theme: c.brandTheme,
      email: c.contactEmail,
      phone: c.phone,
    };
  if (k === "pricing") return { priceCents: c.testPriceCents };
  if (k === "billing")
    return {
      prefix: c.invoicePrefix,
      termsDays: c.dealerTermsDays,
      unitCents: c.dealerRateCents,
      taxBps: c.dealerTaxBps,
    };
  if (k === "dealer") {
    const r = model.dealers.find((x) => x.id === target);
    return {
      termsDays: r?.termsDays,
      unitCents: r?.defaultRateCents,
      taxBps: r?.taxBps,
    };
  }
  if (k === "hours" && model.legacy?.configured) {
    let hours;
    try {
      hours = readBusinessHours(model.legacy.operatingHours);
    } catch {
      return {};
    }
    return {
      week: Array.from({ length: 7 }, (_, i) => {
        const r = hours[String(i + 1)];
        return r ? [r.open, r.close] : null;
      }),
    };
  }
  return k === "features" ? model.access.requested : {};
}
function display(key: string, value: unknown): string {
  if (key === "logo") return value ? "Custom image" : "No image";
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (Array.isArray(value))
    return (
      value
        .map((x) =>
          x === null ? "Closed" : Array.isArray(x) ? x.join("–") : String(x),
        )
        .join(", ") || "None"
    );
  return String(value ?? "—");
}
function Summary({ send, today }: { send: Send; today: string }) {
  const [lines, setLines] = useState<ReturnType<typeof summarize>>();
  const [message, setMessage] = useState("");
  return (
    <section className={ui.panel}>
      <h2>All locations</h2>
      <p>
        Imported visits only. Missing prices, missing visits or unknown payments
        leave the estimate unavailable. Totals exclude shared expenses and stock
        balances.
      </p>
      <form
        className={ui.grid}
        onSubmit={async (e) => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          setLines(undefined);
          setMessage("Loading…");
          try {
            setLines(
              (await send(
                "settings",
                Object.fromEntries(values),
              )) as ReturnType<typeof summarize>,
            );
            setMessage("");
          } catch {
            setMessage("Check access and the selected dates.");
          }
        }}
      >
        <label>
          From
          <input
            name="start"
            type="date"
            required
            max={today}
            defaultValue={today.slice(0, 7) + "01"}
          />
        </label>
        <label>
          Through
          <input
            name="end"
            type="date"
            required
            max={today}
            defaultValue={today}
          />
        </label>
        <button>Compare locations</button>
      </form>
      <p role="status">{message}</p>
      {lines?.map((r, i) => (
        <div className={ui.line} key={i}>
          <strong>{r.name}</strong>
          <span>
            {r.tests} visits · {r.paid} paid
          </span>
          <strong>{money(r.estimateCents)}</strong>
          {!!(r.unknown + r.unpriced) && (
            <span>
              {r.unknown} unknown · {r.unpriced} without price
            </span>
          )}
        </div>
      ))}
    </section>
  );
}

export function BusinessSettings({
  choice,
  send,
}: {
  choice: Selection;
  send: Send;
}) {
  const [model, setModel] = useState<SettingsView>(),
    [error, setError] = useState(false);
  const [section, setSection] = useState<Section>("profile"),
    [station, setStation] = useState(false);
  const [target, setTarget] = useState(""),
    [status, setStatus] = useState("");
  useEffect(() => {
    let live = true;
    const digest = window.location.hash === "#digest";
    void send("settings")
      .then((r) => {
        if (live) {
          setModel(r as SettingsView);
          if (digest) setSection("digest");
        }
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
    };
  }, [send]);
  const options = station
    ? stationSections
    : (Object.keys(names) as Section[]).filter((k) => k !== "assignment");
  function select(k: Section) {
    setSection(k);
    setTarget("");
    setStatus("");
  }
  const scope = station ? choice.station : choice.business;
  return (
    <div className={ui.main}>
      <span className={ui.eyebrow}>{choice.business}</span>
      <h1>Business settings</h1>
      {choice.subscription && (
        <a href="/settings/subscription">Subscription &amp; Billing →</a>
      )}
      <div className={ui.scope} role="group" aria-label="Settings scope">
        <button
          aria-pressed={!station}
          onClick={() => {
            setStation(false);
            select("profile");
          }}
        >
          <Building2 size={17} />
          Business defaults
        </button>
        <button
          aria-pressed={station}
          onClick={() => {
            setStation(true);
            select("pricing");
          }}
        >
          <MapPin size={17} />
          Station · {choice.station}
        </button>
      </div>
      {!model ? (
        <p role="status">
          {error
            ? "Settings unavailable. Check your active workspace and owner access."
            : "Loading your settings…"}
        </p>
      ) : (
        <div className={ui.layout}>
          <nav aria-label="Settings sections" className={ui.nav}>
            {options.map((k) => (
              <button
                key={k}
                aria-pressed={section === k}
                onClick={() => select(k)}
              >
                {names[k]}
              </button>
            ))}
          </nav>
          <div className={ui.body}>
            <label className={ui.compact}>
              Settings section
              <select
                value={section}
                onChange={(e) => select(e.target.value as Section)}
              >
                {options.map((k) => (
                  <option key={k} value={k}>
                    {names[k]}
                  </option>
                ))}
              </select>
            </label>
            <section className={ui.panel}>
              <span className={ui.eyebrow}>
                {station ? "Station" : "Business"} · {scope}
              </span>
              <h2>{names[section]}</h2>
              {["assignment", "pay", "dealer"].includes(section) && (
                <label>
                  {section === "dealer" ? "Dealership" : "Employee"}
                  <select
                    value={target}
                    onChange={(e) => {
                      setStatus("");
                      setTarget(e.target.value);
                    }}
                  >
                    <option value="">
                      {section === "pay"
                        ? "Business template"
                        : "Choose a record"}
                    </option>
                    {(section === "dealer"
                      ? model.dealers
                      : model.employees.filter(
                          (e) => section !== "pay" || e.eligible,
                        )
                    ).map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <p role="status" className={ui.saved}>
                {status}
              </p>
              {(!["assignment", "dealer"].includes(section) || target) && (
                <Editor
                  key={[section, station, target, model.rows.length].join("/")}
                  {...{ model, choice, send, target, section, station }}
                  saved={(v) => {
                    setModel(v);
                    setStatus("Approved revision saved.");
                  }}
                />
              )}
            </section>
            {!station && choice.consolidated !== false && (
              <Summary send={send} today={model.today} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Editor({
  model,
  choice,
  section: k,
  station,
  target,
  send,
  saved,
}: {
  model: SettingsView;
  choice: Selection;
  section: Section;
  station: boolean;
  target: string;
  send: Send;
  saved: (v: SettingsView) => void;
}) {
  const id = station ? choice.stationId : null;
  const { rows, today } = model;
  const versions = rows.filter(
    (r) => r.section === k && r.stationId === id && r.target === target,
  );
  const last = versions[0];
  const current = effective(rows, k, id, today, target);
  const base = effective(rows, k, null, today);
  const inherited = !!(station && current && !current.row.stationId);
  const managed = choice.managed && ["billing", "dealer"].includes(k);
  const next = last
    ? last.effectiveDate > today
      ? addDays(last.effectiveDate, k === "pay" ? 1 : 0)
      : last.effectiveDate === today
        ? addDays(today, 1)
        : today
    : managed
      ? addDays(today, 1)
      : today;
  const min = managed && next <= today ? addDays(today, 1) : next;
  const agreement =
    k === "pay"
      ? model.agreements.find((a) => a.employeeId === target)
      : undefined;
  const commission =
    k === "pay"
      ? model.commissions.find((a) => a.employeeId === target)
      : undefined;
  const initial =
    (last && !last.settings.inherit
      ? last.settings
      : (current?.row.settings ??
        (k === "pay" && target && !agreement && !commission
          ? base?.row.settings
          : undefined))) ?? initialValues(model, k, target);
  const [inherit, setInherit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<Preview>();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setMessage("");
    try {
      if (pending) {
        await send(
          "publishSettings",
          { change: pending.change, preview: pending.preview },
          String(f.get("code")),
        );
        saved((await send("settings")) as SettingsView);
      } else {
        const change: Change = {
          section: k,
          target,
          level: station ? "station" : "business",
          effectiveDate: String(f.get("date")),
          reason: String(f.get("reason")),
          confirmManagedTerms: f.has("confirm"),
          settings: fromForm(k, f),
          expected: last?.revision ?? 0,
          requestId: crypto.randomUUID(),
        };
        const result = (await send("settings", { change })) as Preview;
        setPending({ ...result, change });
      }
    } catch {
      setMessage(
        pending
          ? "Approval failed. Verify your code and refresh if another owner made a change."
          : "Check the values, effective date, existing approvals and feature availability.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p className={ui.badge}>
        {current
          ? (inherited
              ? "Inherited from business"
              : station
                ? "Station override"
                : "Business policy") +
            " · from " +
            current.row.effectiveDate
          : "No dated policy · existing records unchanged"}
      </p>
      {current && (
        <details>
          <summary>Current values</summary>
          <Values values={current.row.settings} />
        </details>
      )}
      {last?.effectiveDate > today && (
        <p>
          Scheduled for {last.effectiveDate}.{" "}
          {k === "pay"
            ? "Changes require a later effective date."
            : "Editing this date supersedes the pending revision."}{" "}
          Earlier versions remain in history.
        </p>
      )}
      {k === "pay" && !target && (
        <p>
          Only active, eligible inspectors appear in the employee list.
          Individual approvals require the relevant features.
        </p>
      )}
      {k === "pay" && target && (agreement || commission) && (
        <details>
          <summary>Current employee agreement</summary>
          {agreement && <Values values={agreement} />}
          {commission && <Values values={commission} />}
        </details>
      )}
      {k === "pay" && target && !last && !agreement && !commission && base && (
        <p>
          Starting from the business template. Verify the individual agreement
          before approval.
        </p>
      )}
      <form onSubmit={submit}>
        <fieldset disabled={busy || !!pending}>
          {station && k !== "assignment" && base && (
            <label className={ui.check}>
              <input
                name="inherit"
                type="checkbox"
                checked={inherit}
                onChange={(e) => setInherit(e.target.checked)}
              />
              Use business defaults
            </label>
          )}
          {!inherit && (
            <div className={ui.grid}>
              <Fields
                section={k}
                initial={initial}
                model={model}
                target={target}
              />
            </div>
          )}
          <div className={ui.policy}>
            <label>
              Effective date
              <input
                type="date"
                name="date"
                required
                min={min}
                defaultValue={min}
              />
            </label>
            <label>
              Reason for change
              <input name="reason" required maxLength={500} />
            </label>
          </div>
          {managed && (
            <label className={ui.confirm}>
              <input type="checkbox" required name="confirm" />I authorize these
              prospective Quick Pass terms. The current issue offset is 15 days
              unless an earlier decision applies. Existing invoices retain their
              due dates.
            </label>
          )}
        </fieldset>
        {pending ? (
          <div className={ui.preview}>
            <h3>Confirm revision {pending.revision}</h3>
            <p>
              <CalendarDays size={16} /> Effective{" "}
              {pending.change.effectiveDate} · {pending.change.reason}
            </p>
            {stationSections.includes(k) && (
              <p>
                Applies to ·{" "}
                {pending.affected.join(", ") ||
                  "No active locations inherit this setting"}
              </p>
            )}
            <Values values={pending.change.settings} />
            {pending.due && (
              <p>
                Example due date for an invoice issued that day · {pending.due}
              </p>
            )}
            {pending.dailyCents !== null && (
              <p>Daily base · {money(pending.dailyCents)}</p>
            )}
            <label>
              Authenticator or recovery code
              <input
                name="code"
                required
                type="password"
                autoComplete="one-time-code"
              />
            </label>
            <div className={ui.buttons}>
              <button disabled={busy}>
                <Check size={16} />
                Approve revision
              </button>
              <button
                className={ui.secondary}
                type="button"
                disabled={busy}
                onClick={() => {
                  setPending(undefined);
                  setMessage("");
                }}
              >
                Edit values
              </button>
            </div>
          </div>
        ) : (
          <button disabled={busy}>
            Preview changes <ArrowRight size={16} />
          </button>
        )}
        <p role="alert">{message}</p>
      </form>
      {!!versions.length && (
        <details>
          <summary>
            <History size={16} /> Approval history · {versions.length}
          </summary>
          {versions.map((r) => (
            <details key={r.id}>
              <summary>
                Revision {r.revision} · {r.effectiveDate} · {r.reason}
              </summary>
              <p>
                Approved by membership {r.memberId} ·{" "}
                {new Date(r.createdAt).toLocaleString("en-US", {
                  timeZone: "America/New_York",
                })}{" "}
                ET
              </p>
              <Values values={r.settings} />
            </details>
          ))}
        </details>
      )}
    </>
  );
}
function Values({ values }: { values: Record<string, unknown> }) {
  return (
    <dl className={ui.values}>
      {Object.entries(values).map(([k, v]) => (
        <div key={k}>
          <dt>{label(k)}</dt>
          <dd>{display(k, v)}</dd>
        </div>
      ))}
    </dl>
  );
}
