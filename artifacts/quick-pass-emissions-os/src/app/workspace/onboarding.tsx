"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { View } from "@/modules/identity/membership";
import type { Section } from "@/modules/onboarding/contract";
import type { resume, queue } from "@/modules/onboarding/wizard";
import type { mine } from "@/modules/onboarding/access";
import { pages, screens, days } from "./onboarding-fields";
import css from "./onboarding.module.css";

type Ready = Extract<View, { stage: "ready" }>;
type Draft = Awaited<ReturnType<typeof resume>>;
type Values = Record<string, string>;
type Params = Record<string, unknown>;
const sections = Object.keys(screens) as Section[];
const entries = (form: HTMLFormElement) =>
  Object.fromEntries(new FormData(form)) as Values;
async function request<T = void>(
  intent: string,
  params: Params = {},
  action = "setup",
): Promise<T> {
  const r = await fetch("/api/workspace", {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...params,
      action,
      ...(action === "setup" ? { intent } : {}),
    }),
  });
  if (!r.ok) throw Error("Unavailable");
  return (await r.json()).value;
}
function Factor() {
  return (
    <label>
      Authenticator or recovery code
      <input
        autoComplete="one-time-code"
        name="code"
        type="password"
        minLength={6}
        maxLength={64}
        required
      />
    </label>
  );
}

export function Admission({
  login,
}: {
  login: (data: Values) => Promise<void>;
}) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function register(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      v = entries(form);
    setBusy(true);
    try {
      await request("", v, "redeem");
      form.reset();
      setMessage("Invitation accepted. Sign in to continue if needed.");
      await login({ email: v.email, password: v.password });
    } catch {
      setMessage(
        "Check the private code and invited address. Already registered? Sign in or reset your password. Ask for a new invitation if the code expired.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details>
      <summary>Use a private invitation</summary>
      <p>
        Step 1 of 12 · Create your account, verify your mailbox and set up an
        authenticator. Invitations expire in 30 minutes.
      </p>
      <form onSubmit={register}>
        <label>
          Your name
          <input name="name" required maxLength={100} />
        </label>
        <label>
          Invited email
          <input type="email" name="email" required />
        </label>
        <label>
          New account password
          <input
            type="password"
            name="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={128}
            required
          />
        </label>
        <label>
          Private inbox code
          <input type="password" name="token" autoComplete="off" required />
        </label>
        <button disabled={busy}>Create account</button>
      </form>
      <p role="status">{message}</p>
    </details>
  );
}

// The witness and reviewer must be different authenticated platform accounts.
export function ReviewDesk() {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof queue>>>([]);
  const [message, notify] = useState("");
  async function refresh() {
    setRows(await request("queue"));
  }
  function submit(action: string, id?: string) {
    return async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const form = e.currentTarget;
      const { decision, ...v } = entries(form);
      try {
        const value = await request<string>(
          action,
          id
            ? {
                claim: id,
                ...v,
                ...(action === "attest"
                  ? { site: true, signer: true, entity: true }
                  : { approve: decision === "approve" }),
              }
            : { ...v, purpose: "INVITE" },
        );
        form.reset();
        notify(
          action === "attest"
            ? "Evidence reference for the second reviewer · " + value
            : "Recorded",
        );
        await refresh();
      } catch {
        notify(
          "Check the independent evidence, operator identity, claim status and fresh code. A witness cannot review their own evidence.",
        );
      }
    };
  }
  return (
    <details>
      <summary>Private enrollment desk</summary>
      <p>
        Synthetic accounts only. Check authority and evidence independently
        before recording a decision.
      </p>
      <form onSubmit={submit("issue")}>
        <label>
          Invited email
          <input
            required
            name="email"
            type="email"
            pattern=".+@example\.test"
          />
        </label>
        <label>
          Workspace
          <select name="mode">
            <option value="TRIAL">Trial</option>
            <option value="DEMO">Demo</option>
          </select>
        </label>
        <Factor />
        <button>Issue invitation</button>
      </form>
      <button
        onClick={() => void refresh().catch(() => notify("Sign in again."))}
      >
        Refresh pending stations
      </button>
      <p role="status">{message}</p>
      {rows.map((r) => (
        <details key={r.id}>
          <summary>
            {r.business} · {r.station}
          </summary>
          <p>{r.contact}</p>
          <form onSubmit={submit("attest", r.id)}>
            <label>
              Independent station number
              <input name="number" required />
            </label>
            <label>
              Synthetic document digest
              <input name="document" required pattern="[a-f0-9]{64}" />
            </label>
            <label>
              <input type="checkbox" required />
              Verified legal entity, signer authority and site
            </label>
            <Factor />
            <button>Record evidence</button>
          </form>
          <form onSubmit={submit("review", r.id)}>
            <label>
              Verified number
              <input required name="number" />
            </label>
            <label>
              Witness evidence reference
              <input required name="evidence" />
            </label>
            <label>
              Decision
              <select name="decision" required defaultValue="">
                <option value="">Select</option>
                <option value="approve">Approve</option>
                <option value="reject">Reject</option>
              </select>
            </label>
            <Factor />
            <button>Record decision</button>
          </form>
        </details>
      ))}
    </details>
  );
}

