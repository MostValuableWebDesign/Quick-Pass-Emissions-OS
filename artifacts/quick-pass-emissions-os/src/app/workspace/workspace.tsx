"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { Shell } from "@/components/shell";
import { ALL } from "@/lib/navigation";
import { screens, visible } from "@/modules/operations/screens";
import {
  capabilities,
  available,
  type Command,
} from "@/modules/operations/permissions";
import { Subscription } from "./subscription";
import { BusinessSettings } from "./business-settings";
import { BRAND_THEMES } from "@/modules/setup/catalog";
import { Admission, SetupHub, ReviewDesk } from "./onboarding";
import { Operations } from "./operations";
import type { View, roster } from "@/modules/identity/membership";
import type { ConnectionView } from "@/modules/gcaf/independent/contract";
import type { View as Activity } from "@/modules/gcaf/retrieval/view";
import { reports } from "@/modules/identity/reports";
import styles from "./workspace.module.css";

type Session = View | { stage: "login" };
type Member = Awaited<ReturnType<typeof roster>>[number];
type Row = Record<string, string | number | boolean | null>;
type Params = Record<string, unknown>;
const permissions = ["payroll", "finance", "billing", "staff", "export"];
const roles = (
  <>
    <option value="STATION">Station manager</option>
    <option value="MANAGER">Business manager</option>
    <option value="OWNER">Business owner</option>
  </>
);
const password = (
  <label>
    Password
    <input
      name="password"
      type="password"
      minLength={12}
      required
      autoComplete="current-password"
    />
  </label>
);
const token = (
  <label>
    Inbox token
    <input type="password" required name="token" autoComplete="off" />
  </label>
);
const proof = (
  <label>
    Authenticator or recovery code
    <input type="password" name="code" required autoComplete="one-time-code" />
  </label>
);
const email = (
  <label>
    Email
    <input type="email" name="email" autoComplete="email" required />
  </label>
);
async function call<T>(action: string, data: Params = {}): Promise<T> {
  const response = await fetch("/api/workspace", {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...data, action }),
  });
  if (!response.ok) throw Error();
  return (await response.json()).value;
}
function save(name: string, data: BlobPart) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([data], { type: "application/octet-stream" }),
  );
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
function context(view: Session) {
  return JSON.stringify([
    view.stage,
    view.stage !== "login" && view.email,
    view.stage === "ready" && [
      view.nonce,
      view.selected,
      view.choices,
      view.payers,
    ],
  ]);
}
export function Workspace({
  operational = false,
  onboarding = false,
}: {
  operational?: boolean;
  onboarding?: boolean;
}) {
  const path = usePathname(),
    router = useRouter();
  const accountPage =
    !operational || path === "/workspace" || path === "/settings/account";
  const reportsPage = !operational || path === "/reports";
  const providerPage =
    !operational || path === "/settings/gcaf" || path === "/automation";
  const [view, setView] = useState<Session>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[]>();
  const [secret, setSecret] = useState<string>();
  const [report, setReport] = useState<{ name: string; rows: Row[] }>();
  const [members, setMembers] = useState<Member[]>();
  const [providers, setProviders] = useState<ConnectionView[]>();
  const [activity, setActivity] = useState<Activity>();
  const channel = useRef<BroadcastChannel | null>(null);
  const epoch = useRef(0);
  const current = useRef("");
  function clear() {
    setReport(undefined);
    setMembers(undefined);
    setProviders(undefined);
    setActivity(undefined);
    setCodes(undefined);
    setSecret(undefined);
    setMessage("");
  }
  const update = useCallback((v: Session) => {
    if (current.current !== context(v)) {
      clear();
      current.current = context(v);
      epoch.current++;
    }
    setView(v);
  }, []);
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      const generation = epoch.current;
      try {
        const next = await call<Session>("view");
        if (alive && generation === epoch.current) update(next);
      } catch {
        if (alive && generation === epoch.current) {
          update({ stage: "login" });
          setMessage("Session unavailable. Sign in again.");
        }
      }
    };
    const reset = () => {
      epoch.current++;
      clear();
      setView(undefined);
      void refresh();
    };
    const resume = (e: PageTransitionEvent) => {
      if (e.persisted) reset();
    };
    const bus = new BroadcastChannel("qp-workspace");
    channel.current = bus;
    bus.onmessage = reset;
    void refresh();
    const timer = setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", resume);
    return () => {
      alive = false;
      clearInterval(timer);
      bus.close();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", resume);
    };
  }, [update]);
  const ready = view?.stage === "ready" ? view : null;
  const choice = ready?.selected,
    owner = choice?.role === "OWNER";
  const nonce = ready?.nonce;
  const run = useCallback(
    async (action: string, fields: Params = {}) => {
      if (busy) return;
      setBusy(true);
      setMessage("");
      const generation = ++epoch.current;
      if (action === "switch" || action === "logout") clear();
      const bound = [
        "switch",
        "accept",
        "change",
        "invite",
        "report",
        "roster",
        "export",
        "file",
        "provider",
      ].includes(action);
      try {
        const value = await call<unknown>(
          action,
          bound ? { ...fields, nonce } : fields,
        );
        if (generation !== epoch.current) return;
        const next = await call<Session>("view");
        if (generation !== epoch.current) return;
        const changed = current.current !== context(next);
        update(next);
        if (changed || ["change", "logout", "devices"].includes(action))
          channel.current?.postMessage("refresh");
        if (
          action === "switch" &&
          operational &&
          changed &&
          next.stage === "ready" &&
          next.selected
        ) {
          router.replace("/dashboard");
          router.refresh();
          return;
        }
        if (bound && changed) return;
        switch (action) {
          case "begin":
            setSecret(new URL(String(value)).searchParams.get("secret")!);
            break;
          case "devices":
          case "verify":
            if (value) setCodes(value as string[]);
            break;
          case "verifyStart":
          case "resetStart":
          case "invite":
            setMessage("Check the private test inbox for eligible accounts.");
            break;
          case "reset":
            setMessage("Password changed. Sign in again.");
            break;
          case "roster":
            setMembers(value as Member[]);
            break;
          case "change":
            setMembers(undefined);
            setMessage("Membership updated. Reopen Members to review access.");
            break;
          case "report":
            setReport({ name: String(fields.domain), rows: value as Row[] });
            break;
          case "export":
            save(
              String(fields.domain) + ".json",
              JSON.stringify(value, null, 2),
            );
            break;
          case "file":
            save(
              "attachment.bin",
              Uint8Array.from(atob(String(value)), (c) => c.charCodeAt(0)),
            );
            break;
          case "provider":
            if (fields.operation === "connections")
              setProviders(value as ConnectionView[]);
            else if (fields.operation === "activity")
              setActivity(value as Activity);
            else if (fields.operation === "source")
              save("inspection-evidence.txt", String(value));
            else {
              setProviders(undefined);
              setActivity(undefined);
              setMessage(
                "Request processed. Refresh connections or activity for the current status.",
              );
            }
        }
      } catch {
        if (generation !== epoch.current) return;
        clear();
        const next = await call<Session>("view").catch(() => ({
          stage: "login" as const,
        }));
        if (generation === epoch.current) {
          update(next);
          setMessage(
            "Request denied or expired. Check your access and use a fresh code.",
          );
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, nonce, update, operational, router],
  );
  function submit(action: string, build?: (f: FormData) => Params) {
    return (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      event.currentTarget.reset();
      void run(action, build ? build(data) : Object.fromEntries(data));
    };
  }
  const send = useCallback(
    async (command: Command, data?: Params, code?: string) => {
      const generation = epoch.current;
      const result = await call<unknown>("operate", {
        command,
        nonce,
        data,
        code,
      });
      const next = await call<Session>("view");
      if (generation !== epoch.current) throw Error();
      const same =
        next.stage === "ready" && next.nonce === nonce && !!next.selected;
      update(next);
      if (!same) throw Error();
      return result;
    },
    [nonce, update],
  );
  const inside = operational && ready && choice && !codes;
  const Frame = inside ? "div" : "main";
  const account = (
    <Frame className={styles.main}>
      <header>
        <div>
          <small>QUICK PASS OS · ISOLATED</small>
          <h1>{choice?.business ?? "Account access"}</h1>
          {view && view.stage !== "login" && <p>{view.email}</p>}
        </div>
        {!inside && view && view.stage !== "login" && (
          <button disabled={busy} onClick={() => run("logout")}>
            Sign out
          </button>
        )}
      </header>
      <p role="status">{busy ? "Working…" : message}</p>
      <fieldset key={nonce ?? view?.stage} disabled={busy}>
        {!view && <p>Checking your session…</p>}
        {view?.stage === "login" && (
          <section>
            <h2>Sign in</h2>
            {onboarding && <Admission login={(data) => run("login", data)} />}
            <form onSubmit={submit("login")}>
              {email}
              {password}
              <button>Sign in</button>
            </form>
            <details>
              <summary>Forgot password?</summary>
              <form onSubmit={submit("resetStart")}>
                {email}
                <button>Send reset token</button>
              </form>
              <form onSubmit={submit("reset")}>
                {token}
                {proof}
                <label>
                  New password
                  <input
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    minLength={12}
                    required
                  />
                </label>
                <button>Reset and sign out all devices</button>
              </form>
            </details>
          </section>
        )}
        {view?.stage === "verify" && (
          <section>
            <h2>Verify email</h2>
            <p>
              Tokens sent to the private test inbox expire after 15 minutes.
            </p>
            <button onClick={() => run("verifyStart")}>
              Send verification token
            </button>
            <form onSubmit={submit("verifyEmail")}>
              {token}
              <button>Verify email</button>
            </form>
          </section>
        )}
        {view?.stage === "enroll" && (
          <section>
            <h2>Set up your authenticator</h2>
            <form onSubmit={submit("begin")}>
              {password}
              <button>Get setup key</button>
            </form>
            {secret && (
              <>
                <p>
                  Enter this time-based key in your authenticator within 10
                  minutes.
                </p>
                <code data-testid="setup">{secret}</code>
                <form onSubmit={submit("verify")}>
                  <label>
                    Six-digit code
                    <input
                      name="code"
                      autoComplete="one-time-code"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      required
                    />
                  </label>
                  <button>Confirm authenticator</button>
                </form>
              </>
            )}
          </section>
        )}
        {view?.stage === "challenge" && (
          <section>
            <h2>Verify sign-in</h2>
            <form onSubmit={submit("verify")}>
              {proof}
              <button>Continue</button>
            </form>
          </section>
        )}
        {codes && (
          <section>
            <h2>Save these recovery codes</h2>
            <p>
              Each works once. Store them privately before leaving this screen.
            </p>
            <pre>{codes.join("\n")}</pre>
            <button onClick={() => setCodes(undefined)}>
              I saved my codes
            </button>
          </section>
        )}
        {view?.stage === "platform" && (
          <section>
            <h2>Platform overview</h2>
            {onboarding && !codes && <ReviewDesk />}
            <p>
              {view.businesses} businesses · {view.sessions} active sessions
            </p>
          </section>
        )}
        {ready &&
          !codes &&
          ready.payers.length > 0 &&
          (accountPage || !inside) && (
            <a href="/settings/subscription">Subscription &amp; Billing</a>
          )}
        {onboarding && ready && !codes && (accountPage || !inside) && (
          <SetupHub key={ready.nonce} view={ready} />
        )}
        {ready && (accountPage || !inside) && (
          <section>
            <h2>Choose a workspace</h2>
            {!choice && (
              <p>
                Select an active business and station. If access expired or was
                removed, contact the owner for a new assignment.
              </p>
            )}
            <div className={styles.group}>
              {ready.choices.map((c) => (
                <button
                  key={c.stationId}
                  aria-pressed={choice?.stationId === c.stationId}
                  onClick={() =>
                    run("switch", {
                      memberId: c.memberId,
                      stationId: c.stationId,
                    })
                  }
                >
                  {c.business} / {c.station}
                </button>
              ))}
            </div>
            <details>
              <summary>Accept an invitation</summary>
              <form onSubmit={submit("accept")}>
                {token}
                {proof}
                <button>Join business</button>
              </form>
            </details>
          </section>
        )}
        {choice && ready && (
          <>
            {reportsPage && (
              <section>
                <small>{choice.role}</small>
                <h2>{choice.station}</h2>
                <div className={styles.group}>
                  {Object.entries(reports)
                    .filter(
                      ([, d]) =>
                        available(d, choice.managed, choice.features) &&
                        ((d === "private" && choice.role === "MANAGER") ||
                          d === "emissions" ||
                          (d === "certificates"
                            ? choice.certificate
                            : owner || choice.rights.includes(d))),
                    )
                    .map(([domain]) => (
                      <button
                        key={domain}
                        aria-pressed={report?.name === domain}
                        onClick={() => run("report", { domain })}
                      >
                        {domain === "visits" ? "Imported inspections" : domain}
                      </button>
                    ))}
                </div>
                {report && (
                  <>
                    <h3>
                      {report.name === "visits"
                        ? "Imported inspections"
                        : report.name}
                    </h3>
                    {report.name === "visits" && (
                      <p>
                        Accepted visits for this station through today. Held
                        rows remain in import review. Minutes are measured from
                        midnight, station time.
                      </p>
                    )}
                    {report.rows.length >= 100 && (
                      <p>Showing a preview of matching records.</p>
                    )}
                    {report.rows.length ? (
                      <div className={styles.scroll}>
                        <table>
                          <thead>
                            <tr>
                              {Object.keys(report.rows[0]).map((k) => (
                                <th key={k}>{k}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {report.rows.map((r, i) => (
                              <tr key={i}>
                                {Object.entries(r).map(([k, v]) => (
                                  <td key={k}>{String(v ?? "")}</td>
                                ))}
                                {report.name === "private" && (
                                  <td>
                                    <form
                                      onSubmit={submit("file", (f) => ({
                                        id: r.id,
                                        kind: r.kind,
                                        code: f.get("code"),
                                      }))}
                                    >
                                      {proof}
                                      <button>Download</button>
                                    </form>
                                  </td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p>No matching records.</p>
                    )}
                    {report.name !== "private" &&
                      (owner || choice.rights.includes("export")) && (
                        <form
                          onSubmit={submit("export", (f) => ({
                            code: f.get("code"),
                            domain: report.name,
                            ...(report.name === "visits" && {
                              range: {
                                start: f.get("from"),
                                end: f.get("through"),
                              },
                            }),
                          }))}
                        >
                          {report.name === "visits" && (
                            <fieldset>
                              <legend>
                                Export up to 10,000 visits per file. Split
                                larger histories into shorter periods.
                              </legend>
                              <label>
                                From{" "}
                                <input
                                  required
                                  name="from"
                                  type="date"
                                  min="2000-01-01"
                                />
                              </label>
                              <label>
                                Through{" "}
                                <input
                                  required
                                  name="through"
                                  type="date"
                                  min="2000-01-01"
                                />
                              </label>
                            </fieldset>
                          )}
                          {proof}
                          <button>Export report</button>
                        </form>
                      )}
                  </>
                )}
              </section>
            )}
            {owner && accountPage && (
              <section>
                <h2>Business access</h2>
                <button onClick={() => run("roster")}>Members</button>
                {members?.map((m) => (
                  <details key={m.id}>
                    <summary>
                      {m.name} · {m.role} · {m.state}
                    </summary>
                    {m.state !== "REMOVED" && (
                      <>
                        <form
                          onSubmit={submit("change", (f) => ({
                            ...Object.fromEntries(f),
                            memberId: m.id,
                            revision: m.revision,
                          }))}
                        >
                          <label>
                            Access
                            <select name="operation">
                              {m.state === "ACTIVE" ? (
                                <option value="SUSPEND">Suspend</option>
                              ) : (
                                <option value="RESTORE">Restore</option>
                              )}
                              <option value="REMOVE">
                                Permanently remove membership
                              </option>
                            </select>
                          </label>
                          {proof}
                          <button>Update access</button>
                        </form>
                        {m.state === "ACTIVE" && (
                          <form
                            onSubmit={submit("change", (f) => ({
                              operation: "ASSIGN",
                              role: f.get("role"),
                              memberId: m.id,
                              revision: m.revision,
                              code: f.get("code"),
                              rights:
                                f.get("role") === "MANAGER"
                                  ? f.getAll("rights")
                                  : [],
                              ...(operational
                                ? {
                                    actions:
                                      f.get("role") === "MANAGER"
                                        ? f.getAll("actions")
                                        : [],
                                    expiresAt:
                                      f.get("role") !== "OWNER" &&
                                      f.get("expiresAt")
                                        ? new Date(
                                            String(f.get("expiresAt")) + "Z",
                                          ).toISOString()
                                        : null,
                                  }
                                : {}),
                              stations:
                                f.get("role") === "STATION"
                                  ? f.getAll("stations")
                                  : [],
                            }))}
                          >
                            <label>
                              New role
                              <select name="role" defaultValue={m.role}>
                                {roles}
                              </select>
                            </label>
                            <div>
                              Business manager permissions
                              {permissions.map((p) => (
                                <label key={p}>
                                  <input
                                    type="checkbox"
                                    name="rights"
                                    value={p}
                                    defaultChecked={m.rights.includes(p)}
                                  />
                                  {p}
                                </label>
                              ))}
                            </div>
                            {operational && (
                              <div>
                                <p>
                                  Grant the matching business permission before
                                  enabling writes or approvals.
                                </p>
                                {capabilities.map((a) => (
                                  <label key={a}>
                                    <input
                                      type="checkbox"
                                      name="actions"
                                      value={a}
                                      defaultChecked={m.actions.includes(a)}
                                    />
                                    {a.replace(".", " · ")}
                                  </label>
                                ))}
                                <label>
                                  Manager access ends (UTC, optional)
                                  <input
                                    type="datetime-local"
                                    name="expiresAt"
                                    defaultValue={m.expiresAt?.slice(0, 16)}
                                  />
                                </label>
                              </div>
                            )}
                            <div>
                              Station manager assignments
                              {ready.choices
                                .filter((c) => c.memberId === choice.memberId)
                                .map((c) => (
                                  <label key={c.stationId}>
                                    <input
                                      type="checkbox"
                                      name="stations"
                                      value={c.stationId}
                                      defaultChecked={m.stations.includes(
                                        c.stationId,
                                      )}
                                    />
                                    {c.station}
                                  </label>
                                ))}
                            </div>
                            {proof}
                            <button>Replace grants</button>
                          </form>
                        )}
                      </>
                    )}
                  </details>
                ))}
                <details>
                  <summary>Invite a verified manager or owner</summary>
                  <p>
                    Station managers receive only {choice.station}. Invitations
                    expire after 24 hours.
                  </p>
                  <form onSubmit={submit("invite")}>
                    {email}
                    <label>
                      Role<select name="role">{roles}</select>
                    </label>
                    {proof}
                    <button>Send invitation</button>
                  </form>
                </details>
              </section>
            )}
            {providerPage && owner && !choice.managed && (
              <section>
                <h2>GCAF · synthetic provider</h2>
                <div className={styles.group}>
                  <button
                    onClick={() =>
                      run("provider", { operation: "connections" })
                    }
                  >
                    Connections
                  </button>
                  <button
                    onClick={() => run("provider", { operation: "activity" })}
                  >
                    Schedules and activity
                  </button>
                </div>
                {providers?.length === 0 && <p>No authorized connection.</p>}
                {providers?.map((p) => (
                  <form
                    key={p.id}
                    onSubmit={submit("provider", (f) => ({
                      operation: "manage",
                      code: f.get("code"),
                      data: {
                        action: f.get("operation"),
                        permitId: p.id,
                        generation: p.generation,
                        ...(f.get("operation") === "connect"
                          ? { stations: f.getAll("stations") }
                          : {}),
                      },
                    }))}
                  >
                    <label>
                      {p.status}
                      <select name="operation">
                        {(p.connected
                          ? ["check", "rotate", "disconnect", "revoke"]
                          : ["connect"]
                        ).map((a) => (
                          <option key={a}>{a}</option>
                        ))}
                      </select>
                    </label>
                    <div>
                      {p.stations.map((s) => (
                        <label key={s.id}>
                          <input
                            name="stations"
                            type="checkbox"
                            value={s.id}
                            disabled={p.connected || !s.eligible}
                            defaultChecked={s.assigned}
                          />
                          {s.name}
                        </label>
                      ))}
                    </div>
                    {proof}
                    <button>Apply</button>
                  </form>
                ))}
                {activity && (
                  <>
                    <h3>Automated schedules</h3>
                    {operational && owner && (
                      <a href="/settings#digest">
                        Daily digest settings and run history
                      </a>
                    )}
                    {[
                      "PERFORMANCE",
                      ...(activity.designated ? ["CERTIFICATES"] : []),
                    ].map((kind) => {
                      const s = activity.schedules.find((s) => s.kind === kind);
                      return (
                        <form
                          key={kind}
                          onSubmit={submit("provider", (f) => ({
                            operation: "schedule",
                            code: f.get("code"),
                            data: { kind, enabled: !s?.enabled },
                          }))}
                        >
                          <strong>
                            {kind} · {s?.status ?? "Off"}{" "}
                            {s?.stale ? "(stale)" : ""}
                          </strong>
                          {proof}
                          <button>
                            {s?.enabled ? "Disable" : "Enable"} daily
                          </button>
                        </form>
                      );
                    })}
                    {operational && activity.performance && (
                      <p>
                        {activity.performance.total} imported inspections ·{" "}
                        {activity.performance.passes} passed ·{" "}
                        {activity.performance.fails} failed
                      </p>
                    )}
                    <h3>Automation activity</h3>
                    {activity.jobs.map((j) => (
                      <details key={j.id}>
                        <summary>
                          {j.kind} · {j.state} {j.cursor}/{j.steps} ·{" "}
                          {j.reason ?? j.updated}
                        </summary>
                        <p>
                          {j.start} to {j.end} · {j.accepted} accepted ·{" "}
                          {j.duplicates} duplicates · {j.held} held
                        </p>
                        {j.preview && (
                          <p>
                            {j.preview.parsed} rows parsed ·{" "}
                            {j.preview.summary.candidates} candidates ·{" "}
                            {j.preview.summary.duplicates} duplicates
                          </p>
                        )}
                        {j.sources.map((s) => (
                          <div key={s.page}>
                            {s.issues.map((i) => (
                              <p key={i.row}>
                                Row {i.row} · {i.date} · {i.reason}
                              </p>
                            ))}
                            <form
                              onSubmit={submit("provider", (f) => ({
                                operation: "source",
                                code: f.get("code"),
                                data: { jobId: j.id, page: s.page },
                              }))}
                            >
                              {proof}
                              <button>Download source {s.page}</button>
                            </form>
                          </div>
                        ))}
                        {j.mine && ["PREVIEW", "REVIEW"].includes(j.state) && (
                          <form
                            onSubmit={submit("provider", (f) => ({
                              operation: "decide",
                              code: f.get("code"),
                              data: { jobId: j.id, action: f.get("decision") },
                            }))}
                          >
                            <label>
                              Decision
                              <select name="decision">
                                {j.state === "REVIEW" ? (
                                  <option>RETRY</option>
                                ) : (
                                  <>
                                    <option>DECLINE</option>
                                    <option>APPROVE</option>
                                  </>
                                )}
                              </select>
                            </label>
                            {proof}
                            <button>Submit decision</button>
                          </form>
                        )}
                      </details>
                    ))}
                    {activity.manualAccess && (
                      <details>
                        <summary>Review a manual report</summary>
                        <form
                          onSubmit={submit("provider", (f) => ({
                            operation: "preview",
                            data: {
                              ...Object.fromEntries(f),
                              total: f.get("total")
                                ? Number(f.get("total"))
                                : null,
                            },
                          }))}
                        >
                          <label>
                            Start
                            <input name="start" type="date" required />
                          </label>
                          <label>
                            End
                            <input name="end" type="date" required />
                          </label>
                          <label>
                            Source total
                            <input
                              name="total"
                              type="number"
                              min="0"
                              max="500"
                            />
                          </label>
                          <label>
                            Test CSV
                            <textarea name="body" maxLength={500000} required />
                          </label>
                          <button>Preview</button>
                        </form>
                      </details>
                    )}
                    <form
                      onSubmit={submit("provider", (f) => ({
                        operation: "queue",
                        data: Object.fromEntries(f),
                      }))}
                    >
                      <label>
                        Import
                        <select name="kind">
                          <option>PERFORMANCE</option>
                          <option>HISTORY</option>
                          {activity.designated && <option>CERTIFICATES</option>}
                        </select>
                      </label>
                      <label>
                        Start
                        <input
                          type="date"
                          name="start"
                          defaultValue={activity.today}
                          required
                        />
                      </label>
                      <label>
                        End
                        <input
                          type="date"
                          name="end"
                          defaultValue={activity.today}
                          required
                        />
                      </label>
                      <button>Queue retrieval</button>
                    </form>
                  </>
                )}
              </section>
            )}
          </>
        )}
        {(accountPage || !inside) && view && "devices" in view && (
          <section>
            <h2>Account security</h2>
            <p>
              Use a fresh authenticator code for each action. Codes change every
              30 seconds.
            </p>
            {view.devices.map((d) => (
              <div key={d.id}>
                <p>
                  {d.current ? "This session" : "Other session"} ·{" "}
                  {new Date(d.createdAt).toLocaleString()}
                </p>
                {!d.current && (
                  <form
                    onSubmit={submit("devices", (f) => ({
                      device: d.id,
                      code: f.get("code"),
                    }))}
                  >
                    {proof}
                    <button>Revoke session</button>
                  </form>
                )}
              </div>
            ))}
            <details>
              <summary>Replace all recovery codes</summary>
              <form onSubmit={submit("devices")}>
                {proof}
                <button>Generate new codes</button>
              </form>
            </details>
          </section>
        )}
      </fieldset>
    </Frame>
  );
  const refreshSession = () => {
    channel.current?.postMessage("refresh");
    window.dispatchEvent(new Event("focus"));
  };
  if (path === "/settings/subscription" && ready && !codes && !inside)
    return <Subscription view={ready} refreshSession={refreshSession} />;
  if (!inside || !choice || !ready) return account;
  const theme = choice.theme ? BRAND_THEMES[choice.theme] : null;
  const links = screens.filter((s) => visible(choice, s));
  const screen = links.find((s) => s.path === path);
  const switcher = (
    <select
      className={styles.selection}
      disabled={busy}
      aria-label="Business and station"
      value={choice.stationId}
      onChange={(e) => {
        const c = ready.choices.find((s) => s.stationId === e.target.value);
        if (c)
          void run("switch", { memberId: c.memberId, stationId: c.stationId });
      }}
    >
      {ready.choices.map((c) => (
        <option key={c.stationId} value={c.stationId}>
          {c.business} / {c.station}
        </option>
      ))}
    </select>
  );
  return (
    <>
      {theme && (
        <style>{`:root{--brand:${theme.navBg};--nav-bg:${theme.navBg};--nav-active:${theme.navActive};--action:${theme.action};--action-hover:${theme.actionHover};--link:${theme.actionHover};--focus:${theme.action};--primary:${theme.actionHover}}.dark{--nav-bg:${theme.darkNavBg};--nav-active:${theme.darkNavActive};--link:${theme.accentText}}`}</style>
      )}
      <Shell
        role={owner ? "OWNER" : "ADMIN"}
        brand={{
          name: choice.business,
          wordmark: !choice.managed,
          logo: ready.logo,
        }}
        workspace={{
          businessName: choice.business,
          activeStationId: choice.stationId,
          stations: [],
        }}
        operational={{
          switcher,
          logout: () => run("logout"),
          sections: [
            {
              id: "workspace",
              label: "Workspace",
              items: links.map((s) => ({
                label: s.label,
                href: s.path,
                icon: s.icon,
                roles: ALL,
              })),
            },
          ],
        }}
      >
        {busy ? (
          <p role="status">Checking access…</p>
        ) : path === "/settings/subscription" && ready.payers.length ? (
          <Subscription
            key={ready.nonce}
            view={ready}
            refreshSession={refreshSession}
          />
        ) : screen?.read === "settings" ? (
          <BusinessSettings key={ready.nonce} choice={choice} send={send} />
        ) : screen?.read ? (
          <Operations
            key={ready.nonce + path}
            screen={screen}
            choice={choice}
            send={send}
          />
        ) : accountPage || screen ? (
          account
        ) : (
          <div className={styles.main}>
            <h1>Access unavailable</h1>
            <p>
              This feature is disabled or outside your current assignment.
              Choose another workspace or ask your business owner.
            </p>
          </div>
        )}
      </Shell>
    </>
  );
}
