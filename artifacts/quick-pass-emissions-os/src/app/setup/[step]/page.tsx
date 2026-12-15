import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Check, CircleDashed, Lock } from "lucide-react";
import { currentUser } from "@/lib/access";
import { db } from "@/lib/db";
import { readBusinessHours } from "@/lib/business-hours";
import { Field } from "@/components/action-form";
import { ActionForm } from "@/components/action-form";
import { BusinessHoursForm } from "@/components/business-hours-form";
import { StationAccessFields } from "@/components/management-accounts";
import { SetupForm } from "@/components/setup/setup-form";
import { StationsEditor } from "@/components/setup/stations-editor";
import { AnalyzerSetup } from "@/components/setup/analyzer-setup";
import { BrandingFields, PaymentFields } from "@/components/setup/choice-fields";
import { ThemeToggle } from "@/components/setup/theme-toggle";
import { GcafConnectionSetup } from "@/components/gcaf-connection-setup";
import { readStationGcafSetupState } from "@/modules/gcaf/connection-service";
import {
  AREA_DESCRIPTIONS,
  BRAND_THEMES,
  CERTIFICATE_LIMITATION,
  COUNTER_PAYMENT_LABELS,
  INTEGRATIONS,
  OPTIONAL_AREAS,
  OPTIONAL_FEATURES,
  STEP_LABELS,
  formatTestPrice,
  isBrandTheme,
  isSetupStep,
  previousStep,
  requiredStepsFor,
  setupSteps,
  stepAvailable,
  type ColorMode,
  type SetupStep,
} from "@/modules/setup/catalog";
import {
  currentResumeStep,
  openSetup,
  setupPending,
  type OpenSetup,
} from "@/modules/setup/service";
import * as actions from "../actions";

export const dynamic = "force-dynamic";

type Answers = Record<string, unknown>;

