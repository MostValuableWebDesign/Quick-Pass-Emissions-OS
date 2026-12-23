import type { Section } from "@/modules/onboarding/contract";
export type Field = {
  title: string;
  type: string;
  optional: boolean;
  values?: Record<string, string>;
};
export const pages = {
  account: "Account verification",
  profile: "Business details",
  station: "Station ownership",
  hours: "Hours and holidays",
  pricing: "Emissions pricing",
  team: "Employees and invitations",
  pay: "Pay and commission",
  billing: "Dealer billing",
  stock: "Certificate inventory",
  history: "Historical reports",
  gcaf: "GCAF eligibility",
  review: "Review workspace",
};
export const days = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const field = (title: string, type = "text", optional = false) => ({
  title,
  type,
  optional,
});
const choice = (title: string, values: Record<string, string>) => ({
  ...field(title, "select"),
  values,
});
const amount = (title: string, optional = false) =>
  field(title, "number", optional);
export const screens: Record<Section, [string, Record<string, Field>]> = {
  profile: [
    "These details identify the business on new documents.",
    {
      name: field("Business name"),
      address: field("Business address"),
      email: field("Contact email", "email"),
      phone: field("Phone", "tel"),
      theme: choice("Brand palette", {
        harbor: "Harbor",
        forest: "Forest",
        plum: "Plum",
      }),
    },
  ],
  station: [
    "Use GA followed by six digits. An independent reviewer will check the site and owner. You can continue while they review. Re-enter the number if you leave this step before submitting.",
    { name: field("Station name"), number: field("Georgia station number") },
  ],
  hours: [
    "Enter Eastern times. Leave both times blank for closed days. Separate holiday dates with commas.",
    { holidays: field("Holiday closures (YYYY-MM-DD)", "text", true) },
  ],
  pricing: [
    "Used for estimates on paid inspections. This does not create a payment.",
    { priceCents: amount("Price in cents") },
  ],
  team: [
    "An inspector is a staff record without login or approved pay. You can invite an existing verified manager separately after activation.",
    {
      inspector: field("Inspector name", "text", true),
      contact: field("Inspector invitation email", "email", true),
      manager: field("Station manager email", "email", true),
    },
  ],
  pay: [
    "This is a business template. Individual compensation requires a separate approval.",
    {
      amountCents: amount("Daily base in cents"),
      eligible: field("Use personal commission", "checkbox"),
      threshold: amount("Daily test threshold"),
      rateCents: amount("Cents per extra test"),
    },
  ],
  billing: [
    "Applies to new agreements and invoices. Use whole cents and basis points.",
    {
      prefix: field("Invoice prefix"),
      unitCents: amount("Service rate in cents"),
      termsDays: amount("Days after issue"),
      taxBps: amount("Tax in basis points"),
    },
  ],
  stock: [
    "The observed count stays in setup until a separate physical reconciliation. It creates no opening balance.",
    {
      observed: amount("Observed certificates", true),
      minimumOrder: amount("Minimum purchase (at least 300)"),
      reorderPoint: amount("Reorder at"),
      leadDays: amount("Delivery days"),
      windowDays: amount("Usage window (7–90 days)"),
    },
  ],
  history: [
    "Manual CSV imports need separate station approval, source preview, conflict review and owner confirmation. Setup never imports data.",
    {
      option: choice("Import plan", {
        MANUAL: "Prepare a manual report",
        LATER: "Start without history",
      }),
    },
  ],
  gcaf: [
    "Live access is disabled. A station claim does not authorize a provider connection. No credentials are collected.",
    {
      option: choice("Connection plan", {
        OFFLINE: "Stay offline",
        REQUEST_REVIEW: "Record interest in an eligibility review",
      }),
    },
  ],
};