function answer(section: Section, v: Values) {
  const data: Params = {};
  for (const [key, f] of Object.entries(screens[section][1])) {
    data[key] =
      f.type === "checkbox"
        ? !!v[key]
        : v[key] === "" && f.optional
          ? null
          : f.type === "number"
            ? Number(v[key])
            : v[key];
  }
  if (section === "pay")
    return {
      ...data,
      kind: "DAILY",
      scheduledDaysPerWeek: null,
      scheduledMinutesPerDay: null,
      volumeThreshold: null,
      volumeIncreaseCents: null,
    };
  if (section === "history" || section === "gcaf") return v.option;
  if (section === "hours")
    return {
      week: days.map((_, i) =>
        v["start" + i] || v["end" + i] ? [v["start" + i], v["end" + i]] : null,
      ),
      holidays: v.holidays ? v.holidays.split(",").map((s) => s.trim()) : [],
    };
  return data;
}
function initial(d: Draft, k: Section): Values {
  if (d.scratch.section === k && d.scratch.fields) return d.scratch.fields;
  const v = d.answers[k];
  if (!v) return {};
  if (typeof v === "string") return { option: v };
  if ("week" in v) {
    const out: Values = { holidays: v.holidays.join(", ") };
    v.week.forEach((pair, i) => {
      if (pair) {
        out["start" + i] = pair[0];
        out["end" + i] = pair[1];
      }
    });
    return out;
  }
  return Object.fromEntries(
    Object.entries(v).map(([k, x]) => [
      k,
      x === false || x == null ? "" : String(x),
    ]),
  );
}
function summary(d: Draft, k: Section) {
  const v = d.answers[k];
  if (!v) return "Deferred";
  if (typeof v === "string") return screens[k][1].option.values?.[v];
  if ("week" in v)
    return (
      v.week
        .map((x, i) => days[i].slice(0, 3) + " " + (x?.join("–") ?? "closed"))
        .join(" · ") +
      (v.holidays.length ? " · Closed " + v.holidays.join(", ") : "")
    );
  const input = initial(d, k);
  return Object.entries(screens[k][1])
    .flatMap(([key, f]) => {
      if (k === "station" && key === "number") return [];
      const display =
        f.type === "checkbox"
          ? input[key]
            ? "Yes"
            : "No"
          : f.values?.[input[key]] || input[key] || "—";
      return [f.title + " · " + display];
    })
    .join("   /   ");
}
const hints: Record<Section, string> = {
  profile:
    "Enter the address, a 7–32 character phone number and a valid test email.",
  station:
    "Enter GA and six digits. Existing, expired or conflicting claims need independent review.",
  pricing: "Enter 1 to 1,000,000 cents.",
  team: "Enter an inspector name or a verified @example.test manager address.",
  pay: "Use positive daily cents and a nonnegative threshold and commission.",
  hours:
    "Enter both times with closing after opening. Use distinct YYYY-MM-DD holidays.",
  billing:
    "Use a 1–8 character alphanumeric prefix, positive cents, 0–365 days and 0–10,000 tax basis points.",
  stock: "Check the order minimum of 300 and a 7–90 day usage window.",
  history: "Choose manual reports or start without history.",
  gcaf: "Choose offline access or a review request.",
};

