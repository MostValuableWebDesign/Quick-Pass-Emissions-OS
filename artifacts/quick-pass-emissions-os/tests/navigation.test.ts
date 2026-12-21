import { describe, expect, it } from "vitest";
import {
  activeNavHref,
  allNavItems,
  breadcrumbs,
  matchRoute,
  navForRole,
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
  it("keeps retired finance screens out of the sidebar and route registry", () => {
    for (const role of ["OWNER", "ADMIN"]) {
      expect(hrefs(role)).not.toContain("/finance");
      expect(hrefs(role)).not.toContain("/finance/reports");
      expect(navForRole(role).some((section) => section.id === "reports")).toBe(
        false,
      );
    }
    expect(matchRoute("/finance")).toBeUndefined();
    expect(matchRoute("/finance/reports")).toBeUndefined();
  });
  it.each([
    ["/automation", "Automated Schedules"],
    ["/automation/reminders", "Automated Schedules"],
    ["/automation/daily-email", "Daily owner email"],
  ])(
    "resolves the bookmarked %s route under Settings for owners",
    (path, title) => {
      expect(matchRoute(path)?.roles).toEqual(["OWNER"]);
      expect(breadcrumbs(path)).toEqual([
        { label: "Settings" },
        { label: title },
      ]);
      expect(activeNavHref(path, "OWNER")).toBe(
        path === "/automation/reminders" ? "/automation" : path,
      );
      expect(activeNavHref(path, "ADMIN")).toBeUndefined();
      expect(safeReturnPath(path, "ADMIN")).toBeNull();
    },
  );
  it("links a saved owner report back to Daily owner email", () => {
    const report = "/automation/daily-email/reports/report-id";
    expect(activeNavHref(report, "OWNER")).toBe("/automation/daily-email");
    expect(breadcrumbs(report)).toEqual([
      { label: "Settings" },
      { label: "Daily owner email", href: "/automation/daily-email" },
      { label: "Saved owner report" },
    ]);
  });
  it.each(["EMPLOYEE", "BOOKKEEPER"])(
    "%s has no application routes",
    (role) => {
      expect(navForRole(role)).toEqual([]);
      expect(safeReturnPath("/tasks", role)).toBeNull();
      expect(returnTarget("/tasks/t1", null, role)).toBeNull();
    },
  );
  it("removes the Team & Tasks section from the navigation for all roles", () => {
    for (const role of [
      "OWNER",
      "ADMIN",
      "MANAGER",
      "BOOKKEEPER",
      "EMPLOYEE",
    ]) {
      const sections = navForRole(role);
      expect(
        sections.some((s) => s.id === "team" || s.label === "Team & Tasks"),
      ).toBe(false);
      expect(
        sections.flatMap((s) => s.items).map((item) => item.href),
      ).not.toEqual(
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
    expect(hrefs("OWNER")).toContain("/settings/gcaf");
    expect(hrefs("ADMIN")).not.toContain("/settings/gcaf");
    expect(matchRoute("/settings/gcaf")?.title).toBe("Connect GCAF");
    expect(matchRoute("/settings/gcaf")?.roles).toEqual(["OWNER"]);
    expect(activeNavHref("/settings/gcaf", "OWNER")).toBe("/settings/gcaf");
    expect(activeNavHref("/settings/gcaf", "ADMIN")).toBe("/settings");
    expect(hrefs("OWNER")).toEqual(
      expect.arrayContaining(["/automation", "/automation/daily-email"]),
    );
    expect(hrefs("OWNER")).not.toContain("/overview");
    expect(matchRoute("/overview")?.roles).toEqual(["OWNER"]);
    expect(matchRoute("/overview")?.navHref).toBe("/dashboard");
    expect(hrefs("OWNER")).not.toContain("/reports");
    expect(hrefs("OWNER")).not.toContain("/summaries");
    expect(matchRoute("/reports")?.title).toBe("Operational reports");
    expect(matchRoute("/summaries")?.title).toBe("Archived operations reports");
    expect(matchRoute("/summaries/example-id")?.title).toBe(
      "Operations report",
    );
  });
  it("adds a management-only inbox and resolves email detail routes", () => {
    for (const role of ["OWNER", "ADMIN"])
      expect(hrefs(role)).toContain("/inbox");
    expect(hrefs("EMPLOYEE")).not.toContain("/inbox");
    expect(matchRoute("/inbox/message_123")?.title).toBe("Email");
    expect(activeNavHref("/inbox/message_123", "OWNER")).toBe("/inbox");
  });
  it("omits the retired Product roadmap tab and route", () => {
    expect(hrefs("OWNER")).not.toContain("/roadmap");
    expect(matchRoute("/roadmap")).toBeUndefined();
  });
  it("keeps Settings destinations under the Settings side-menu button", () => {
    const sections = navForRole("OWNER");
    const settings = sections.find((section) => section.id === "settings")!;
    expect(settings.label).toBe("Settings");
    expect(settings.items).toHaveLength(1);
    const settingsMenu = settings.items[0];
    expect(settingsMenu.label).toBe("Settings");
    expect(settingsMenu.menuOnly).toBe(true);
    expect(matchRoute(settingsMenu.href)).toBeUndefined();
    expect(allNavItems("OWNER").some((item) => item.menuOnly)).toBe(false);
    expect(
      settingsMenu.children?.map(({ href, label, category }) => [
        href,
        label,
        category,
      ]),
    ).toEqual([
      ["/settings", "Business settings", "Business"],
      ["/settings/gcaf", "Connect GCAF", "Emissions"],
      ["/automation", "Automated Schedules", "Automations"],
      ["/automation/daily-email", "Daily owner email", "Automations"],
      ["/settings/account", "Account", "Account & security"],
    ]);
    expect(sections.some((section) => section.id === "automation")).toBe(false);
    expect(matchRoute("/settings")?.section).toBe("Settings");
    expect(matchRoute("/settings")?.title).toBe("Business settings");
    expect(breadcrumbs("/settings")).toEqual([
      { label: "Settings" },
      { label: "Business settings" },
    ]);
    expect(sections.some((section) => section.id === "business-setup")).toBe(
      false,
    );
    expect(matchRoute("/settings/import")).toBeUndefined();
    expect(matchRoute("/settings/station-data")).toBeUndefined();
    expect(hrefs("ADMIN")).toContain("/settings/account");
    expect(hrefs("OWNER")).not.toContain("/settings/import");
    expect(hrefs("ADMIN")).not.toContain("/settings/station-data");
    expect(matchRoute("/performance/settings")).toBeUndefined();
  });
  it("keeps settings visibility scoped by role, workspace access and feature", () => {
    const links = (sections: ReturnType<typeof navForRole>) =>
      sections.find((section) => section.id === "settings")?.items[0]
        .children ?? [];
    for (const businessWide of [true, false]) {
      const manager = links(
        navForRole("ADMIN", { businessWide, certificates: false }),
      );
      expect(manager.map(({ href, category }) => [href, category])).toEqual([
        ["/settings", "Business"],
        ["/settings/account", "Account & security"],
      ]);
    }
    const owner = links(
      navForRole("OWNER", { features: { dailyOwnerEmail: false } }),
    );
    expect(
      owner
        .filter(({ category }) => category === "Automations")
        .map(({ href }) => href),
    ).toEqual(["/automation"]);
  });
  it("preserves Notifications and Events & reminders bookmarks without an active sidebar item", () => {
    for (const role of ["OWNER", "ADMIN"]) {
      for (const path of ["/notifications", "/reminders"]) {
        expect(hrefs(role)).not.toContain(path);
        expect(activeNavHref(path, role)).toBeUndefined();
        expect(safeReturnPath(path, role)).toBe(path);
      }
    }
    expect(breadcrumbs("/reminders")).toEqual([
      { label: "Communications" },
      { label: "Notifications", href: "/notifications" },
      { label: "Events & reminders" },
    ]);
  });
  it("groups dealership billing links in one shallow workspace", () => {
    const emissions = navForRole("OWNER").find(
      (section) => section.id === "emissions",
    )!;
    expect(emissions.items.map((item) => item.href)).not.toContain("/invoices");
    expect(emissions.items.map((item) => item.href)).not.toContain(
      "/dealerships",
    );
    const dealers = navForRole("OWNER").find(
      (section) => section.label === "Dealerships & Billing",
    )!;
    expect(dealers.items.map((item) => item.href)).toEqual([
      "/dealerships",
      "/invoices",
      "/invoices/collections",
      "/invoices?view=payments",
    ]);
    expect(dealers.items[0].label).toBe("Dealerships");
    expect(dealers.items.every((item) => !item.children)).toBe(true);
    expect(matchRoute("/invoices/new")?.title).toBe("New invoice");
    expect(matchRoute("/invoices/collections/policy")?.title).toBe(
      "Collections policy",
    );
    expect(activeNavHref("/invoices", "OWNER", "view=payments&q=test")).toBe(
      "/invoices?view=payments",
    );
    expect(activeNavHref("/invoices", "OWNER")).toBe("/invoices");
    expect(activeNavHref("/dealerships", "OWNER")).toBe("/dealerships");
    expect(safeReturnPath("/invoices?view=payments", "ADMIN")).toBe(
      "/invoices?view=payments",
    );
  });
  it("gives management a separate Security category and camera route", () => {
    for (const role of ["OWNER", "ADMIN"]) {
      const security = navForRole(role).find(
        (section) => section.id === "security",
      );
      expect(security?.label).toBe("Security");
      expect(security?.items.map((item) => item.href)).toEqual([
        "/security",
        "/security/doors",
      ]);
      expect(activeNavHref("/security", role)).toBe("/security");
      expect(safeReturnPath("/security", role)).toBe("/security");
    }
    expect(breadcrumbs("/security")).toEqual([
      { label: "Security" },
      { label: "Camera viewing" },
    ]);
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
      const service = sections.find((s) => s.id === "service")!;
      const marketing = sections.find((s) => s.id === "marketing")!;
      const support = sections.find((s) => s.id === "support")!;
      const employees = emissions.items.find(
        (item) => item.label === "Employees",
      )!;
      expect(
        sections.some(
          (s) => s.id === "shared-business" || s.label === "Business",
        ),
      ).toBe(false);
      expect(emissions.items.map((i) => i.href)).toEqual(
        expect.arrayContaining([
          "/certificates",
          "/certification-renewals",
          "#employees-menu",
        ]),
      );
      expect(matchRoute("/certification-renewals")?.roles).toEqual([
        "OWNER",
        "ADMIN",
      ]);
      expect(activeNavHref("/certification-renewals", role)).toBe(
        "/certification-renewals",
      );
      expect(service.items.map((i) => i.href)).toEqual([
        "/equipment",
        "/maintenance",
      ]);
      expect(
        sections.some((s) => s.id === "carwash" || s.label === "Car Wash"),
      ).toBe(false);
      expect(matchRoute("/chemicals")).toBeUndefined();
      expect(employees.menuOnly).toBe(true);
      expect(employees.children?.map((item) => item.href)).toEqual([
        "/employees",
        "/payroll",
      ]);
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
      expect(
        allNavItems(role).find((item) => item.href === "/employees"),
      ).toBeDefined();
      expect(
        allNavItems(role).find((item) => item.href === "/payroll")?.parent,
      ).toBe("/employees");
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
    expect(matchRoute("/tasks/templates")?.title).toBe("Tasks");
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
    expect(breadcrumbs("/analytics")).toEqual([
      { label: "Marketing" },
      { label: "Analytics" },
    ]);
    expect(breadcrumbs("/vendors")).toEqual([
      { label: "Support" },
      { label: "Service & Support" },
    ]);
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
    expect(
      safeReturnPath(
        "/finance/reports?start=2025-01-01&end=2025-01-31",
        "ADMIN",
      ),
    ).toBeNull();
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
    expect(withReturn("/tasks/t1", "/dashboard", "ADMIN")).toBe(
      "/tasks/t1?from=%2Fdashboard",
    );
    expect(
      withReturn("/invoices/i1", "/finance/reports?start=2025-01-01", "OWNER"),
    ).toBe("/invoices/i1");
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
    expect(returnTarget("/tasks/t1", "https://evil", "ADMIN")?.href).toBe(
      "/tasks",
    );
    expect(returnTarget("/tasks/t1", "/tasks/t1", "ADMIN")?.href).toBe(
      "/tasks",
    );
    expect(returnTarget("/tasks", "/dashboard", "OWNER")).toBeNull();
  });
});

describe("return context with query filters and cross-record links", () => {
  it("keeps encoded slashes and URLs inside query filter values", () => {
    expect(safeReturnPath("/dealerships?q=A%2FB", "ADMIN")).toBe(
      "/dealerships?q=A%2FB",
    );
    expect(
      safeReturnPath("/invoices?q=https%3A%2F%2Fevil.example%2Fx", "OWNER"),
    ).toBe("/invoices?q=https%3A%2F%2Fevil.example%2Fx");
    expect(safeReturnPath("/dealerships%2Fx?q=a", "OWNER")).toBeNull();
  });
  it("keeps a validated filtered-list origin across related records", () => {
    expect(
      safeReturnPath(
        "/dealerships/d1?from=%2Fdealerships%3Fq%3DA%252FB&tab=x",
        "OWNER",
      ),
    ).toBe("/dealerships/d1?tab=x&from=%2Fdealerships%3Fq%3DA%252FB");
  });
  it("cross-record origin survives a round trip", () => {
    const href = withReturn(
      "/invoices/i1",
      "/dealerships/d1?from=%2Fdealerships",
      "ADMIN",
    );
    expect(href).toBe(
      "/invoices/i1?from=%2Fdealerships%2Fd1%3Ffrom%3D%252Fdealerships",
    );
    const from = new URL(href, "http://x").searchParams.get("from");
    expect(returnTarget("/invoices/i1", from, "ADMIN")).toEqual({
      href: "/dealerships/d1?from=%2Fdealerships",
      label: "Back to dealership account",
    });
    const filtered = withReturn(
      "/dealerships/d1",
      "/dealerships?q=A%2FB",
      "OWNER",
    );
    const back = new URL(filtered, "http://x").searchParams.get("from");
    expect(returnTarget("/dealerships/d1", back, "OWNER")?.href).toBe(
      "/dealerships?q=A%2FB",
    );
  });
  it("does not add context to non-detail targets", () => {
    expect(withReturn("/dashboard", "/tasks", "OWNER")).toBe("/dashboard");
  });
  it("drops unsafe nested origins and bounds return chains", () => {
    expect(
      safeReturnPath(
        "/dealerships/d1?from=https%3A%2F%2Fevil.example&q=x",
        "OWNER",
      ),
    ).toBe("/dealerships/d1?q=x");
    let origin = "/dealerships?q=filtered";
    for (let index = 0; index < 7; index++)
      origin = `/dealerships/d${index}?from=${encodeURIComponent(origin)}`;
    const safe = safeReturnPath(origin, "OWNER");
    expect(safe === null || safe.length <= 512).toBe(true);
    const dealer = withReturn(
      "/dealerships/d1",
      "/dealerships?q=filtered",
      "OWNER",
    );
    const invoice = withReturn("/invoices/i1", dealer, "OWNER");
    const dealerReturn = new URL(invoice, "http://x").searchParams.get("from");
    const listReturn = new URL(dealerReturn!, "http://x").searchParams.get(
      "from",
    );
    expect(returnTarget("/dealerships/d1", listReturn, "OWNER")?.href).toBe(
      "/dealerships?q=filtered",
    );
  });
});

describe("emissions-only navigation", () => {
  it("retains emissions URLs without remapping owner-only Performance", () => {
    for (const role of ["OWNER", "ADMIN"]) {
      expect(safeReturnPath("/emissions", role)).toBe("/emissions");
      expect(activeNavHref("/emissions", role)).toBe("/emissions");
    }
    expect(safeReturnPath("/emissions", "EMPLOYEE")).toBeNull();
    expect(matchRoute("/performance")?.roles).toEqual(["OWNER"]);
  });
  it("shows one complete role-filtered navigation without retired wash destinations", () => {
    for (const role of ["OWNER", "ADMIN"]) {
      const items = allNavItems(role).map((item) => item.href);
      for (const href of [
        "/dashboard",
        "/emissions",
        "/certificates",
        "/employees",
        "/payroll",
        "/invoices",
        "/equipment",
        "/maintenance",
      ])
        expect(items).toContain(href);
      for (const href of ["/carwash", "/chemicals", "/rentals"])
        expect(items).not.toContain(href);
    }
    expect(allNavItems("ADMIN").map((item) => item.href)).not.toContain(
      "/performance",
    );
    expect(allNavItems("OWNER").map((item) => item.href)).toContain(
      "/performance",
    );
    expect(navForRole("EMPLOYEE")).toEqual([]);
  });
});
