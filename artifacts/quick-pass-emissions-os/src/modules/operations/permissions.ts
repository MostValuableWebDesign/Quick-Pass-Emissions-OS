export const capabilities = [
  "finance.write",
  "finance.approve",
  "billing.write",
  "billing.approve",
  "payroll.write",
  "payroll.approve",
  "staff.write",
  "marketing",
] as const;
export type Capability = (typeof capabilities)[number];
export type Principal = {
  role: string;
  rights: string[];
  authority?: { actions: string[] } | null;
  certificate?: boolean;
};
export const operations = {
  dashboard: ["emissions", "read"],
  performance: ["emissions", "read"],
  inspections: ["emissions", "read"],
  reviewInspection: ["emissions", "owner"],
  certificates: ["certificates", "read"],
  orderSettings: ["certificates", "owner"],
  useCertificates: ["certificates", "record"],
  reconcile: ["certificates", "owner"],
  requestPurchase: ["certificates", "record"],
  reviewPurchase: ["certificates", "owner"],
  order: ["certificates", "owner"],
  receive: ["certificates", "owner"],
  employees: ["staff", "read"],
  staffPhone: ["staff", "write"],
  payroll: ["payroll", "read"],
  period: ["payroll", "write"],
  time: ["payroll", "write"],
  approveTime: ["payroll", "approve"],
  draft: ["payroll", "write"],
  reviewDraft: ["payroll", "approve"],
  dealerships: ["billing", "read"],
  dealer: ["billing", "write"],
  service: ["billing", "write"],
  terms: ["billing", "owner"],
  invoices: ["billing", "read"],
  invoice: ["billing", "write"],
  reviewInvoice: ["billing", "approve"],
  collections: ["billing", "read"],
  collection: ["billing", "write"],
  payments: ["billing", "read"],
  payment: ["billing", "write"],
  receipt: ["billing", "read"],
  finance: ["finance", "read"],
  entry: ["finance", "write"],
  reviewEntry: ["finance", "approve"],
  personal: ["personal", "read"],
  note: ["personal", "record"],
  saveNote: ["personal", "record"],
  task: ["personal", "record"],
  complete: ["personal", "record"],
  expense: ["personal", "record"],
  attach: ["personal", "record"],
  campaigns: ["marketing", "read"],
  campaign: ["marketing", "owner"],
  archive: ["marketing", "owner"],
  settings: ["settings", "owner"],
  businessName: ["settings", "owner"],
  features: ["settings", "owner"],
} as const;
export type Command = keyof typeof operations;
export type Area = (typeof operations)[Command][0];
export const featureKeys = {
  payroll: "payrollTracking",
  staff: "employeeManagement",
  billing: "dealershipBilling",
  marketing: "marketing",
} as const;
export function featureFor(area: string) {
  return Object.hasOwn(featureKeys, area)
    ? featureKeys[area as keyof typeof featureKeys]
    : undefined;
}
export function available(
  area: string,
  managed: boolean,
  features: Record<string, unknown>,
) {
  const f = featureFor(area);
  return (
    !f ||
    features[f] === true ||
    (features[f] === undefined &&
      (area === "billing" || (managed && area !== "marketing")))
  );
}
export function permitted(m: Principal, command: Command) {
  const [area, access] = operations[command];
  if (!["OWNER", "MANAGER", "STATION"].includes(m.role)) return false;
  if (area === "certificates" && !m.certificate) return false;
  if (m.role === "OWNER") return true;
  if (access === "owner") return false;
  if (area === "certificates" || area === "emissions") return true;
  if (m.role !== "MANAGER") return false;
  if (area === "personal") return true;
  const actions = m.authority?.actions ?? [];
  const allowed =
    area === "marketing"
      ? actions.includes("marketing")
      : m.rights.includes(area);
  return (
    allowed && (access === "read" || actions.includes(area + "." + access))
  );
}
export function stepUp(command: Command) {
  const [area, access] = operations[command];
  return (
    command === "receipt" ||
    !(
      access === "read" ||
      area === "personal" ||
      command === "useCertificates" ||
      command === "settings"
    )
  );
}
