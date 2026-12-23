"use client";
import { useState } from "react";
import { BUSINESS_FEATURE_KEYS } from "@/modules/configuration/features";
import { type Section, sections } from "@/modules/configuration/contract";
import type { SettingsView } from "@/modules/configuration/service";
import { BRAND_THEMES } from "@/modules/setup/catalog";
import { WorkspaceLogo, logoPixels } from "@/components/workspace-logo";
import ui from "./business-settings.module.css";

const week = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
export const names = {
  profile: "Business profile",
  pricing: "Inspection pricing",
  hours: "Hours & holidays",
  billing: "Invoice defaults",
  dealer: "Dealership terms",
  pay: "Pay & commissions",
  assignment: "Station staffing",
  stock: "Certificate ordering",
  digest: "Scheduled digest",
  features: "Business Features",
} satisfies Record<Section, string>;
export function label(key: string) {
  const name = key.replace(/([A-Z])/g, " $1").toLowerCase();
  return name[0].toUpperCase() + name.slice(1);
}
export function fromForm(section: Section, f: FormData) {
  const str = (k: string) => String(f.get(k) ?? "").trim();
  const number = (k: string) => (str(k) ? Number(str(k)) : null);
  const on = (k: string) => f.has(k);
  if (on("inherit")) return { inherit: true };
  const terms = {
    unitCents: number("unitCents"),
    taxBps: number("taxBps"),
    termsDays: number("termsDays"),
  };
  const values = {
    profile: {
      name: str("name"),
      theme: str("theme"),
      email: str("email"),
      phone: str("phone"),
      address: str("address"),
      logo: str("logo") || null,
    },
    pricing: { priceCents: number("priceCents") },
    billing: { ...terms, prefix: str("prefix") },
    dealer: terms,
    hours: {
      week: week.map((d) =>
        str(d + "Open") || str(d + "Close")
          ? [str(d + "Open"), str(d + "Close")]
          : null,
      ),
      holidays: str("holidays")
        .split(/[,\s]+/)
        .filter(Boolean),
    },
    features: Object.fromEntries(BUSINESS_FEATURE_KEYS.map((k) => [k, on(k)])),
    assignment: { assigned: on("assigned") },
    stock: {
      minimumOrder: number("minimumOrder"),
      reorderPoint: number("reorderPoint"),
      leadDays: number("leadDays"),
      windowDays: number("windowDays"),
    },
    pay: {
      kind: str("kind"),
      amountCents: number("amountCents"),
      scheduledDaysPerWeek: number("scheduledDaysPerWeek"),
      scheduledMinutesPerDay: number("scheduledMinutesPerDay"),
      eligible: on("eligible"),
      threshold: number("threshold"),
      rateCents: number("rateCents"),
      volumeThreshold: number("volumeThreshold"),
      volumeIncreaseCents: number("volumeIncreaseCents"),
    },
    digest: on("enabled")
      ? {
          enabled: true,
          at: str("at"),
          sender: str("sender"),
          recipient: str("recipient"),
          days: week.flatMap((d, i) => (on(d) ? [i + 1] : [])),
        }
      : { enabled: false },
  };
  return sections[section].parse(values[section]);
}
function Logo({ existing }: { existing: unknown }) {
  const [logo, setLogo] = useState(
    typeof existing === "string" ? existing : "",
  );
  const [message, setMessage] = useState("");
  return (
    <div className={ui.full}>
      {logo && <WorkspaceLogo value={logo} className={ui.logo} />}
      <input type="hidden" name="logo" value={logo} />
      <label>
        Logo · PNG, JPEG or WebP up to 2 MB
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0];
            if (!file) return;
            setMessage("Preparing logo…");
            try {
              setLogo(await logoPixels(file));
              setMessage("");
            } catch {
              setMessage("Choose a smaller PNG, JPEG or WebP file.");
            }
          }}
        />
      </label>
      {message && <p role="status">{message}</p>}
      {logo && (
        <button
          type="button"
          className={ui.secondary}
          onClick={() => setLogo("")}
        >
          Remove logo
        </button>
      )}
    </div>
  );
}
export function Fields({
  section: k,
  initial: v,
  model,
  target,
}: {
  section: Section;
  initial: Record<string, unknown>;
  model: SettingsView;
  target: string;
}) {
  const [enabled, setEnabled] = useState(v.enabled === true);
  const [kind, setKind] = useState(String(v.kind ?? "DAILY"));
  const val = (key: string) => String(v[key] ?? "");
  const input = (
    key: string,
    title: string,
    type = "number",
    min = 0,
    max = 1000000,
    required = true,
  ) => (
    <label>
      {title}
      <input
        name={key}
        type={type}
        required={required}
        min={min}
        max={max}
        defaultValue={val(key)}
      />
    </label>
  );
  const toggle = (key: string, title: string) => (
    <label className={ui.check}>
      <input type="checkbox" name={key} defaultChecked={v[key] === true} />
      {title}
    </label>
  );
  switch (k) {
    case "profile":
      return (
        <>
          {input("name", "Business name", "text")}
          {input("email", "Contact email", "email")}
          {input("phone", "Phone", "tel")}
          {input("address", "Business address", "text")}
          <label>
            Brand colors
            <select name="theme" defaultValue={val("theme")} required>
              <option value="">Choose a palette</option>
              {Object.entries(BRAND_THEMES).map(([key, t]) => (
                <option key={key} value={key}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <Logo existing={v.logo} />
        </>
      );
    case "pricing":
      return (
        <>
          {input("priceCents", "Price per paid test (cents)", "number", 1)}
          <p>
            Applies to paid, completed Pass and Fail inspections. Estimates stay
            separate from payments.
          </p>
        </>
      );
    case "hours": {
      const calendar = v.week as (string[] | null)[] | undefined;
      return (
        <>
          <p className={ui.full}>
            Eastern time. Leave both times empty for closed days. A location
            replaces the full weekly calendar and holiday list.
          </p>
          {week.map((d, i) => (
            <div className={ui.day} key={d}>
              <strong>{d}</strong>
              <input
                aria-label={d + " opening time"}
                name={d + "Open"}
                type="time"
                defaultValue={calendar?.[i]?.[0] ?? ""}
              />
              <input
                aria-label={d + " closing time"}
                name={d + "Close"}
                type="time"
                defaultValue={calendar?.[i]?.[1] ?? ""}
              />
            </div>
          ))}
          <label className={ui.full}>
            Holiday closures · one date per line
            <textarea
              name="holidays"
              placeholder="YYYY-MM-DD"
              defaultValue={
                Array.isArray(v.holidays) ? v.holidays.join("\n") : ""
              }
            />
          </label>
        </>
      );
    }
    case "billing":
    case "dealer":
      return (
        <>
          {k === "billing" && (
            <label>
              Invoice prefix
              <input
                required
                pattern="[A-Za-z0-9]{1,8}"
                name="prefix"
                defaultValue={val("prefix")}
              />
            </label>
          )}
          {input("unitCents", "Rate per service (cents)", "number", 1)}
          {input("termsDays", "Days after issue", "number", 0, 365)}
          {input(
            "taxBps",
            "Tax in basis points (100 = 1%)",
            "number",
            0,
            10000,
          )}
          <p className={ui.full}>
            Explicit dealership agreements take priority. Existing invoice
            numbers, due dates and billed amounts stay fixed.
          </p>
        </>
      );
    case "assignment":
      return (
        <>
          {toggle("assigned", "Assigned to this station")}
          <p>Staffing does not grant login access or allocate past wages.</p>
        </>
      );
    case "pay":
      return (
        <>
          <p className={ui.full}>
            {target
              ? "Approving creates dated pay and personal commission records."
              : "Save a template first or choose a specific employee. A template alone never sets anyone’s wages."}
          </p>
          <label>
            Pay basis
            <select
              name="kind"
              required
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              <option disabled value="">
                Choose pay basis
              </option>
              <option value="DAILY">Daily</option>
              <option value="HOURLY">Hourly</option>
              <option value="WEEKLY">Weekly</option>
            </select>
          </label>
          {input("amountCents", "Base amount (cents)", "number", 1)}
          {kind !== "DAILY" &&
            input(
              "scheduledDaysPerWeek",
              "Days per week",
              "number",
              1,
              7,
              kind === "WEEKLY",
            )}
          {kind === "HOURLY" &&
            input(
              "scheduledMinutesPerDay",
              "Minutes per day",
              "number",
              1,
              1440,
            )}
          {toggle("eligible", "Eligible for personal commission")}
          {input("threshold", "Daily test threshold")}
          {input("rateCents", "Cents per additional test")}
          {input(
            "volumeThreshold",
            "Optional higher threshold",
            "number",
            0,
            100000,
            false,
          )}
          {input(
            "volumeIncreaseCents",
            "Optional extra cents per test",
            "number",
            0,
            100000,
            false,
          )}
        </>
      );
    case "stock":
      return (
        <>
          {input("minimumOrder", "Minimum order", "number", 300)}
          {input("reorderPoint", "Reorder at")}
          {input("leadDays", "Lead days", "number", 0, 365)}
          {input("windowDays", "Usage window (days)", "number", 7, 90)}
          <p className={ui.full}>
            Only the designated station can use the existing stock ledger.
            Settings never assign an opening balance or move inventory.
          </p>
        </>
      );
    case "features":
      return (
        <>
          {BUSINESS_FEATURE_KEYS.map((key) => {
            const eligible = model.access.eligible.includes(key);
            return (
              <label className={ui.check} key={key}>
                <input
                  type="checkbox"
                  name={key}
                  disabled={!eligible}
                  defaultChecked={eligible && v[key] === true}
                />
                {label(key)}
                {!eligible && " · Not granted"}
              </label>
            );
          })}
          <p className={ui.full}>
            Features also require the correct role and setup. Provider access
            requires a separate verified connection.
          </p>
        </>
      );
    case "digest": {
      const available = !!model.senders.length && !!model.recipients.length;
      return (
        <>
          <p className={ui.full}>
            Schedule one daily summary per location. Delivery is simulated in
            this isolated workspace. Only verified test addresses are available.
          </p>
          {!available && (
            <p className={ui.full}>
              A verified sender and recipient are required before scheduling.
            </p>
          )}
          <label className={ui.check}>
            <input
              name="enabled"
              type="checkbox"
              disabled={!available}
              checked={enabled && available}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            Schedule daily digest
          </label>
          {available && enabled && (
            <>
              {(["sender", "recipient"] as const).map((key) => (
                <label key={key}>
                  {label(key)}
                  <select required name={key} defaultValue={val(key)}>
                    <option value="">Select verified address</option>
                    {model[`${key}s`].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
              ))}
              {input("at", "Send time (Eastern)", "time")}
              {week.map((d, i) => (
                <label key={d} className={ui.check}>
                  <input
                    type="checkbox"
                    name={d}
                    defaultChecked={
                      Array.isArray(v.days) && v.days.includes(i + 1)
                    }
                  />
                  {d}
                </label>
              ))}
            </>
          )}
          <p className={ui.full}>
            Daily owner email must be enabled in Business Features. Each run
            checks verification again.
          </p>
          {model.runs.map((r) => (
            <p key={r.day}>
              {r.day} · {r.outcome === "SIMULATED" ? "Simulated" : "Blocked"}
            </p>
          ))}
        </>
      );
    }
  }
}
