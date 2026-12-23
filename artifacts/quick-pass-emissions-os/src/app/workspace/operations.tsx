"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  stepUp,
  operations,
  type Command,
} from "@/modules/operations/permissions";
import { canUse, type Choice, type Screen } from "@/modules/operations/screens";
import styles from "./workspace.module.css";

type Form = [string, string, Record<string, string[]>?];
// Fields are presentation metadata. Server services validate the submitted data.
const forms: Partial<Record<Command, Form>> = {
  reviewInspection: [
    "Review classification",
    "recordId version disposition reason",
    { disposition: ["RETAIL", "UNRESOLVED", "EXCLUDED"] },
  ],
  useCertificates: ["Record usage", "quantity date reference reason"],
  reconcile: [
    "Reconcile physical count",
    "observed version date reference reason",
  ],
  requestPurchase: ["Request purchase", "quantity reason"],
  order: ["Record external order", "id confirmation paymentReference reason"],
  receive: ["Receive certificates", "id quantity date reference reason"],
  reviewPurchase: [
    "Review purchase",
    "id decision reason",
    { decision: ["APPROVED", "CANCELLED"] },
  ],
  orderSettings: [
    "Ordering settings",
    "minimumOrder reorderPoint leadDays windowDays reason",
  ],
  staffPhone: ["Change staff phone", "id previous phone"],
  period: ["Open payroll period", "startDate endDate label"],
  time: [
    "Confirm test activity",
    "periodId employeeId version reason emissionsComplete",
  ],
  approveTime: ["Approve payroll input", "id version"],
  draft: ["Prepare payroll draft", "periodId"],
  reviewDraft: [
    "Review payroll draft",
    "id decision reason",
    { decision: ["APPROVED", "RETURNED"] },
  ],
  dealer: ["Add dealership", "name code billingAddress phone email notes"],
  terms: [
    "Authorize dealer terms",
    "id version termsDays defaultRateCents taxBps termsReference",
  ],
  service: [
    "Record service",
    "dealershipId date description quantity unitCents reference evidence",
  ],
  invoice: ["Create draft invoice", "dealershipId issueDate serviceIds notes"],
  reviewInvoice: [
    "Review invoice",
    "id version decision date reference reason",
    { decision: ["APPROVE", "SENT", "VOID"] },
  ],
  collection: ["Add collection note", "dealershipId detail"],
  payment: [
    "Record manual payment",
    "invoiceId amount date method payerReference note",
    { method: ["CHECK", "CASH"] },
  ],
  receipt: ["View payment receipt", "id"],
  entry: [
    "Record financial entry",
    "direction basis category amountCents date reference description evidence separateRecord",
    {
      direction: ["REVENUE", "EXPENSE"],
      basis: ["MANUAL", "ESTIMATE"],
      category: [
        "EMISSIONS",
        "TAG_KIOSK",
        "INVENTORY",
        "PAYROLL",
        "COMMISSIONS",
        "REPAIRS",
        "UTILITIES",
        "VENDOR",
        "OTHER",
      ],
    },
  ],
  reviewEntry: [
    "Review financial entry",
    "id version decision reason",
    { decision: ["VERIFY", "VOID"] },
  ],
  note: ["New note", "title"],
  saveNote: ["Edit note", "id version title body"],
  task: ["New task", "title dueDate"],
  complete: ["Complete task", "id version completionNote"],
  expense: ["Add personal expense", "title amountCents date"],
  attach: ["Attach evidence", "expenseId file"],
  campaign: [
    "Create campaign draft",
    "name channel startDate endDate offer budgetCents",
    {
      channel: [
        "GOOGLE",
        "SOCIAL",
        "FLYERS",
        "REFERRALS",
        "DEALERSHIPS",
        "OTHER",
      ],
    },
  ],
  archive: ["Archive campaign", "id version"],
  features: [
    "Change feature access",
    "revision feature enabled",
    {
      feature: ["employeeManagement", "payrollTracking", "marketing"],
      enabled: ["Enable", "Disable"],
    },
  ],
  businessName: [
    "Business and new dealer defaults",
    "name updatedAt dealerRateCents dealerTermsDays dealerTaxBps",
  ],
};
const labels: Record<string, string> = {
  version: "Record version (0 for new records)",
  id: "Record ID",
  serviceIds: "Service IDs, comma separated",
  amount: "Amount in dollars",
  emissionsComplete: "I confirmed all test counts",
  separateRecord: "This is a separate financial entry",
  previous: "Current phone (blank if unset)",
  updatedAt: "Current update timestamp",
  file: "Private PDF, PNG, JPEG or text (400 KB max)",
  taxBps: "Tax in basis points",
  dealerTaxBps: "Dealer tax in basis points",
  _count: "Revisions",
};
const label = (key: string) =>
  labels[key] ??
  key.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase());
