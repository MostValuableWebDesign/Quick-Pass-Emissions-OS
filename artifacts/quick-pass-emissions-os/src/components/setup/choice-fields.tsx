"use client";
import { useState } from "react";
import { Check } from "lucide-react";
import {
  BRAND_THEMES,
  COUNTER_PAYMENT_LABELS,
  COUNTER_PAYMENT_METHODS,
  type BrandThemeKey,
  type ColorMode,
} from "@/modules/setup/catalog";

/** Counter payment methods; "who checks are payable to" appears only when checks apply. */
export function PaymentFields({
  methods: initialMethods,
  checkPayableTo,
  onlinePayments,
  businessName,
}: {
  methods: string[];
  checkPayableTo: string;
  onlinePayments: boolean;
  businessName: string;
}) {
  const [methods, setMethods] = useState(initialMethods);
  return (
    <>
      <fieldset className="setup-choice-group">
        <legend>How do customers pay at the counter?</legend>
        <div className="setup-check-grid">
          {COUNTER_PAYMENT_METHODS.map((method) => (
            <label className="setup-check-card" key={method}>
              <input
                type="checkbox"
                name="methods"
                value={method}
                checked={methods.includes(method)}
                onChange={(e) =>
                  setMethods((previous) =>
                    e.target.checked ? [...previous, method] : previous.filter((m) => m !== method),
                  )
                }
              />
              <span>{COUNTER_PAYMENT_LABELS[method]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {methods.includes("check") && (
        <div className="field">
          <label>
            <span>Checks are payable to</span>
            <input
              name="checkPayableTo"
              defaultValue={checkPayableTo || businessName}
              maxLength={120}
              required
            />
          </label>
          <small className="muted">Printed on your dealership invoices.</small>
        </div>
      )}
      <fieldset className="setup-choice-group">
        <legend>Do you want dealerships to pay invoices online by card?</legend>
        <div className="setup-segmented">
          <label>
            <input type="radio" name="onlinePayments" value="yes" defaultChecked={onlinePayments} />
            <span>Yes, set it up later</span>
          </label>
          <label>
            <input type="radio" name="onlinePayments" value="no" defaultChecked={!onlinePayments} />
            <span>Not now</span>
          </label>
        </div>
        <small className="muted">
          Online card payments need a separate payment connection for your business. Nothing is
          charged and no payment account is created during setup.
        </small>
      </fieldset>
    </>
  );
}

/** Vetted color presets with a live preview of the navigation and an invoice masthead. */
export function BrandingFields({
  businessName,
  theme: initialTheme,
  mode: initialMode,
}: {
  businessName: string;
  theme: BrandThemeKey;
  mode: ColorMode;
}) {
  const [theme, setTheme] = useState<BrandThemeKey>(initialTheme);
  const [mode, setMode] = useState<ColorMode>(initialMode);
  const preset = BRAND_THEMES[theme];
  return (
    <>
      <fieldset className="setup-choice-group">
        <legend>Color theme</legend>
        <div className="setup-theme-grid">
          {(Object.keys(BRAND_THEMES) as BrandThemeKey[]).map((key) => {
            const option = BRAND_THEMES[key];
            return (
              <label className="setup-theme-card" key={key} data-selected={theme === key}>
                <input
                  type="radio"
                  name="brandTheme"
                  value={key}
                  checked={theme === key}
                  onChange={() => setTheme(key)}
                />
                <span className="setup-theme-swatches" aria-hidden="true">
                  <span style={{ background: option.navBg }} />
                  <span style={{ background: option.action }} />
                  <span style={{ background: option.accentText }} />
                </span>
                <span className="setup-theme-name">{option.label}</span>
                {theme === key && <Check size={16} aria-hidden="true" />}
              </label>
            );
          })}
        </div>
      </fieldset>
      <fieldset className="setup-choice-group">
        <legend>Start the app in</legend>
        <div className="setup-segmented">
          {(
            [
              ["system", "Device setting"],
              ["light", "Light"],
              ["dark", "Dark"],
            ] as const
          ).map(([value, label]) => (
            <label key={value}>
              <input
                type="radio"
                name="colorMode"
                value={value}
                checked={mode === value}
                onChange={() => setMode(value)}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <small className="muted">Each person can still switch between light and dark.</small>
      </fieldset>
      <div className="setup-brand-preview" aria-label="Preview">
        <div className="setup-brand-nav" style={{ background: preset.navBg }}>
          <span className="setup-brand-wordmark" style={{ color: "#fff" }}>
            {businessName}
          </span>
          <span className="setup-brand-link" style={{ background: preset.navActive }}>
            Dashboard
          </span>
          <span className="setup-brand-link">Invoices</span>
        </div>
        <div className="setup-brand-invoice">
          <div className="setup-brand-masthead" style={{ background: preset.navBg }}>
            <strong style={{ color: "#fff" }}>{businessName.toUpperCase()}</strong>
            <span style={{ color: preset.accentText }}>INVOICE</span>
          </div>
          <span className="setup-brand-button" style={{ background: preset.action }}>
            Save invoice
          </span>
        </div>
      </div>
    </>
  );
}
