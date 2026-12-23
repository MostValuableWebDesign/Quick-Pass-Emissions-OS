import type { IconKey } from "@/lib/navigation";
import {
  operations,
  permitted,
  available,
  type Command,
  type Principal,
} from "./permissions";
export type Choice = Principal & {
  managed: boolean;
  advanced?: boolean;
  subscription?: boolean;
  features: Record<string, unknown>;
  actions: string[];
};
export type Screen = {
  path: string;
  label: string;
  icon: IconKey;
  read?: Command;
  actions?: Command[];
  provider?: boolean;
};
export const screens: Screen[] = [
  {
    path: "/dashboard",
    label: "Dashboard",
    icon: "dashboard",
    read: "dashboard",
  },
  {
    path: "/performance",
    label: "Performance",
    icon: "gauge",
    read: "performance",
  },
  {
    path: "/emissions",
    label: "Inspection & VIR history",
    icon: "car",
    read: "inspections",
    actions: ["reviewInspection"],
  },
  {
    path: "/certificates",
    label: "Certificates",
    icon: "fileCheck",
    read: "certificates",
    actions: [
      "useCertificates",
      "reconcile",
      "requestPurchase",
      "reviewPurchase",
      "order",
      "receive",
    ],
  },
  {
    path: "/employees",
    label: "Employees",
    icon: "users",
    read: "employees",
    actions: ["staffPhone"],
  },
  {
    path: "/payroll",
    label: "Payroll",
    icon: "wallet",
    read: "payroll",
    actions: ["period", "time", "approveTime", "draft", "reviewDraft"],
  },
  {
    path: "/dealerships",
    label: "Dealerships",
    icon: "building",
    read: "dealerships",
    actions: ["dealer", "service"],
  },
  {
    path: "/invoices",
    label: "Invoices",
    icon: "receipt",
    read: "invoices",
    actions: ["invoice", "reviewInvoice"],
  },
  {
    path: "/invoices/collections",
    label: "Collections",
    icon: "ledger",
    read: "collections",
    actions: ["collection"],
  },
  {
    path: "/payments",
    label: "Payments & receipts",
    icon: "wallet",
    read: "payments",
    actions: ["payment", "receipt"],
  },
  {
    path: "/finance",
    label: "Financial records",
    icon: "ledger",
    read: "finance",
    actions: ["entry", "reviewEntry"],
  },
  {
    path: "/notes",
    label: "Notes, tasks & expenses",
    icon: "tasks",
    read: "personal",
    actions: ["note", "saveNote", "task", "complete", "expense", "attach"],
  },
  {
    path: "/marketing",
    label: "Marketing",
    icon: "chart",
    read: "campaigns",
    actions: ["campaign", "archive"],
  },
  { path: "/reports", label: "Reports & files", icon: "fileChart" },
  {
    path: "/automation",
    label: "Automated schedules",
    icon: "calendarCheck",
    provider: true,
  },
  { path: "/settings/gcaf", label: "GCAF", icon: "key", provider: true },
  {
    path: "/settings",
    label: "Business settings",
    icon: "settings",
    read: "settings",
    actions: ["publishSettings"],
  },
  {
    path: "/settings/subscription",
    label: "Subscription & Billing",
    icon: "wallet",
  },
  { path: "/settings/account", label: "Account & access", icon: "shield" },
];
export function canUse(c: Choice, cmd: Command) {
  if (cmd === "performance" && c.advanced === false) return false;
  if (cmd === "receipt" && c.role !== "OWNER" && !c.rights.includes("export"))
    return false;
  return (
    permitted({ ...c, authority: { actions: c.actions } }, cmd) &&
    available(operations[cmd][0], c.managed, c.features)
  );
}
export function visible(c: Choice, s: Screen) {
  if (!["OWNER", "MANAGER", "STATION"].includes(c.role)) return false;
  if (s.path === "/settings/subscription")
    return c.role === "OWNER" && !!c.subscription;
  return s.provider
    ? c.role === "OWNER" && !c.managed
    : !s.read || canUse(c, s.read);
}
