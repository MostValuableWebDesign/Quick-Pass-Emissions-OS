import { describe, expect, it } from "vitest";
import {
  activeNavHref,
  allNavItems,
  breadcrumbs,
  matchRoute,
  navForRole,
  navForWorkspaceRole,
  workspaceForPath,
  WORKSPACES,
  NAV_SECTIONS,
  returnTarget,
  safeReturnPath,
  withReturn,
} from "@/lib/navigation";
it("keeps expenses inside the private Notes & Tasks navigation", () => {
  expect(matchRoute("/notes/expenses")?.title).toBe("Expenses");
  expect(activeNavHref("/notes/expenses", "OWNER")).toBe("/notes");
  expect(breadcrumbs("/notes/expenses")).toEqual([
    { label: "Overview" },
    { label: "Notes & Tasks", href: "/notes" },
    { label: "Expenses" },
  ]);
  expect(safeReturnPath("/notes/expenses", "EMPLOYEE")).toBeNull();
});

const hrefs = (role: string) => allNavItems(role).map((item) => item.href);

describe("role-filtered navigation", () => {
  it("retires standalone finance screens and gives Automation its own owner-only section", () => {
    for (const role of ["OWNER", "ADMIN"]) {
      expect(hrefs(role)).not.toContain("/finance");
      expect(hrefs(role)).not.toContain("/finance/reports");
      expect(navForRole(role).some((section) => section.id === "reports")).toBe(false);
      const settings = navForRole(role).find((section) => section.id === "settings")!;
      expect(settings.items[0].children?.some((item) => item.href.startsWith("/automation"))).toBe(
        false,
      );
    }
    expect(matchRoute("/finance")).toBeUndefined();
    expect(matchRoute("/finance/reports")).toBeUndefined();
    const automation = navForRole("OWNER").find((section) => section.id === "automation")!;
    expect(automation.label).toBe("Automation");
    expect(automation.items).toHaveLength(1);
    const automationMenu = automation.items[0];
    expect(automationMenu.label).toBe("Automation settings");
    expect(automationMenu.menuOnly).toBe(true);
    expect(automationMenu.children?.map((item) => item.href)).toEqual([
      "/automation",
      "/automation/reminders",
      "/automation/daily-email",
    ]);
    expect(matchRoute(automationMenu.href)).toBeUndefined();
    expect(navForRole("ADMIN").some((section) => section.id === "automation")).toBe(false);
    expect(matchRoute("/automation")?.section).toBe("Automation");
    expect(matchRoute("/automation/reminders")?.section).toBe("Automation");
    expect(matchRoute("/automation/daily-email")?.section).toBe("Automation");
    expect(activeNavHref("/automation", "OWNER")).toBe("/automation");
    expect(activeNavHref("/automation/reminders", "OWNER")).toBe("/automation/reminders");
    expect(activeNavHref("/automation/daily-email", "OWNER")).toBe("/automation/daily-email");
  });
  it.each(["EMPLOYEE", "BOOKKEEPER"])("%s has no application routes", (role) => {
    expect(navForRole(role)).toEqual([]);
    expect(safeReturnPath("/tasks", role)).toBeNull();
    expect(returnTarget("/tasks/t1", null, role)).toBeNull();
  });
  it("removes the Team & Tasks section from the navigation for all roles", () => {
    for (const role of ["OWNER", "ADMIN", "MANAGER", "BOOKKEEPER", "EMPLOYEE"]) {
      const sections = navForRole(role);
      expect(sections.some((s) => s.id === "team" || s.label === "Team & Tasks")).toBe(false);
      expect(sections.flatMap((s) => s.items).map((item) => item.href)).not.toEqual(
        expect.arrayContaining(["/tasks", "/schedule", "/tasks/templates"]),
      );
    }
    // Pages/data remain intact and may still be opened directly by an authorized user.
    expect(matchRoute("/tasks")).toBeDefined();
    expect(matchRoute("/employees")).toBeDefined();
  });
  it("owner-only routes are owner-only; admin sees managers routes", () => {
    expect(hrefs("ADMIN")).not.toContain("/automation");
    expect(hrefs("ADMIN")).toContain("/settings");
    expect(hrefs("OWNER")).toEqual(
      expect.arrayContaining([
        "/automation",
        "/automation/reminders",
        "/automation/daily-email",
        "/overview",
      ]),
    );
    expect(hrefs("OWNER")).not.toContain("/reports");
    expect(hrefs("OWNER")).not.toContain("/summaries");
    expect(matchRoute("/reports")?.title).toBe("Operational reports");
    expect(matchRoute("/summaries")?.title).toBe("Summary archive");
    expect(matchRoute("/summaries/example-id")?.title).toBe("Summary");
  });
  it("adds a management-only inbox and resolves email detail routes", () => {
    for (const role of ["OWNER", "ADMIN"]) expect(hrefs(role)).toContain("/inbox");
    expect(hrefs("EMPLOYEE")).not.toContain("/inbox");
    expect(matchRoute("/inbox/message_123")?.title).toBe("Email");
    expect(activeNavHref("/inbox/message_123", "OWNER")).toBe("/inbox");
  });
  it("omits the retired Product roadmap tab and route", () => {
    expect(hrefs("OWNER")).not.toContain("/roadmap");
    expect(matchRoute("/roadmap")).toBeUndefined();
  });
  it("keeps Business settings under the Settings side-menu button", () => {
    const sections = navForRole("OWNER");
    const settings = sections.find((section) => section.id === "settings")!;
    expect(settings.label).toBe("Settings");
    expect(settings.items).toHaveLength(1);
    const settingsMenu = settings.items[0];
    expect(settingsMenu.label).toBe("Settings");
    expect(settingsMenu.menuOnly).toBe(true);
    expect(matchRoute(settingsMenu.href)).toBeUndefined();
    expect(allNavItems("OWNER").some((item) => item.menuOnly)).toBe(false);
    expect(settingsMenu.children?.map((item) => item.href)).toEqual([
      "/settings",
      "/reminders",
      "/notifications",
      "/settings/account",
    ]);
    expect(settingsMenu.children?.[0].label).toBe("Business settings");
    expect(settingsMenu.children?.[0].category).toBe("Business operations");
    expect(matchRoute("/settings")?.section).toBe("Settings");
    expect(matchRoute("/settings")?.title).toBe("Business settings");
    expect(breadcrumbs("/settings")).toEqual([
      { label: "Settings" },
      { label: "Business settings" },
    ]);
    expect(sections.some((section) => section.id === "business-setup")).toBe(false);
    expect(matchRoute("/settings/import")).toBeUndefined();
    expect(matchRoute("/settings/station-data")).toBeUndefined();
    expect(hrefs("ADMIN")).toContain("/settings/account");
    expect(hrefs("OWNER")).not.toContain("/settings/import");
    expect(hrefs("ADMIN")).not.toContain("/settings/station-data");
    expect(matchRoute("/performance/settings")).toBeUndefined();
  });
  it("groups reminder, notification, and account links in the Settings side menu", () => {
    const sections = navForRole("OWNER");
    const overview = sections.find((section) => section.id === "overview")!;
    expect(overview.items.map((item) => item.href)).not.toContain("/reminders");
    expect(overview.items.map((item) => item.href)).not.toContain("/notifications");
    const settings = sections.find((section) => section.id === "settings")!;
    const destinations = settings.items[0].children ?? [];
    expect(destinations.map((item) => item.href)).toContain("/settings");
    expect(destinations.map((item) => item.href)).toContain("/reminders");
    expect(destinations.map((item) => item.href)).toContain("/notifications");
    expect(destinations.map((item) => item.href)).toContain("/settings/account");
    expect(
      destinations
        .filter((item) => item.category === "Reminders & notifications")
        .map((item) => item.href),
    ).toEqual(["/reminders", "/notifications"]);
    expect(destinations.find((item) => item.href === "/settings/account")?.category).toBe(
      "Account & security",
    );
    expect(allNavItems("ADMIN").some((item) => item.href === "/settings/import")).toBe(false);
  });
  it("groups dealership billing links in one shallow workspace", () => {
    const emissions = navForRole("OWNER").find((section) => section.id === "emissions")!;
    expect(emissions.items.map((item) => item.href)).not.toContain("/invoices");
    expect(emissions.items.map((item) => item.href)).not.toContain("/dealerships");
    const dealers = navForRole("OWNER").find(
      (section) => section.label === "Dealerships & Billing",
    )!;
    expect(dealers.items.map((item) => item.href)).toEqual([
      "/dealerships",
      "/invoices",
      "/invoices?view=payments",
    ]);
    expect(dealers.items[0].label).toBe("Dealerships");
    expect(dealers.items.every((item) => !item.children)).toBe(true);
    expect(matchRoute("/invoices/new")?.title).toBe("New invoice");
    expect(activeNavHref("/invoices", "OWNER", "view=payments&q=test")).toBe(
      "/invoices?view=payments",
    );
    expect(activeNavHref("/invoices", "OWNER")).toBe("/invoices");
    expect(activeNavHref("/dealerships", "OWNER")).toBe("/dealerships");
    expect(safeReturnPath("/invoices?view=payments", "ADMIN")).toBe("/invoices?view=payments");
  });
  it("gives management a separate Security category and camera route", () => {
    for (const role of ["OWNER", "ADMIN"]) {
      const security = navForRole(role).find((section) => section.id === "security");
      expect(security?.label).toBe("Security");
      expect(security?.items.map((item) => item.href)).toEqual(["/security", "/security/doors"]);
      expect(activeNavHref("/security", role)).toBe("/security");
      expect(safeReturnPath("/security", role)).toBe("/security");
    }
    expect(breadcrumbs("/security")).toEqual([{ label: "Security" }, { label: "Camera viewing" }]);
    for (const role of ["EMPLOYEE", "BOOKKEEPER", "GUEST"]) {
      expect(hrefs(role)).not.toContain("/security");
      expect(safeReturnPath("/security", role)).toBeNull();
    }
  });
  it("unknown roles get nothing and hrefs are unique", () => {
    expect(navForRole("GUEST")).toEqual([]);
    const all = NAV_SECTIONS.flatMap((s) => s.items.map((i) => i.href));
    expect(new Set(all).size).toBe(all.length);
  });
  it("groups employees under Emissions and gives Marketing and Service & Support separate sections", () => {
    for (const role of ["OWNER", "ADMIN"]) {
      const sections = navForRole(role);
      const emissions = sections.find((s) => s.id === "emissions")!;
      const carwash = sections.find((s) => s.id === "carwash")!;
      const marketing = sections.find((s) => s.id === "marketing")!;
      const support = sections.find((s) => s.id === "support")!;
      const employees = emissions.items.find((item) => item.label === "Employees")!;
      expect(sections.some((s) => s.id === "shared-business" || s.label === "Business")).toBe(
        false,
      );
      expect(emissions.items.map((i) => i.href)).toEqual(
        expect.arrayContaining(["/certificates", "#employees-menu"]),
      );
      expect(carwash.items.map((i) => i.href)).toEqual([
        "/carwash",
        "/equipment",
        "/chemicals",
        "/maintenance",
      ]);
      expect(activeNavHref("/chemicals", role)).toBe("/chemicals");
      expect(matchRoute("/chemicals")?.section).toBe("Car Wash");
      expect(employees.menuOnly).toBe(true);
      expect(employees.children?.map((item) => item.href)).toEqual(["/employees", "/payroll"]);
      expect(marketing.label).toBe("Marketing");
      expect(marketing.items.map((item) => item.href)).toEqual([
        "/analytics",
        "/marketing",
        "/marketing/sources",
        "/marketing/analytics",
      ]);
      expect(support.items.map((item) => item.href)).toEqual(["/vendors"]);
      expect(support.items[0].label).toBe("Service & Support");
      expect(matchRoute("/analytics")?.section).toBe("Marketing");
      expect(activeNavHref("/analytics", role)).toBe("/analytics");
      expect(matchRoute("/vendors")?.section).toBe("Support");
      expect(activeNavHref("/vendors", role)).toBe("/vendors");
      expect(employees.children?.[0].label).toBe("Employee directory");
      expect(allNavItems(role).find((item) => item.href === "/employees")).toBeDefined();
      expect(allNavItems(role).find((item) => item.href === "/payroll")?.parent).toBe("/employees");
      expect(hrefs(role)).toContain("/maintenance");
      expect(hrefs(role)).not.toContain("/maintenance/plans");
      for (const path of ["/maintenance", "/maintenance/plans"]) {
        expect(matchRoute(path)).toBeDefined();
        expect(safeReturnPath(path, role)).toBe(path);
        expect(activeNavHref(path, role)).toBe("/maintenance");
      }
      expect(matchRoute("/rentals")).toBeUndefined();
      expect(safeReturnPath("/rentals", role)).toBeNull();
    }
    expect(returnTarget("/rentals/r1", null, "OWNER")).toBeNull();
  });
});