const numeric = (k: string) =>
  /Cents$|Days$|Bps$|^(revision|quantity|observed|minimumOrder|reorderPoint|minutes|version)$/.test(
    k,
  );
const optional = [
  "notes",
  "offer",
  "previous",
  "dueDate",
  "payerReference",
  "note",
  "completionNote",
  "body",
];
type Results = Record<string, Record<string, unknown>[]>;
// Pick records from the authorized response. IDs from another screen are
// still rechecked by the server under the current transaction permit.
const sources: Partial<Record<Command, string>> = {
  reviewInspection: "records",
  reviewPurchase: "purchases",
  order: "purchases",
  receive: "purchases",
  time: "periods",
  draft: "periods",
  approveTime: "inputs",
  reviewDraft: "drafts",
  service: "dealers",
  terms: "dealers",
  reviewInvoice: "invoices",
  receipt: "payments",
  reviewEntry: "entries",
  saveNote: "notes",
  complete: "tasks",
  attach: "expenses",
  archive: "campaigns",
};
function targets(cmd: Command, field: string, rows: Results) {
  const group = sources[cmd];
  if (
    !group ||
    !["id", "periodId", "expenseId", "recordId", "dealershipId"].includes(field)
  )
    return;
  return rows[group];
}
function Table({ data }: { data: Results }) {
  return Object.entries(data).map(([key, rows]) => (
    <section key={key}>
      <h2>{label(key)}</h2>
      {!rows.length ? (
        <p>No records in this workspace.</p>
      ) : (
        <div className={styles.scroll}>
          <table>
            <thead>
              <tr>
                {Object.keys(rows[0]).map((k) => (
                  <th key={k}>
                    {k === "id" ? "ID" : k === "version" ? "Version" : label(k)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  {Object.entries(row).map(([name, value]) => (
                    <td key={name}>
                      {value == null
                        ? "—"
                        : typeof value === "object"
                          ? JSON.stringify(value)
                          : String(value)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length === 100 && (
        <p>
          Showing the first 100 results. Use Reports for authorized exports.
        </p>
      )}
    </section>
  ));
}
type Props = {
  choice: Choice;
  screen: Screen;
  send: (
    cmd: Command,
    data?: Record<string, unknown>,
    proof?: string,
  ) => Promise<unknown>;
};
export function Operations({ choice, screen, send }: Props) {
  const [rows, setRows] = useState<Results>(),
    [receipt, setReceipt] = useState<Results>();
  const [message, setMessage] = useState("Loading records…"),
    [busy, setBusy] = useState(false);
  const request = useRef(0),
    paymentId = useRef("");
  const [range, setRange] = useState<{ start: string; end: string }>();
  const inspect =
    screen.read === "performance" || screen.read === "inspections";
  const read = screen.read!;
  useEffect(() => {
    const version = ++request.current;
    void send(read, range)
      .then((result) => {
        if (version === request.current) {
          setRows(result as Results);
          setMessage("");
        }
      })
      .catch(() => {
        if (version === request.current)
          setMessage(
            "This feature is unavailable. Check your access or select another workspace.",
          );
      });
    return () => {
      request.current = version + 1;
    };
  }, [send, read, range]);
  async function submit(e: FormEvent<HTMLFormElement>, cmd: Command) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget,
      fields = new FormData(form),
      data: Record<string, unknown> = {};
    const version = ++request.current;
    setBusy(true);
    setReceipt(undefined);
    setMessage("Checking access…");
    let saved = false;
    try {
      for (const [k, v] of fields) {
        if (k === "proof" || (k === "dueDate" && !v)) continue;
        if (k === "file" && v instanceof File) {
          if (!v.size || v.size > 400000) throw Error();
          data.filename = v.name;
          const bytes = new Uint8Array(await v.arrayBuffer());
          let binary = "";
          for (let i = 0; i < bytes.length; i += 8192)
            binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
          data.content = btoa(binary);
          continue;
        }
        data[k] = numeric(k)
          ? Number(v)
          : k === "serviceIds"
            ? String(v)
                .split(",")
                .map((s) => s.trim())
            : k === "enabled"
              ? v === "Enable"
              : ["emissionsComplete", "separateRecord"].includes(k)
                ? true
                : v;
      }
      if (cmd === "payment")
        data.requestId = paymentId.current ||= crypto.randomUUID();
      const value = await send(
        cmd,
        data,
        String(fields.get("proof") ?? "") || undefined,
      );
      if (version !== request.current) return;
      form.reset();
      paymentId.current = "";
      if (cmd === "receipt") {
        setReceipt(value as Results);
        setMessage("Payment receipt");
        return;
      }
      saved = true;
      const next = await send(read, range);
      if (version !== request.current) return;
      setRows(next as Results);
      setMessage("Saved in this workspace.");
    } catch {
      if (version === request.current)
        setMessage(
          saved
            ? "Saved. Reload to refresh records."
            : "Unable to confirm the action. Check your records, access, version and verification code before retrying.",
        );
    } finally {
      if (version === request.current) setBusy(false);
    }
  }
  const actions = (screen.actions ?? []).filter((cmd) => canUse(choice, cmd));
  const station = ["emissions", "marketing", "certificates"].includes(
    operations[read][0],
  );
  return (
    <div className={styles.main}>
      <small>
        {station
          ? "SELECTED STATION"
          : read === "personal"
            ? "PRIVATE TO YOU"
            : "BUSINESS WIDE"}
      </small>
      <h1>{screen.label}</h1>
      {inspect && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            setMessage("Refreshing imported visits…");
            setRows(undefined);
            setRange({
              start: String(f.get("start")),
              end: String(f.get("end")),
            });
          }}
        >
          <label>
            Start
            <input type="date" name="start" required />
          </label>
          <label>
            End
            <input type="date" name="end" required />
          </label>
          <button disabled={busy}>Filter imported visits</button>
        </form>
      )}
      {read === "employees" && (
        <p>
          Use an existing employee ID and confirm the current phone before
          changing it. This view shows the staff count only.
        </p>
      )}
      {read === "payroll" && (
        <p>
          Open a completed period and confirm the source counts. Approved test
          activity determines paid days. A different reviewer must approve.
        </p>
      )}
      {read === "performance" && (
        <p>
          Source revisions by outcome include corrections. Use the inspection
          report for individual records.
        </p>
      )}
      {read === "dealerships" && !choice.managed && (
        <p>
          Set dealer defaults in Business settings before adding a dealership.
        </p>
      )}
      {read === "inspections" && (
        <p>
          Open <a href="/reports">Reports &amp; files</a> for source history,
          import windows and exports.
        </p>
      )}
      <p role="status">{message}</p>
      {rows && actions.length > 0 && (
        <section>
          <h2>Actions</h2>
          <fieldset disabled={busy}>
            {actions.map((cmd) => {
              const [title, fields, options] = forms[cmd]!;
              return (
                <details key={cmd}>
                  <summary>{title}</summary>
                  <form onSubmit={(e) => void submit(e, cmd)}>
                    {fields.split(" ").map((k) => (
                      <label key={k}>
                        {label(k)}
                        {targets(cmd, k, rows) ? (
                          <select
                            name={k}
                            required
                            defaultValue=""
                            onChange={(e) => {
                              const row = targets(cmd, k, rows)?.find(
                                (r) => r.id === e.target.value,
                              );
                              const form = e.currentTarget.form;
                              if (!form || !row) return;
                              for (const key of cmd === "saveNote"
                                ? ["version", "title", "body"]
                                : ["version"]) {
                                const el = form.elements.namedItem(key);
                                if (
                                  el instanceof HTMLInputElement ||
                                  el instanceof HTMLTextAreaElement
                                )
                                  el.value = String(
                                    row[key] ?? (cmd === "time" ? "0" : ""),
                                  );
                              }
                            }}
                          >
                            <option value="" disabled>
                              Select a record
                            </option>
                            {targets(cmd, k, rows)?.map((r) => (
                              <option value={String(r.id)} key={String(r.id)}>
                                {String(
                                  r.name ??
                                    r.title ??
                                    r.label ??
                                    r.number ??
                                    r.reference ??
                                    r.status ??
                                    r.state ??
                                    r.employeeId ??
                                    "Record",
                                )}{" "}
                                · {String(r.id)}
                              </option>
                            ))}
                          </select>
                        ) : options?.[k] ? (
                          <select name={k} required defaultValue="">
                            <option disabled value="">
                              Select
                            </option>
                            {options[k].map((v) => (
                              <option key={v}>{v}</option>
                            ))}
                          </select>
                        ) : k === "body" ? (
                          <textarea name={k} rows={4} />
                        ) : (
                          <input
                            name={k}
                            type={
                              numeric(k)
                                ? "number"
                                : /date$/i.test(k)
                                  ? "date"
                                  : k === "file"
                                    ? "file"
                                    : k === "email"
                                      ? "email"
                                      : [
                                            "emissionsComplete",
                                            "separateRecord",
                                          ].includes(k)
                                        ? "checkbox"
                                        : "text"
                            }
                            accept={
                              k === "file"
                                ? ".txt,.png,.jpg,.jpeg,.pdf"
                                : undefined
                            }
                            required={!optional.includes(k)}
                          />
                        )}
                      </label>
                    ))}
                    {stepUp(cmd) && (
                      <label>
                        Authenticator or recovery code
                        <input
                          name="proof"
                          required
                          type="password"
                          autoComplete="one-time-code"
                        />
                      </label>
                    )}
                    <button>{title}</button>
                  </form>
                </details>
              );
            })}
          </fieldset>
        </section>
      )}
      {receipt && <Table data={receipt} />}
      {rows && <Table data={rows} />}
    </div>
  );
}
