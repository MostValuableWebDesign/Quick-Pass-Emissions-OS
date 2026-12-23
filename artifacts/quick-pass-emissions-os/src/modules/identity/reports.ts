// Multiple projections can share a permission. The server always derives
// the required domain from the report, never from a separate client flag.
export const reports = {
  emissions: "emissions",
  inspections: "emissions",
  visits: "emissions",
  history: "emissions",
  windows: "emissions",
  certificates: "certificates",
  stock: "certificates",
  billing: "billing",
  payments: "billing",
  payroll: "payroll",
  time: "payroll",
  finance: "finance",
  staff: "staff",
  private: "private",
  settings: "settings",
  activity: "activity",
} as const;