describe("route matching", () => {
  it("prefers static over id routes and longest nav match", () => {
    expect(matchRoute("/tasks/templates")?.title).toBe("Task templates");
    expect(matchRoute("/tasks/abc123")?.title).toBe("Task detail");
    expect(activeNavHref("/tasks/templates", "OWNER")).toBeUndefined();
    expect(activeNavHref("/tasks/abc", "OWNER")).toBeUndefined();
    expect(activeNavHref("/finance/reports", "ADMIN")).toBeUndefined();
    expect(activeNavHref("/maintenance/plans", "ADMIN")).toBe("/maintenance");
    expect(activeNavHref("/maintenance/t1", "ADMIN")).toBe("/maintenance");
    expect(matchRoute("/reminders/certification")).toBeUndefined();
    expect(activeNavHref("/tasksx", "OWNER")).toBeUndefined();
  });
  it("rejects odd id segments", () => {
    expect(matchRoute("/tasks/a/b")).toBeUndefined();
    expect(matchRoute("/invoices/" + "x".repeat(65))).toBeUndefined();
  });
  it("builds breadcrumbs for details", () => {
    expect(breadcrumbs("/invoices/i1")).toEqual([
      { label: "Dealerships & Billing" },
      { label: "Invoices", href: "/invoices" },
      { label: "Invoice" },
    ]);
    expect(breadcrumbs("/payroll")).toEqual([
      { label: "Emissions" },
      { label: "Employee directory", href: "/employees" },
      { label: "Payroll & commissions" },
    ]);
    expect(breadcrumbs("/analytics")).toEqual([{ label: "Marketing" }, { label: "Analytics" }]);
    expect(breadcrumbs("/vendors")).toEqual([{ label: "Support" }, { label: "Service & Support" }]);
    expect(breadcrumbs("/vendors/example-id")).toEqual([
      { label: "Support" },
      { label: "Service & Support", href: "/vendors" },
      { label: "Vendor profile" },
    ]);
  });
});

