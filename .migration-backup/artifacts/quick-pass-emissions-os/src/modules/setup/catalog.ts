// Pure definitions for invite-only business setup. No database or request access here.

/** Required path: kept short so a new owner reaches a working workspace quickly. */
export const REQUIRED_STEPS = ["business", "stations", "hours", "pricing", "extras"] as const;
export const GEORGIA_REQUIRED_STEPS = [
  "business",
  "stations",
  "analyzers",
  "gcaf",
  "hours",
  "pricing",
  "extras",
] as const;

export type SetupStepOptions = {
  georgiaStation?: boolean;
};

export function requiredStepsFor(options: SetupStepOptions = {}): readonly SetupStep[] {
  return options.georgiaStation ? GEORGIA_REQUIRED_STEPS : REQUIRED_STEPS;
}

/** Optional areas the owner chooses on the "extras" step; each adds one step. */
export const OPTIONAL_AREAS = [
  "payments",
  "billing",
  "staff",
  "renewals",
  "branding",
  "integrations",
] as const;

/** Optional app areas selected independently of provider connections. */
export const OPTIONAL_FEATURES = [
  {
    key: "tagRenewal",
    label: "Tag renewal",
    description: "Show tag-renewal work in Operations Manager and related schedules.",
  },
  {
    key: "cameraViewing",
    label: "Camera viewing",
    description: "Show the camera area. Camera feeds still require a separate connection.",
  },
  {
    key: "doorAccess",
    label: "Door access",
    description: "Show door tools. Door controls still require a separate connection.",
  },
  {
    key: "marketing",
    label: "Marketing",
    description: "Show campaign and customer-source tools. Google connection is separate.",
  },
  {
    key: "inbox",
    label: "Inbox",
    description: "Show the inbox area. A business-owned Gmail connection is separate.",
  },
  {
    key: "dailyOwnerEmail",
    label: "Daily owner email",
    description: "Show report settings. Sender setup and scheduling are separate.",
  },
] as const;

export type RequiredStep = (typeof REQUIRED_STEPS)[number] | "analyzers" | "gcaf";
export type OptionalArea = (typeof OPTIONAL_AREAS)[number];
export type OptionalFeature = (typeof OPTIONAL_FEATURES)[number]["key"];
export type SetupStep = RequiredStep | OptionalArea | "review";

export const STEP_LABELS: Record<SetupStep, string> = {
  business: "Business",
  stations: "Stations",
  analyzers: "Analyzers",
  gcaf: "Connect GCAF",
  hours: "Hours",
  pricing: "Pricing",
  extras: "Your setup",
  payments: "Payments",
  billing: "Dealership billing",
  staff: "Staff",
  renewals: "Renewals & reminders",
  branding: "Branding & theme",
  integrations: "Integrations",
  review: "Review",
};

export const AREA_DESCRIPTIONS: Record<OptionalArea, string> = {
  payments: "How customers and dealerships pay you.",
  billing: "Invoice dealerships from inspection reports (VIRs).",
  staff: "Invite managers and add inspectors.",
  renewals: "Track station and inspector certification expirations.",
  branding: "Your colors on the app and invoices, and a light or dark start.",
  integrations: "Certificate portal, station data, payments, email and more.",
};

export function isSetupStep(value: unknown): value is SetupStep {
  return (
    typeof value === "string" &&
    ([...GEORGIA_REQUIRED_STEPS, ...OPTIONAL_AREAS, "review"] as string[]).includes(value)
  );
}

export function normalizeAreas(values: unknown[]): OptionalArea[] {
  const chosen = new Set(values.map(String));
  return OPTIONAL_AREAS.filter((area) => chosen.has(area));
}

/** Steps shown to this owner, in order: required, chosen optional areas, then review. */
export function setupSteps(areas: readonly string[], options: SetupStepOptions = {}): SetupStep[] {
  return [...requiredStepsFor(options), ...normalizeAreas([...areas]), "review"];
}

export function nextStep(
  current: SetupStep,
  areas: readonly string[],
  options: SetupStepOptions = {},
): SetupStep {
  const steps = setupSteps(areas, options);
  const index = steps.indexOf(current);
  return steps[Math.min(steps.length - 1, index + 1)] ?? "review";
}

export function previousStep(
  current: SetupStep,
  areas: readonly string[],
  options: SetupStepOptions = {},
): SetupStep | null {
  const steps = setupSteps(areas, options);
  const index = steps.indexOf(current);
  return index > 0 ? steps[index - 1] : null;
}

/**
 * A step may be opened once every earlier required step is saved, so a reload or a typed URL
 * never skips the essentials. Optional steps follow the same rule.
 */