export default async function SetupStepPage({ params }: { params: Promise<{ step: string }> }) {
  const { step } = await params;
  if (!isSetupStep(step)) notFound();
  const user = await currentUser();
  if (!(await setupPending(user.role))) redirect("/dashboard");
  const open = await openSetup(user.id, user.role);
  const { setup, stepOptions } = open;
  // A typed or bookmarked URL never skips unsaved earlier steps.
  if (!stepAvailable(step, setup.completed, setup.areas, stepOptions))
    redirect(`/setup/${currentResumeStep(setup, stepOptions)}`);
  const steps = setupSteps(setup.areas, stepOptions);
  const reqSteps = requiredStepsFor(stepOptions);
  const back = previousStep(step, setup.areas, stepOptions);
  const index = steps.indexOf(step);
  return (
    <div className="setup-page">
      <header className="setup-header">
        <div className="setup-brand">
          <span className="setup-brand-mark" aria-hidden="true">
            {open.business.name.slice(0, 1).toUpperCase()}
          </span>
          <div>
            <p className="setup-eyebrow">Business setup</p>
            <strong data-testid="setup-business-name">{open.business.name}</strong>
          </div>
        </div>
        <div className="setup-header-actions">
          <span className="setup-saved-note">Progress saves after each step</span>
          <ThemeToggle />
        </div>
      </header>
      <div className="setup-body">
        <nav className="setup-rail" aria-label="Setup steps">
          <p className="setup-progress" aria-live="polite">
            Step {index + 1} of {steps.length}
          </p>
          <div
            className="setup-progress-bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={steps.length}
            aria-valuenow={setup.completed.filter((s) => steps.includes(s as SetupStep)).length}
            aria-label="Setup progress"
          >
            <span
              style={{
                width: `${Math.round((setup.completed.filter((s) => steps.includes(s as SetupStep)).length / steps.length) * 100)}%`,
              }}
            />
          </div>
          <ol>
            {steps.map((s) => {
              const done = setup.completed.includes(s);
              const available = stepAvailable(s, setup.completed, setup.areas, stepOptions);
              const current = s === step;
              const icon = done ? (
                <Check size={14} aria-hidden="true" />
              ) : available ? (
                <CircleDashed size={14} aria-hidden="true" />
              ) : (
                <Lock size={13} aria-hidden="true" />
              );
              return (
                <li key={s} data-state={current ? "current" : done ? "done" : "todo"}>
                  {available && !current ? (
                    <Link href={`/setup/${s}`}>
                      {icon}
                      <span>{STEP_LABELS[s]}</span>
                    </Link>
                  ) : (
                    <span aria-current={current ? "step" : undefined}>
                      {icon}
                      <span>{STEP_LABELS[s]}</span>
                    </span>
                  )}
                  {(reqSteps as readonly string[]).includes(s) && s !== "extras" && (
                    <small className="sr-only">required</small>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>
        <main className="setup-main" id="main">
          <section className="setup-card" aria-labelledby="setup-title">
            <p className="setup-eyebrow">
              {(reqSteps as readonly string[]).includes(step)
                ? "Essentials"
                : step === "review"
                  ? "Last step"
                  : "Optional"}
            </p>
            <h1 id="setup-title">{TITLES[step]}</h1>
            <p className="setup-lede">{LEDES[step]}</p>
            <Step step={step} open={open} back={back ? `/setup/${back}` : null} />
          </section>
        </main>
      </div>
    </div>
  );
}

const TITLES: Record<SetupStep, string> = {
  business: "Tell us about your business",
  stations: "Your stations",
  analyzers: "Choose your emissions analyzers",
  gcaf: "Connect GCAF",
  hours: "When are you open?",
  pricing: "What do you charge?",
  extras: "What else do you want to set up now?",
  payments: "How you get paid",
  billing: "Dealership billing",
  staff: "Your team",
  renewals: "Renewals and reminders",
  branding: "Make it yours",
  integrations: "Connections",
  review: "Review and finish",
};
const LEDES: Record<SetupStep, string> = {
  business: "This appears in your workspace and on invoices you send.",
  stations: "Add each emissions station you operate. You can add more later.",
  analyzers:
    "Record the analyzer manufacturer and model for each Georgia station so the right support contacts are in your workspace.",
  gcaf: "Verify your Georgia station and import certificate balance and recent inspection data before finishing setup.",
  hours: "Used for daily alerts and staffing checks.",
  pricing: "Used to estimate revenue from paid Pass and Fail tests.",
  extras:
    "Pick only what applies. Each choice adds one short step, and everything can be changed later in Settings.",
  payments: "Recorded for your invoices. No payment account is created during setup.",
  billing: "Bill dealerships monthly from their inspection reports (VIRs).",
  staff:
    "Invite managers to sign in, and add inspectors so their certifications can be tracked. No email is sent: you share each private invitation link yourself.",
  renewals: "Get reminded before licenses and certifications lapse.",
  branding: "Your colors on the app and your invoices. Every option meets contrast guidelines.",
  integrations:
    "None of these are connected yet. Mark the ones you want and they will be set up with you separately.",
  review: "Check your answers. You can go back to any step before finishing.",
};

const answersOf = (open: OpenSetup) => open.answers as Answers;

async function Step({
  step,
  open,
  back,
}: {
  step: SetupStep;
  open: OpenSetup;
  back: string | null;
}) {
  const b = open.business;
  const answers = answersOf(open);
  switch (step) {
    case "business":
      return (
        <SetupForm action={actions.saveBusinessStep} back={back}>
          <div className="form-grid">
            <Field label="Business name" wide>
              <input name="name" defaultValue={b.name} required maxLength={120} />
            </Field>
            <Field label="Phone">
              <input name="phone" type="tel" defaultValue={b.phone} autoComplete="tel" />
            </Field>
            <Field label="Business email">
              <input
                name="contactEmail"
                type="email"
                defaultValue={b.contactEmail}
                autoComplete="email"
              />
            </Field>
            <Field label="Business address" wide>
              <input
                name="address"
                defaultValue={b.address}
                autoComplete="street-address"
                maxLength={500}
              />
            </Field>
            <Field label="Website (optional)" wide>
              <input name="website" defaultValue={b.website} maxLength={200} />
            </Field>
          </div>
        </SetupForm>
      );
    case "stations": {
      const stations = await db.station.findMany({
        where: { active: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      const saved = answers.stations as { multiple?: boolean } | undefined;
      const certificate = Math.max(
        0,
        stations.findIndex((s) => s.certificatePortal),
      );
      return (
        <SetupForm action={actions.saveStationsStep} back={back}>
          <StationsEditor
            initial={stations.map((s) => ({
              id: s.id,
              name: s.name,
              address: s.address,
              number: "",
              emissionsProgram:
                open.setup.completed.includes("stations") && s.emissionsProgram !== "GEORGIA"
                  ? "UNCONFIRMED"
                  : "GEORGIA",
            }))}
            initialMultiple={saved?.multiple ?? stations.length > 1}
            initialCertificate={certificate}
          />
        </SetupForm>
      );
    }
    case "analyzers": {
      const stations = await db.station.findMany({
        where: { active: true, emissionsProgram: "GEORGIA" },
        select: { id: true, name: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      const initial = await db.equipment.findMany({
        where: {
          stationId: { in: stations.map((station) => station.id) },
          category: "ANALYZER",
          active: true,
        },
        select: { id: true, stationId: true, manufacturer: true, model: true, serial: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      return (
        <SetupForm action={actions.saveAnalyzersStep} back={back}>
          <AnalyzerSetup stations={stations} initial={initial} />
        </SetupForm>
      );
    }
    case "gcaf": {
      const gcafState = await readStationGcafSetupState();
      return (
        <GcafConnectionSetup
          initial={gcafState}
          mode="onboarding"
          backHref={back}
          continueAction={actions.completeGcafStep}
        />
      );
    }
    case "hours": {
      const settings = await db.businessSetting.findUnique({ where: { id: "business" } });
      return (
        <BusinessHoursForm
          operatingDays={settings?.operatingDays ?? [1, 2, 3, 4, 5, 6]}
          operatingHours={readBusinessHours(settings?.operatingHours)}
          action={actions.saveHoursStep}
          submitLabel="Save and continue"
          footer={
            back ? (
              <Link className="button button-ghost" href={back}>
                Back
              </Link>
            ) : null
          }
        />
      );
    }
    case "pricing":
      return (
        <SetupForm action={actions.savePricingStep} back={back}>
          <div className="form-grid">
            <Field label="Price of one emissions test ($)">
              <input
                name="price"
                type="number"
                inputMode="decimal"
                min={1}
                max={500}
                step="0.01"
                defaultValue={((b.testPriceCents ?? 2500) / 100).toFixed(2)}
                required
              />
            </Field>
          </div>
          <p className="muted setup-hint">
            Free retests within 30 days are not counted as paid tests.
          </p>
        </SetupForm>
      );
    case "extras": {
      const savedFeatureChoices = Array.isArray(answersOf(open).optionalFeatures)
        ? (answersOf(open).optionalFeatures as string[])
        : [];
      return (
        <>
          <SetupForm action={actions.saveAreasStep} back={back}>
            <fieldset className="setup-choice-group">
              <legend className="sr-only">Optional setup areas</legend>
              <div className="setup-area-grid">
                {OPTIONAL_AREAS.map((area) => (
                  <label className="setup-area-card" key={area}>
                    <input
                      type="checkbox"
                      name="areas"
                      value={area}
                      defaultChecked={open.setup.areas.includes(area)}
                    />
                    <span>
                      <strong>{STEP_LABELS[area]}</strong>
                      <small>{AREA_DESCRIPTIONS[area]}</small>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="setup-choice-group">
              <legend>Optional app areas</legend>
              <p className="muted">
                Selecting an area shows its tools. It does not connect an outside provider.
              </p>
              <div className="setup-area-grid">
                {OPTIONAL_FEATURES.map((feature) => (
                  <label className="setup-area-card" key={feature.key}>
                    <input
                      type="checkbox"
                      name="optionalFeatures"
                      value={feature.key}
                      defaultChecked={savedFeatureChoices.includes(feature.key)}
                    />
                    <span>
                      <strong>{feature.label}</strong>
                      <small>{feature.description}</small>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </SetupForm>
        </>
      );
    }
    case "payments": {
      const saved = answers.payments as
        { methods?: string[]; checkPayableTo?: string; onlinePayments?: boolean } | undefined;
      return (
        <SetupForm action={actions.savePaymentsStep} back={back}>
          <PaymentFields
            methods={saved?.methods ?? ["cash", "card"]}
            checkPayableTo={saved?.checkPayableTo ?? ""}
            onlinePayments={saved?.onlinePayments ?? false}
            businessName={b.name}
          />
        </SetupForm>
      );
    }
    case "billing": {
      const saved = answers.billing as { dealership?: string | null } | undefined;
      return (
        <SetupForm action={actions.saveBillingStep} back={back}>
          <div className="form-grid">
            <Field label="Invoice number prefix">
              <input
                name="invoicePrefix"
                defaultValue={b.invoicePrefix === "INV" ? initials(b.name) : b.invoicePrefix}
                maxLength={8}
                autoCapitalize="characters"
                required
              />
            </Field>
            <Field label="Price per dealership car ($)">
              <input
                name="rate"
                type="number"
                inputMode="decimal"
                step="0.01"
                min={0}
                defaultValue={((b.dealerRateCents ?? 1500) / 100).toFixed(2)}
                required
              />
            </Field>
            <Field label="Payment terms (days)">
              <input
                name="termsDays"
                type="number"
                inputMode="numeric"
                min={0}
                max={120}
                defaultValue={b.dealerTermsDays ?? 30}
                required
              />
            </Field>
            <Field label="Sales tax (%)">
              <input
                name="tax"
                type="number"
                inputMode="decimal"
                step="0.01"
                min={0}
                max={20}
                defaultValue={((b.dealerTaxBps ?? 0) / 100).toString()}
                required
              />
            </Field>
          </div>
          {saved?.dealership ? (
            <p className="setup-notice setup-notice-success">
              <strong>{saved.dealership}</strong> is saved. Add more dealerships later from
              Dealerships.
            </p>
          ) : (
            <fieldset className="setup-choice-group">
              <legend>Add your first dealership (optional)</legend>
              <div className="form-grid">
                <Field label="Dealership name" wide>
                  <input name="dealerName" maxLength={160} />
                </Field>
                <Field label="Billing address" wide>
                  <input name="dealerAddress" maxLength={500} />
                </Field>
                <Field label="Billing email">
                  <input name="dealerEmail" type="email" maxLength={254} />
                </Field>
                <Field label="Phone">
                  <input name="dealerPhone" type="tel" maxLength={50} />
                </Field>
              </div>
            </fieldset>
          )}
        </SetupForm>
      );
    }
    case "staff": {
      const [stations, people] = await Promise.all([
        db.station.findMany({
          where: { active: true },
          select: { id: true, name: true },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        }),
        db.user.findMany({
          where: { active: true, role: { in: ["ADMIN", "EMPLOYEE"] } },
          select: {
            id: true,
            name: true,
            role: true,
            allStations: true,
            businessWideAccess: true,
            stationAccess: { select: { station: { select: { name: true } } } },
            employee: { select: { certificationExpires: true } },
          },
          orderBy: { createdAt: "asc" },
        }),
      ]);
      return (
        <>
          {people.length > 0 && (
            <ul className="setup-people" aria-label="Team added so far">
              {people.map((p) => (
                <li key={p.id}>
                  <strong>{p.name}</strong>
                  <span>
                    {p.role === "ADMIN"
                      ? `Manager · ${p.allStations ? "all stations" : p.stationAccess.map((a) => a.station.name).join(", ")} · business-wide records ${p.businessWideAccess ? "on" : "off"}`
                      : `Inspector${p.employee?.certificationExpires ? ` · certification expires ${p.employee.certificationExpires}` : ""}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="setup-split">
            <section className="setup-subcard" aria-labelledby="setup-invite-manager">
              <h2 id="setup-invite-manager">Invite a manager</h2>
              <ActionForm action={actions.inviteSetupManager} submit="Create invitation">
                <Field label="Full name">
                  <input name="name" autoComplete="off" required maxLength={160} />
                </Field>
                <Field label="Sign-in email">
                  <input name="email" type="email" autoComplete="off" required maxLength={254} />
                </Field>
                <Field label="Phone">
                  <input name="phone" type="tel" autoComplete="off" maxLength={50} />
                </Field>
                <StationAccessFields stations={stations} businessWideAccess={false} />
              </ActionForm>
            </section>
            <section className="setup-subcard" aria-labelledby="setup-add-inspector">
              <h2 id="setup-add-inspector">Add an inspector</h2>
              <ActionForm action={actions.addSetupInspector} submit="Add inspector">
                <Field label="Full name">
                  <input name="name" autoComplete="off" required maxLength={160} />
                </Field>
                <Field label="Phone">
                  <input name="phone" type="tel" autoComplete="off" maxLength={50} />
                </Field>
                <Field label="Inspector certification expires">
                  <input name="certificationExpires" type="date" />
                </Field>
                <input type="hidden" name="jobRole" value="Emissions inspector" />
              </ActionForm>
            </section>
          </div>
          <SetupForm action={actions.saveStaffStep} back={back} submit="Continue">
            <p className="muted setup-hint">
              Managers start without business-wide records (invoices, payroll, finance, marketing)
              unless you check that box. You can add people later from Employees.
            </p>
          </SetupForm>
        </>
      );
    }
    case "renewals": {
      const stations = await db.station.findMany({
        where: { active: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      const saved = answers.renewals as
        | { licenses?: Record<string, string>; reminders?: string[]; advanceDays?: number }
        | undefined;
      const inspectors = await db.employee.count({
        where: { user: { role: "EMPLOYEE", active: true }, certificationExpires: { not: null } },
      });
      const billing = open.setup.areas.includes("billing");
      return (
        <SetupForm action={actions.saveRenewalsStep} back={back}>
          <fieldset className="setup-choice-group">
            <legend>Station license expiration</legend>
            <div className="form-grid">
              {stations.map((s) => (
                <Field key={s.id} label={s.name}>
                  <input
                    type="date"
                    name={`license.${s.id}`}
                    defaultValue={saved?.licenses?.[s.id] ?? ""}
                  />
                </Field>
              ))}
            </div>
          </fieldset>
          <fieldset className="setup-choice-group">
            <legend>Remind me</legend>
            <label className="checkbox-row">
              <input
                type="checkbox"
                name="reminders"
                value="CERTIFICATION"
                defaultChecked={saved?.reminders?.includes("CERTIFICATION") ?? true}
              />
              Before a station license or inspector certification expires
              {inspectors > 0 && (
                <span className="muted"> ({inspectors} inspector dates saved)</span>
              )}
            </label>
            {billing && (
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  name="reminders"
                  value="DEALER"
                  defaultChecked={saved?.reminders?.includes("DEALER") ?? true}
                />
                When a dealership invoice becomes overdue
              </label>
            )}
            <div className="form-grid">
              <Field label="Days of notice">
                <input
                  name="advanceDays"
                  type="number"
                  min={1}
                  max={120}
                  defaultValue={saved?.advanceDays ?? 30}
                />
              </Field>
            </div>
            <small className="muted">Reminders appear in your workspace. No email is sent.</small>
          </fieldset>
        </SetupForm>
      );
    }
    case "branding":
      return (
        <SetupForm action={actions.saveBrandingStep} back={back}>
          <BrandingFields
            businessName={b.name}
            theme={isBrandTheme(b.brandTheme) ? b.brandTheme : "harbor"}
            mode={(b.defaultColorMode as ColorMode | null) ?? "system"}
          />
        </SetupForm>
      );
    case "integrations": {
      const certificateStation = await db.station.findFirst({
        where: { active: true, certificatePortal: true },
        select: { name: true },
      });
      const saved = answers.integrations as { requested?: string[] } | undefined;
      return (
        <SetupForm action={actions.saveIntegrationsStep} back={back}>
          <ul className="setup-integrations">
            {INTEGRATIONS.map((i) => (
              <li key={i.key}>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    name="requested"
                    value={i.key}
                    defaultChecked={saved?.requested?.includes(i.key) ?? false}
                  />
                  <span>
                    <strong>{i.label}</strong>
                    <small>
                      {i.detail}
                      {i.key === "certificates" && certificateStation
                        ? ` Station: ${certificateStation.name}.`
                        : ""}
                    </small>
                  </span>
                </label>
                <span className="setup-pill setup-pill-warn">Needs setup</span>
              </li>
            ))}
          </ul>
          <p className="setup-notice" role="note">
            {CERTIFICATE_LIMITATION}
          </p>
        </SetupForm>
      );
    }
    case "review":
      return <Review open={open} back={back} />;
  }
}

async function Review({ open, back }: { open: OpenSetup; back: string | null }) {
  const b = open.business;
  const answers = answersOf(open);
  const [stations, analyzers, settings, managers, inspectors, dealerships, policies, gcafState] =
    await Promise.all([
      db.station.findMany({
        where: { active: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      db.equipment.findMany({
        where: { category: "ANALYZER", active: true, stationId: { not: null } },
        select: {
          id: true,
          manufacturer: true,
          model: true,
          station: { select: { name: true } },
        },
        orderBy: [{ manufacturer: "asc" }, { model: "asc" }],
      }),
      db.businessSetting.findUnique({ where: { id: "business" } }),
      db.user.count({ where: { role: "ADMIN", active: true } }),
      db.employee.count({ where: { user: { role: "EMPLOYEE", active: true } } }),
      db.dealership.count(),
      db.reminderPolicy.findMany({ orderBy: { revision: "desc" } }),
      open.stepOptions.georgiaStation ? readStationGcafSetupState() : Promise.resolve(null),
    ]);
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const payments = answers.payments as
    { methods?: string[]; checkPayableTo?: string; onlinePayments?: boolean } | undefined;
  const requested = (answers.integrations as { requested?: string[] } | undefined)?.requested;
  const activeKinds = new Set(
    ["CERTIFICATION", "DEALER"].filter((k) => policies.find((p) => p.kind === k)?.active),
  );
  const optionalFeatureKeys = Array.isArray(answers.optionalFeatures)
    ? answers.optionalFeatures.filter((key): key is string => typeof key === "string")
    : [];
  const optionalFeatureLabels = OPTIONAL_FEATURES.filter((feature) =>
    optionalFeatureKeys.includes(feature.key),
  ).map((feature) => feature.label);
  const rows: { step: SetupStep; label: string; value: string; works: string }[] = [
    {
      step: "business",
      label: "Business",
      value: [b.name, b.phone, b.contactEmail].filter(Boolean).join(" · "),
      works: "Workspace name and invoice header",
    },
    {
      step: "stations",
      label: "Stations",
      value: stations
        .map((s) =>
          s.certificatePortal
            ? `${s.name}${gcafState?.canFinish ? " (GCAF verified)" : " (GCAF station)"}`
            : `${s.name} (Setup incomplete)`,
        )
        .join(", "),
      works: "Station switcher and manager station access",
    },
    ...(open.stepOptions.georgiaStation
      ? [
          {
            step: "analyzers" as SetupStep,
            label: "Analyzers",
            value:
              analyzers
                .map((analyzer) =>
                  [
                    analyzer.station?.name ?? "Station",
                    analyzer.manufacturer || "Manufacturer not recorded",
                    analyzer.model || "Model not recorded",
                  ].join(" · "),
                )
                .join("; ") || "Not set",
            works: "Manufacturer-specific service contacts in Service & Support",
          },
        ]
      : []),
    ...(gcafState
      ? [
          {
            step: "gcaf" as SetupStep,
            label: "Connect GCAF",
            value: gcafState.verified
              ? `${gcafState.verified.stationLabel} · Analyzer ${gcafState.verified.analyzer} · ${gcafState.certificates.balance ?? 0} certificates · ${gcafState.inspections.verifiedEmpty ? "verified empty report" : `${gcafState.inspections.totalCount ?? 0} inspections`}`
              : gcafState.statusLabel,
            works: gcafState.canFinish
              ? "Verified station, certificate balance, and Performance data ready"
              : "Finish GCAF verification and initial imports before completing setup",
          },
        ]
      : []),
    {
      step: "hours",
      label: "Hours",
      value: (settings?.operatingDays ?? []).map((d) => days[d - 1]).join(", ") || "Not set",
      works: "Business days for daily alerts",
    },
    {
      step: "pricing",
      label: "Test price",
      value: formatTestPrice(b.testPriceCents ?? 2000),
      works: "Revenue estimates",
    },
  ];
  if (open.setup.areas.includes("payments"))
    rows.push({
      step: "payments",
      label: "Payments",
      value: [
        (payments?.methods ?? [])
          .map((m) => COUNTER_PAYMENT_LABELS[m as keyof typeof COUNTER_PAYMENT_LABELS] ?? m)
          .join(", "),
        payments?.onlinePayments ? "online card payments requested" : "",
      ]
        .filter(Boolean)
        .join(" · "),
      works: payments?.checkPayableTo
        ? `Invoices show “checks payable to ${payments.checkPayableTo}”`
        : "Recorded for reference",
    });
  if (open.setup.areas.includes("billing"))
    rows.push({
      step: "billing",
      label: "Dealership billing",
      value: `${b.invoicePrefix} invoices · ${formatTestPrice(b.dealerRateCents ?? 0)} per car · Net ${b.dealerTermsDays} · ${dealerships} dealership${dealerships === 1 ? "" : "s"}`,
      works: "Dealerships, VIR uploads and draft invoices",
    });
  if (open.setup.areas.includes("staff"))
    rows.push({
      step: "staff",
      label: "Team",
      value: `${managers} manager${managers === 1 ? "" : "s"} invited · ${inspectors} inspector${inspectors === 1 ? "" : "s"}`,
      works: "Manager sign-in invitations and certification tracking",
    });
  if (open.setup.areas.includes("renewals"))
    rows.push({
      step: "renewals",
      label: "Reminders",
      value: activeKinds.size
        ? [...activeKinds]
            .map((k) => (k === "DEALER" ? "overdue invoices" : "license & certification"))
            .join(", ")
        : "Off",
      works: "Renewals page and in-app reminders",
    });
  if (open.setup.areas.includes("branding"))
    rows.push({
      step: "branding",
      label: "Branding",
      value: isBrandTheme(b.brandTheme)
        ? `${BRAND_THEMES[b.brandTheme].label} · starts in ${b.defaultColorMode ?? "system"} mode`
        : "Default",
      works: "App colors and invoice masthead",
    });
  if (open.setup.areas.includes("integrations"))
    rows.push({
      step: "integrations",
      label: "Connections requested",
      value: requested?.length
        ? INTEGRATIONS.filter((i) => requested.includes(i.key))
            .map((i) => i.label)
            .join(", ")
        : "None",
      works: "Needs setup (not connected)",
    });
  rows.push({
    step: "extras",
    label: "Optional app areas",
    value:
      [
        ...(open.setup.areas.includes("billing") ? ["Dealership billing"] : []),
        ...optionalFeatureLabels,
      ].join(", ") || "None",
    works: "Selected areas are separate from provider connections",
  });
  return (
    <SetupForm action={actions.finishSetup} back={back} submit="Finish setup">
      <dl className="setup-review">
        {rows.map((r) => (
          <div key={r.step}>
            <dt>{r.label}</dt>
            <dd>
              <span>{r.value || "—"}</span>
              <small>{r.works}</small>
            </dd>
            <Link className="text-link" href={`/setup/${r.step}`}>
              Edit
            </Link>
          </div>
        ))}
      </dl>
      <p className="setup-notice" role="note">
        Certificate monitoring, state station data, online payments and email sending are not
        connected for your business yet. {CERTIFICATE_LIMITATION}
      </p>
    </SetupForm>
  );
}

function initials(name: string) {
  const letters = name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  return (letters || "INV").slice(0, 4);
}