describe("return context validation", () => {
  it("accepts allowlisted relative routes with query", () => {
    expect(safeReturnPath("/tasks?filter=overdue&page=2", "ADMIN")).toBe(
      "/tasks?filter=overdue&page=2",
    );
    expect(safeReturnPath("/finance/reports?start=2025-01-01&end=2025-01-31", "ADMIN")).toBeNull();
  });
  it.each([
    "https://evil.example/tasks",
    "//evil.example/tasks",
    "/\\evil.example",
    "javascript:alert(1)",
    "/api/payroll/1/export",
    "/login",
    "/invite?token=x",
    "/tasks/../api/x",
    "/%2e%2e/api",
    "/tasks%2fabc",
    "/tasks\n",
    "/tasks#x",
    "/unknown",
    "/tasks?" + "a".repeat(600),
    "",
  ])("rejects %s", (raw) => {
    expect(safeReturnPath(raw, "OWNER")).toBeNull();
  });
  it("rejects non-strings and role-hidden routes", () => {
    expect(safeReturnPath(undefined, "OWNER")).toBeNull();
    expect(safeReturnPath(["/tasks"], "OWNER")).toBeNull();
    expect(safeReturnPath("/payroll", "EMPLOYEE")).toBeNull();
    expect(safeReturnPath("/tasks", "BOOKKEEPER")).toBeNull();
  });
  it("withReturn encodes safe origins and drops unsafe ones", () => {
    expect(withReturn("/tasks/t1", "/dashboard", "ADMIN")).toBe("/tasks/t1?from=%2Fdashboard");
    expect(withReturn("/invoices/i1", "/finance/reports?start=2025-01-01", "OWNER")).toBe(
      "/invoices/i1",
    );
    expect(withReturn("/tasks/t1", "//evil", "OWNER")).toBe("/tasks/t1");
  });
  it("returnTarget uses origin, else falls back to parent list", () => {
    expect(returnTarget("/invoices/i1", "/dealerships/d1", "ADMIN")).toEqual({
      href: "/dealerships/d1",
      label: "Back to dealership account",
    });
    expect(returnTarget("/tasks/t1", null, "ADMIN")).toEqual({
      href: "/tasks",
      label: "Back to tasks",
    });
    expect(returnTarget("/tasks/t1", "https://evil", "ADMIN")?.href).toBe("/tasks");
    expect(returnTarget("/tasks/t1", "/tasks/t1", "ADMIN")?.href).toBe("/tasks");
    expect(returnTarget("/tasks", "/dashboard", "OWNER")).toBeNull();
  });
});