export function stepAvailable(
  step: SetupStep,
  completed: readonly string[],
  areas: string[],
  options: SetupStepOptions = {},
) {
  const steps = setupSteps(areas, options);
  const index = steps.indexOf(step);
  if (index < 0) return false;
  return steps.slice(0, index).every((earlier) => completed.includes(earlier));
}

/** The step to resume: the first one not yet saved. */
export function resumeStep(
  completed: readonly string[],
  areas: string[],
  options: SetupStepOptions = {},
): SetupStep {
  return setupSteps(areas, options).find((step) => !completed.includes(step)) ?? "review";
}

export const requiredComplete = (completed: readonly string[], options: SetupStepOptions = {}) =>
  requiredStepsFor(options).every((step) => completed.includes(step));

/**
 * Vetted color presets. Each keeps white navigation text and action buttons at WCAG AA
 * contrast in both themes, so an owner cannot pick an unreadable combination.
 */
export const BRAND_THEMES = {
  harbor: {
    label: "Harbor blue",
    navBg: "#00345b",
    navActive: "#0078bd",
    action: "#0078bd",
    actionHover: "#005a8d",
    darkNavBg: "#071d32",
    darkNavActive: "#005a8d",
    accentText: "#8ccbf8",
  },
  forest: {
    label: "Forest green",
    navBg: "#123d2c",
    navActive: "#1f7a4d",
    action: "#1f7a4d",
    actionHover: "#175c3a",
    darkNavBg: "#0b2219",
    darkNavActive: "#1a6641",
    accentText: "#9ee2bd",
  },
  garnet: {
    label: "Garnet red",
    navBg: "#4a1420",
    navActive: "#a32a3a",
    action: "#a32a3a",
    actionHover: "#7f1f2d",
    darkNavBg: "#260a10",
    darkNavActive: "#8a2331",
    accentText: "#f4b4bd",
  },
  plum: {
    label: "Plum",
    navBg: "#35204f",
    navActive: "#6b3fa0",
    action: "#6b3fa0",
    actionHover: "#55317f",
    darkNavBg: "#1b1029",
    darkNavActive: "#5c368a",
    accentText: "#d6c0f2",
  },
  graphite: {
    label: "Graphite & amber",
    navBg: "#262a2e",
    navActive: "#9a5b00",
    action: "#8a5200",
    actionHover: "#6c4000",
    darkNavBg: "#121416",
    darkNavActive: "#7d4a00",
    accentText: "#f5c77e",
  },
} as const;
export type BrandThemeKey = keyof typeof BRAND_THEMES;
export const isBrandTheme = (value: unknown): value is BrandThemeKey =>
  typeof value === "string" && value in BRAND_THEMES;

export const COLOR_MODES = ["system", "light", "dark"] as const;
export type ColorMode = (typeof COLOR_MODES)[number];

export const COUNTER_PAYMENT_METHODS = ["cash", "card", "check", "mobile"] as const;
export const COUNTER_PAYMENT_LABELS: Record<(typeof COUNTER_PAYMENT_METHODS)[number], string> = {
  cash: "Cash",
  card: "Credit or debit card",
  check: "Check",
  mobile: "Mobile wallet",
};

/**
 * Optional integrations. None are connected for a new business: connections are configured
 * separately per business after the owner asks for them. Requests are recorded, never used
 * to contact a provider.
 */
export const INTEGRATIONS = [
  {
    key: "certificates",
    label: "GCAF certificate portal",
    detail:
      "Certificate balance, order history and low-stock alerts. One connected station per business.",
  },
  {
    key: "stationData",
    label: "Georgia station data",
    detail: "Daily test counts and revenue estimates for the Dashboard and Performance.",
  },
  {
    key: "stripe",
    label: "Online card payments (Stripe)",
    detail: "Pay links on dealership invoices.",
  },
  {
    key: "email",
    label: "Invoice and reminder email",
    detail: "Send invoices and alerts from your own address.",
  },
  {
    key: "google",
    label: "Google Business Profile",
    detail: "Reviews and profile analytics.",
  },
  { key: "doors", label: "Door access", detail: "Staff door codes." },
] as const;
export type IntegrationKey = (typeof INTEGRATIONS)[number]["key"];

export const CERTIFICATE_LIMITATION =
  "The GCAF certificate integration supports one connected station per business. Certificate monitoring stays unavailable for your other stations until independent connections are supported.";

/** "$20" or "$22.50". */
export function formatTestPrice(cents: number) {
  return `$${(cents / 100).toFixed(2).replace(/\.00$/, "")}`;
}