type Run = (work: () => Promise<void>, hint?: string) => void;
function Editor({
  draft,
  section,
  refresh,
  run,
  back,
}: {
  draft: Draft;
  section: Section;
  refresh: () => Promise<void>;
  run: Run;
  back: () => void;
}) {
  const [lead, fields] = screens[section],
    values = initial(draft, section);
  const active = draft.state === "ACTIVE",
    optional = !["profile", "station"].includes(section);
  const version = useRef(draft.version);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [status, notify] = useState("");
  useEffect(() => () => clearTimeout(timer.current), []);
  function changed(e: FormEvent<HTMLFormElement>) {
    if (active) return;
    const v = entries(e.currentTarget);
    delete v.number;
    clearTimeout(timer.current);
    notify("Saving…");
    timer.current = setTimeout(() => {
      chain.current = chain.current.then(async () => {
        version.current = await request<number>("checkpoint", {
          id: draft.id,
          version: version.current,
          section,
          fields: v,
        });
        notify("Progress saved");
      });
      void chain.current.catch(() =>
        notify("Save paused. Reload to check the latest version."),
      );
    }, 350);
  }
  function commit(fields: Values | null) {
    clearTimeout(timer.current);
    run(async () => {
      await chain.current;
      await request(active ? "later" : "save", {
        id: draft.id,
        version: version.current,
        section,
        value: fields ? answer(section, fields) : null,
        ...(active ? { code: fields?.code } : {}),
      });
      await refresh();
    }, hints[section] + " If another session or reviewer changed setup, reload first.");
  }
  return (
    <>
      <h2>{pages[section]}</h2>
      <p>{lead}</p>
      <form
        className={css.grid}
        onChange={changed}
        onSubmit={(e) => {
          e.preventDefault();
          commit(entries(e.currentTarget));
        }}
      >
        {section === "hours" &&
          days.map((day, i) => (
            <div key={day} className={css.pair}>
              {["opens", "closes"].map((s, j) => {
                const n = (j ? "end" : "start") + i;
                return (
                  <label key={n}>
                    {day} {s}
                    <input type="time" name={n} defaultValue={values[n]} />
                  </label>
                );
              })}
            </div>
          ))}
        {Object.entries(fields).map(([k, f]) => (
          <label key={k}>
            {f.title}
            {f.optional ? " (optional)" : ""}
            {f.values ? (
              <select name={k} defaultValue={values[k]}>
                {Object.entries(f.values).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type={f.type}
                name={k}
                required={!f.optional && f.type !== "checkbox"}
                min={f.type === "number" ? 0 : undefined}
                pattern={k === "number" ? "[Gg][Aa][0-9]{6}" : undefined}
                defaultChecked={f.type === "checkbox" ? !!values[k] : undefined}
                defaultValue={f.type === "checkbox" ? undefined : values[k]}
              />
            )}
          </label>
        ))}
        {active && <Factor />}
        <div className={css.actions}>
          <button>{active ? "Approve item" : "Save and continue"}</button>
          {optional && !active && (
            <button
              type="button"
              className={css.light}
              onClick={() => commit(null)}
            >
              Skip for now
            </button>
          )}
          {(active || draft.step === "review") && (
            <button
              type="button"
              className={css.light}
              onClick={() => {
                clearTimeout(timer.current);
                if (active) {
                  back();
                  return;
                }
                run(async () => {
                  await chain.current;
                  await request("discard", {
                    id: draft.id,
                    version: version.current,
                  });
                  await refresh();
                });
              }}
            >
              Cancel edit
            </button>
          )}
          <span role="status">{status}</span>
        </div>
      </form>
    </>
  );
}

export function SetupHub({ view }: { view: Ready }) {
  const [drafts, list] = useState<Awaited<ReturnType<typeof mine>>>([]);
  const [d, set] = useState<Draft>();
  const [editing, edit] = useState<Section>();
  const [message, notify] = useState("");
  const [busy, wait] = useState(false);
  const requestId = useRef<string | null>(null);
  const selected = view.selected;
  const canAdd = selected?.role === "OWNER" && !selected.trialUntil;
  const load = async (id: string) => {
    const row = await request<Draft>("resume", { id });
    set(row);
    edit(undefined);
  };
  const empty = !view.choices.length;
  useEffect(() => {
    let here = true;
    void request<Awaited<ReturnType<typeof mine>>>("mine")
      .then(async (rows) => {
        if (!here) return;
        list(rows);
        set((prior) =>
          rows.some((row) => row.id === prior?.id) ? prior : undefined,
        );
        if (empty && rows[0]) {
          const draft = await request<Draft>("resume", { id: rows[0].id });
          if (here) set(draft);
        }
      })
      .catch(() => {
        if (here)
          notify(
            "Setup is unavailable. Sign in again or check the selected business.",
          );
      });
    return () => {
      here = false;
    };
  }, [empty, view.nonce]);
  const run: Run = async (work, hint) => {
    if (busy) return;
    notify("");
    wait(true);
    try {
      await work();
    } catch {
      notify(
        hint ??
          "Check your current access and a fresh authentication code. Reload to resume the last saved step.",
      );
    } finally {
      wait(false);
    }
  };
  function submit(work: (v: Values) => Promise<void>) {
    return (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const form = e.currentTarget,
        v = entries(form);
      form.reset();
      run(() => work(v));
    };
  }
  async function enter(row: Draft, manual = false) {
    const who = await request<Ready>("", {}, "view");
    const choice = who.choices.find((c) => c.stationId === row.stationId);
    if (!choice) throw Error();
    await request(
      "",
      {
        memberId: choice.memberId,
        stationId: choice.stationId,
        nonce: who.nonce,
      },
      "switch",
    );
    window.location.assign(manual ? "/settings/gcaf" : "/dashboard");
  }
  if (!d) {
    if (!drafts.length && !canAdd && !message) return null;
    return (
      <section className={css.panel}>
        <h2>Business setup</h2>
        <p role="status">{message}</p>
        <fieldset disabled={busy}>
          {drafts.map((row, i) => (
            <button key={row.id} onClick={() => run(() => load(row.id))}>
              {row.state === "ACTIVE" ? "Review setup" : "Resume setup"} ·{" "}
              {row.mode.toLowerCase()} {i + 1}
            </button>
          ))}
          {canAdd && (
            <details>
              <summary>Create another business</summary>
              <p>
                Confirm owner access for {selected.business}. The new trial will
                have its own settings and empty history.
              </p>
              <form
                onSubmit={(event) =>
                  submit(async (v) => {
                    requestId.current ??= crypto.randomUUID();
                    const id = await request<string>("additional", {
                      nonce: view.nonce,
                      request: requestId.current,
                      code: v.code,
                    });
                    await load(id);
                    requestId.current = null;
                    list(await request("mine"));
                  })(event)
                }
              >
                <Factor />
                <button>Create new setup</button>
              </form>
            </details>
          )}
        </fieldset>
      </section>
    );
  }
  const active = d.state === "ACTIVE";
  const section =
    editing ?? (active ? "review" : (d.scratch.section ?? d.step));
  const index = Object.keys(pages).indexOf(section) + 1;
  const refresh = () => load(d.id);
  const pointer = { id: d.id, version: d.version };
  const waiting = d.locations.find((l) =>
    ["PENDING", "VERIFIED"].includes(l.state),
  );
  const bind = async (code: string, slot?: number) => {
    await request(slot ? "bind" : "activate", {
      ...pointer,
      preview: d.preview,
      code,
      confirm: true,
      ...(slot ? { slot } : {}),
    });
    await refresh();
    list(await request("mine"));
  };
  return (
    <section className={css.panel}>
      <div className={css.top}>
        <strong>Business setup</strong>
        <span>
          {d.mode === "DEMO" ? "Demo" : "Trial"} ·{" "}
          {active ? "Active" : "Step " + index + " of 12"}
        </span>
      </div>
      <progress max={12} value={index} aria-label="Setup progress" />
      <div className={css.layout}>
        <ol>
          {Object.entries(pages).map(([k, label], i) => (
            <li key={k} aria-current={section === k ? "step" : undefined}>
              <span>
                {i === 0 || (i < 11 && d.answers[k as Section]) ? "✓" : i + 1}
              </span>
              {label}
            </li>
          ))}
        </ol>
        <fieldset disabled={busy}>
          {section !== "review" ? (
            <Editor
              key={section + d.id + d.version}
              draft={d}
              section={section}
              run={run}
              refresh={refresh}
              back={() => run(refresh)}
            />
          ) : (
            <>
              <h2>{active ? "Workspace ready" : pages.review}</h2>
              {!active && (
                <p>
                  {d.days}-day {d.mode.toLowerCase()} · No payment or automatic
                  renewal
                </p>
              )}
              <p>
                {d.answers.profile?.name} · {d.station?.name} ·{" "}
                {d.station?.state?.toLowerCase()}
              </p>
              <p>
                {active
                  ? "Complete deferred items here. Change approved policies in Business Settings."
                  : "Open any section to check your answers. Only approved amounts and policies will apply."}
              </p>
              {sections.map((k) => (
                <details key={k}>
                  <summary>
                    {pages[k]} · {d.answers[k] ? "Saved" : "Deferred"}
                  </summary>
                  <p>{summary(d, k)}</p>
                  {(!active || !d.answers[k]) && (
                    <button className={css.light} onClick={() => edit(k)}>
                      {active ? "Complete " : "Edit "}
                      {pages[k]}
                    </button>
                  )}
                </details>
              ))}
              {!active &&
                d.station?.state === "VERIFIED" &&
                !d.scratch.section && (
                  <form onSubmit={submit((v) => bind(v.code))}>
                    <Factor />
                    <button>Approve and create workspace</button>
                  </form>
                )}
              {!active && d.station?.state !== "VERIFIED" && (
                <p>
                  {d.station?.state === "PENDING"
                    ? "Station review is pending. You can return later."
                    : "Edit station ownership to submit a new claim."}
                </p>
              )}
              {active && (
                <>
                  <p>
                    Access ends{" "}
                    {new Date(d.expires!).toLocaleString("en-US", {
                      timeZone: "America/New_York",
                    })}{" "}
                    Eastern.
                  </p>
                  <div className={css.actions}>
                    <button onClick={() => run(() => enter(d))}>
                      Open workspace
                    </button>
                    {d.answers.history === "MANUAL" && (
                      <button onClick={() => run(() => enter(d, true))}>
                        Manual report access
                      </button>
                    )}
                  </div>
                  {d.answers.team?.contact && (
                    <details>
                      <summary>
                        Inspector invitation ·{" "}
                        {d.staffConfirmed
                          ? "Confirmed"
                          : d.staffInvitePending
                            ? "Pending"
                            : "Not sent"}
                      </summary>
                      <p>
                        Confirm {d.answers.team.contact} for the inspector. This
                        grants no login, station access or payroll approval.
                      </p>
                      {!d.staffConfirmed && (
                        <>
                          <form
                            onSubmit={submit(async (v) => {
                              await request("staff", {
                                ...pointer,
                                code: v.code,
                              });
                              await refresh();
                            })}
                          >
                            <Factor />
                            <button>
                              {d.staffInvitePending
                                ? "Replace invitation"
                                : "Invite inspector"}
                            </button>
                          </form>
                          {d.staffInvitePending && (
                            <form
                              onSubmit={submit(async (v) => {
                                await request("staff", {
                                  ...pointer,
                                  code: v.code,
                                  token: v.token,
                                });
                                await refresh();
                              })}
                            >
                              <label>
                                Confirmation from inspector
                                <input
                                  type="password"
                                  name="token"
                                  autoComplete="off"
                                  required
                                />
                              </label>
                              <Factor />
                              <button>Confirm address</button>
                            </form>
                          )}
                        </>
                      )}
                    </details>
                  )}
                  {d.answers.team?.manager && (
                    <details>
                      <summary>Invite station manager</summary>
                      <p>
                        Send station-only access to {d.answers.team.manager} if
                        their account is verified. This will select the new
                        station.
                      </p>
                      <form
                        onSubmit={submit(async (v) => {
                          const who = await request<Ready>("", {}, "view");
                          const choice = who.choices.find(
                            (c) => c.stationId === d.stationId,
                          );
                          if (!choice) throw Error();
                          const nonce = await request<string>(
                            "",
                            {
                              nonce: who.nonce,
                              memberId: choice.memberId,
                              stationId: choice.stationId,
                            },
                            "switch",
                          );
                          await request(
                            "",
                            {
                              nonce,
                              role: "STATION",
                              email: d.answers.team?.manager,
                              code: v.code,
                            },
                            "invite",
                          );
                          notify(
                            "Invitation requested for the verified station manager.",
                          );
                        })}
                      >
                        <Factor />
                        <button>Request invitation</button>
                      </form>
                    </details>
                  )}
                  <h3>Additional locations</h3>
                  {d.locations.map((l) => (
                    <p key={l.id}>
                      {l.name} · {l.state.toLowerCase()}
                    </p>
                  ))}
                  {!waiting && (
                    <form
                      onSubmit={submit(async (v) => {
                        await request("location", {
                          ...pointer,
                          code: v.code,
                          value: { number: v.number, name: v.name },
                        });
                        await refresh();
                      })}
                    >
                      <label>
                        Station name
                        <input required name="name" />
                      </label>
                      <label>
                        Georgia station number
                        <input
                          name="number"
                          required
                          pattern="[Gg][Aa][0-9]{6}"
                        />
                      </label>
                      <Factor />
                      <button>Request verification</button>
                    </form>
                  )}
                  {waiting?.state === "VERIFIED" && (
                    <form onSubmit={submit((v) => bind(v.code, waiting.slot))}>
                      <Factor />
                      <button>Activate location</button>
                    </form>
                  )}
                </>
              )}
              <div className={css.actions}>
                <button className={css.light} onClick={() => run(refresh)}>
                  Refresh verification
                </button>
              </div>
            </>
          )}
          <p role="status">{busy ? "Working…" : message}</p>
          {message && (
            <button className={css.light} onClick={() => run(refresh)}>
              Reload saved setup
            </button>
          )}
          {!empty && (
            <button
              className={css.light}
              onClick={() => {
                set(undefined);
                edit(undefined);
              }}
            >
              Return to account
            </button>
          )}
        </fieldset>
      </div>
    </section>
  );
}