describe("return context with query filters and cross-record links", () => {
  it("keeps encoded slashes and URLs inside query filter values", () => {
    expect(safeReturnPath("/dealerships?q=A%2FB", "ADMIN")).toBe("/dealerships?q=A%2FB");
    expect(safeReturnPath("/invoices?q=https%3A%2F%2Fevil.example%2Fx", "OWNER")).toBe(
      "/invoices?q=https%3A%2F%2Fevil.example%2Fx",
    );
    expect(safeReturnPath("/dealerships%2Fx?q=a", "OWNER")).toBeNull();
  });
  it("keeps a validated filtered-list origin across related records", () => {
    expect(safeReturnPath("/dealerships/d1?from=%2Fdealerships%3Fq%3DA%252FB&tab=x", "OWNER")).toBe(
      "/dealerships/d1?tab=x&from=%2Fdealerships%3Fq%3DA%252FB",
    );
  });
  it("cross-record origin survives a round trip", () => {
    const href = withReturn("/invoices/i1", "/dealerships/d1?from=%2Fdealerships", "ADMIN");
    expect(href).toBe("/invoices/i1?from=%2Fdealerships%2Fd1%3Ffrom%3D%252Fdealerships");
    const from = new URL(href, "http://x").searchParams.get("from");
    expect(returnTarget("/invoices/i1", from, "ADMIN")).toEqual({
      href: "/dealerships/d1?from=%2Fdealerships",
      label: "Back to dealership account",
    });
    const filtered = withReturn("/dealerships/d1", "/dealerships?q=A%2FB", "OWNER");
    const back = new URL(filtered, "http://x").searchParams.get("from");
    expect(returnTarget("/dealerships/d1", back, "OWNER")?.href).toBe("/dealerships?q=A%2FB");
  });
  it("does not add context to non-detail targets", () => {
    expect(withReturn("/dashboard", "/tasks", "OWNER")).toBe("/dashboard");
  });
  it("drops unsafe nested origins and bounds return chains", () => {
    expect(safeReturnPath("/dealerships/d1?from=https%3A%2F%2Fevil.example&q=x", "OWNER")).toBe(
      "/dealerships/d1?q=x",
    );
    let origin = "/dealerships?q=filtered";
    for (let index = 0; index < 7; index++)
      origin = `/dealerships/d${index}?from=${encodeURIComponent(origin)}`;
    const safe = safeReturnPath(origin, "OWNER");
    expect(safe === null || safe.length <= 512).toBe(true);
    const dealer = withReturn("/dealerships/d1", "/dealerships?q=filtered", "OWNER");
    const invoice = withReturn("/invoices/i1", dealer, "OWNER");
    const dealerReturn = new URL(invoice, "http://x").searchParams.get("from");
    const listReturn = new URL(dealerReturn!, "http://x").searchParams.get("from");
    expect(returnTarget("/dealerships/d1", listReturn, "OWNER")?.href).toBe(
      "/dealerships?q=filtered",
    );
  });
});

describe("workspaces", () => {
  const sectionIds = (ws: Parameters<typeof navForWorkspaceRole>[0], role: string) =>
    navForWorkspaceRole(ws, role).map((s) => s.id);
  it("defines three landings without remapping owner-only Performance", () => {
    expect(WORKSPACES.map((w) => [w.id, w.href])).toEqual([
      ["manager", "/dashboard"],
      ["emissions", "/emissions"],
      ["carwash", "/carwash"],
    ]);
    for (const role of ["OWNER", "ADMIN"]) {
      expect(safeReturnPath("/emissions", role)).toBe("/emissions");
      expect(activeNavHref("/emissions", role)).toBe("/emissions");
    }
    expect(safeReturnPath("/emissions", "EMPLOYEE")).toBeNull();
    expect(matchRoute("/performance")?.roles).toEqual(["OWNER"]);
  });
  it("derives the workspace from the pathname", () => {
    for (const p of [
      "/dashboard",
      "/operations",
      "/operations/schedule",
      "/notes/expenses",
      "/overview",
      "/tasks/t1",
    ])
      expect(workspaceForPath(p)).toBe("manager");
    for (const p of [
      "/emissions",
      "/performance",
      "/performance/tests/t1",
      "/performance/history",
      "/performance/settings",
      "/certificates",
      "/employees/e1",
      "/payroll/p1",
      "/payroll/reports",
      "/payroll/reports/r1/pdf",
      "/dealerships/d1",
      "/invoices/new",
      "/invoices/i1",
    ])
      expect(workspaceForPath(p)).toBe("emissions");
    for (const p of [
      "/carwash",
      "/equipment",
      "/chemicals",
      "/maintenance",
      "/maintenance/plans",
      "/maintenance/m1",
    ])
      expect(workspaceForPath(p)).toBe("carwash");
    for (const p of [
      "/inbox",
      "/security",
      "/marketing",
      "/vendors",
      "/automation",
      "/settings",
      "/reports",
      "/unknown",
      "/performance-lookalike",
      "/carwash-other",
    ])
      expect(workspaceForPath(p)).toBeNull();
  });
  it("scopes business sections per workspace and keeps shared tools everywhere", () => {
    const shared = ["communications", "security", "marketing", "support", "automation", "settings"];
    expect(sectionIds("manager", "OWNER")).toEqual(["overview", ...shared]);
    expect(sectionIds("emissions", "OWNER")).toEqual([
      "communications",
      "emissions",
      "billing",
      ...shared.slice(1),
    ]);
    expect(sectionIds("carwash", "OWNER")).toEqual([
      "communications",
      "carwash",
      ...shared.slice(1),
    ]);
    const emissions = navForWorkspaceRole("emissions", "ADMIN").flatMap((s) =>
      s.items.map((i) => i.href),
    );
    expect(emissions).not.toContain("/performance");
    expect(
      navForWorkspaceRole("emissions", "OWNER").flatMap((s) => s.items.map((i) => i.href)),
    ).toContain("/performance");
    expect(
      navForWorkspaceRole("manager", "ADMIN").flatMap((s) => s.items.map((i) => i.href)),
    ).not.toContain("/overview");
    for (const ws of ["manager", "emissions", "carwash"] as const) {
      expect(navForWorkspaceRole(ws, "EMPLOYEE")).toEqual([]);
      const items = navForWorkspaceRole(ws, "ADMIN").flatMap((s) => s.items);
      expect(items.every((i) => i.roles.includes("ADMIN"))).toBe(true);
      expect(items.map((i) => i.href)).not.toContain("/rentals");
    }
  });
});
