/**
 * Pure navigation model: menu definition, route registry, active matching and
 * safe return-context helpers. Visibility here is presentation only; every
 * route remains authorized on the server.
 */
export type NavRole = "OWNER" | "ADMIN";

export const ALL: readonly NavRole[] = ["OWNER", "ADMIN"];
export const MANAGERS: readonly NavRole[] = ["OWNER", "ADMIN"];
export const OPERATORS: readonly NavRole[] = ["OWNER", "ADMIN"];
export const FINANCE: readonly NavRole[] = ["OWNER", "ADMIN"];
export const OWNER_ONLY: readonly NavRole[] = ["OWNER"];

export type IconKey =
  | "dashboard"
  | "gauge"
  | "reminder"
  | "bell"
  | "tasks"
  | "calendar"
  | "template"
  | "users"
  | "wallet"
  | "package"
  | "flask"
  | "car"
  | "wrench"
  | "calendarCheck"
  | "cog"
  | "truck"
  | "building"
  | "receipt"
  | "key"
  | "ledger"
  | "chart"
  | "fileChart"
  | "fileCheck"
  | "archive"
  | "settings"
  | "camera"
  | "shield"
  | "mail"
  | "map";

export type NavItem = {
  href: string;
  label: string;
  icon: IconKey;
  roles: readonly NavRole[];
  parent?: string;
  category?: string;
  matchQuery?: Record<string, string>;
  menuOnly?: boolean;
  children?: NavItem[];
};
export type NavSection = { id: string; label: string; items: NavItem[] };

export const NAV_SECTIONS: NavSection[] = [
  {
    id: "overview",
    label: "Overview",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: "dashboard", roles: ALL },
      {
        href: "/emissions/georgia-weekly-brief",
        label: "Georgia Weekly Brief",
        icon: "fileCheck",
        roles: MANAGERS,
      },
      {
        href: "/operations",
        label: "Operations manager",
        icon: "tasks",
        roles: MANAGERS,
      },
      {
        href: "/notes",
        label: "Notes & Tasks",
        icon: "ledger",
        roles: MANAGERS,
      },
    ],
  },
  {
    id: "communications",
    label: "Communications",
    items: [{ href: "/inbox", label: "Inbox", icon: "mail", roles: FINANCE }],
  },
  {
    id: "emissions",
    label: "Emissions",
    items: [
      {
        href: "/emissions",
        label: "Emissions overview",
        icon: "gauge",
        roles: MANAGERS,
      },
      {
        href: "/performance",
        label: "Performance",
        icon: "chart",
        roles: OWNER_ONLY,
      },
      {
        href: "/certificates",
        label: "Certificates",
        icon: "package",
        roles: FINANCE,
      },
      {
        href: "/certification-renewals",
        label: "Certification & Renewals",
        icon: "shield",
        roles: MANAGERS,
      },
      {
        href: "#employees-menu",
        label: "Employees",
        icon: "users",
        roles: MANAGERS,
        menuOnly: true,
        children: [
          {
            href: "/employees",
            label: "Employee directory",
            icon: "users",
            roles: MANAGERS,
            category: "Team",
          },
          {
            href: "/payroll",
            label: "Payroll & commissions",
            icon: "wallet",
            roles: FINANCE,
            category: "Compensation",
            parent: "/employees",
          },
        ],
      },
    ],
  },
  {
    id: "billing",
    label: "Dealerships & Billing",
    items: [
      {
        href: "/dealerships",
        label: "Dealerships",
        icon: "building",
        roles: FINANCE,
      },
      { href: "/invoices", label: "Invoices", icon: "receipt", roles: FINANCE },
      {
        href: "/invoices/collections",
        label: "Collections",
        icon: "receipt",
        roles: FINANCE,
      },
      {
        href: "/invoices?view=payments",
        label: "Payments",
        icon: "wallet",
        roles: FINANCE,
        matchQuery: { view: "payments" },
      },
    ],
  },
  {
    id: "service",
    label: "Station service",
    items: [
      { href: "/equipment", label: "Equipment", icon: "cog", roles: MANAGERS },
      {
        href: "/maintenance",
        label: "Maintenance",
        icon: "wrench",
        roles: OPERATORS,
      },
    ],
  },
  {
    id: "security",
    label: "Security",
    items: [
      {
        href: "/security",
        label: "Camera viewing",
        icon: "camera",
        roles: MANAGERS,
      },
      {
        href: "/security/doors",
        label: "Door access",
        icon: "key",
        roles: MANAGERS,
      },
    ],
  },
  {
    id: "marketing",
    label: "Marketing",
    items: [
      {
        href: "/analytics",
        label: "Analytics",
        icon: "chart",
        roles: MANAGERS,
      },
      {
        href: "/marketing",
        label: "Results & campaigns",
        icon: "chart",
        roles: MANAGERS,
      },
      {
        href: "/marketing/sources",
        label: "Customer sources",
        icon: "users",
        roles: MANAGERS,
      },
      {
        href: "/marketing/analytics",
        label: "Google Business",
        icon: "fileChart",
        roles: MANAGERS,
      },
    ],
  },
  {
    id: "support",
    label: "Support",
    items: [
      {
        href: "/vendors",
        label: "Service & Support",
        icon: "truck",
        roles: OPERATORS,
      },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    items: [
      {
        href: "#settings-menu",
        label: "Settings",
        icon: "settings",
        roles: ALL,
        menuOnly: true,
        children: [
          {
            href: "/settings",
            label: "Business settings",
            icon: "settings",
            roles: MANAGERS,
            category: "Business",
          },
          {
            href: "/settings/gcaf",
            label: "Connect GCAF",
            icon: "gauge",
            roles: OWNER_ONLY,
            category: "Emissions",
          },
          {
            href: "/automation",
            label: "Automated Schedules",
            icon: "calendar",
            roles: OWNER_ONLY,
            category: "Automations",
          },
          {
            href: "/automation/daily-email",
            label: "Daily owner email",
            icon: "bell",
            roles: OWNER_ONLY,
            category: "Automations",
          },
          {
            href: "/settings/account",
            label: "Account",
            icon: "shield",
            roles: MANAGERS,
            category: "Account & security",
          },
        ],
      },
    ],
  },
];

function isRole(role: string): role is NavRole {
  return (ALL as readonly string[]).includes(role);
}

/** Areas that need the Manager business-wide grant (enforced on the server; hidden here). */
export const BUSINESS_WIDE_PREFIXES = [
  "/payroll",
  "/dealerships",
  "/invoices",
  "/finance",
  "/marketing",
] as const;
export function isBusinessWidePath(href: string) {
  const path = href.split("?")[0];
  return BUSINESS_WIDE_PREFIXES.some(
    (p) => path === p || path.startsWith(`${p}/`),
  );
}

/** Areas that follow the certificate station (enforced on the server; hidden here). */
export function isCertificatePath(href: string) {
  const path = href.split("?")[0];
  return path === "/certificates" || path.startsWith("/certificates/");
}

/** Sections filtered for a role; empty sections are dropped. Same output for desktop and mobile. */
export function navForRole(
  role: string,
  options: {
    businessWide?: boolean;
    certificates?: boolean;
    features?: {
      employeeManagement?: boolean;
      payrollTracking?: boolean;
      dealershipBilling?: boolean;
      cameraViewing?: boolean;
      doorAccess?: boolean;
      marketing?: boolean;
      inbox?: boolean;
      dailyOwnerEmail?: boolean;
    };
  } = {},
): NavSection[] {
  if (!isRole(role)) return [];
  const hideBusinessWide = options.businessWide === false;
  const hideCertificates = options.certificates === false;
  const filterItem = (item: NavItem, parent?: string): NavItem | null => {
    if (!item.roles.includes(role)) return null;
    if (hideBusinessWide && isBusinessWidePath(item.href)) return null;
    if (hideCertificates && isCertificatePath(item.href)) return null;
    if (
      options.features?.employeeManagement === false &&
      item.href === "/employees"
    )
      return null;
    if (options.features?.payrollTracking === false && item.href === "/payroll")
      return null;
    if (
      options.features?.dealershipBilling === false &&
      item.href.startsWith("/dealerships")
    )
      return null;
    if (
      options.features?.dealershipBilling === false &&
      item.href.startsWith("/invoices")
    )
      return null;
    if (options.features?.cameraViewing === false && item.href === "/security")
      return null;
    if (
      options.features?.doorAccess === false &&
      item.href === "/security/doors"
    )
      return null;
    if (
      options.features?.marketing === false &&
      (item.href === "/analytics" || item.href.startsWith("/marketing"))
    )
      return null;
    if (options.features?.inbox === false && item.href.startsWith("/inbox"))
      return null;
    if (
      options.features?.dailyOwnerEmail === false &&
      item.href === "/automation/daily-email"
    )
      return null;
    const children = item.children
      ?.map((child) => filterItem(child, item.menuOnly ? undefined : item.href))
      .filter((child): child is NavItem => !!child);
    if (item.menuOnly && item.href === "#employees-menu" && !children?.length)
      return null;
    return {
      ...item,
      ...(parent ? { parent } : {}),
      ...(item.children ? { children } : {}),
    };
  };
  return NAV_SECTIONS.map((s) => ({
    ...s,
    items: s.items
      .map((item) => filterItem(item))
      .filter((item): item is NavItem => !!item),
  }))
    .map((s) => ({
      ...s,
      // A menu whose every child was hidden is dropped too.
      items:
        hideBusinessWide || hideCertificates || !!options.features
          ? s.items.filter(
              (item) => !item.menuOnly || (item.children?.length ?? 0) > 0,
            )
          : s.items,
    }))
    .filter((s) => s.items.length > 0);
}

/** Flatten the role-filtered tree for route checks and tests. */
export function allNavItems(role: string): NavItem[] {
  const flatten = (items: NavItem[]): NavItem[] =>
    items.flatMap((item) => [
      ...(item.menuOnly ? [] : [item]),
      ...flatten(item.children ?? []),
    ]);
  return flatten(navForRole(role).flatMap((section) => section.items));
}

export type RouteDef = {
  /** Path pattern; `:id` matches one opaque record id segment. */
  pattern: string;
  title: string;
  section: string;
  /** Primary nav entry that is active for this route. */
  navHref: string;
  /** Parent list route for detail pages (fallback return target). */
  parent?: string;
  roles: readonly NavRole[];
};

const navDefs: RouteDef[] = (() => {
  const seen = new Set<string>();
  return NAV_SECTIONS.flatMap((section) =>
    section.items.flatMap((item) => [
      ...(!item.menuOnly
        ? [{ item, parent: item.parent, section: section.label }]
        : []),
      ...(item.children ?? []).map((child) => ({
        item: child,
        parent: item.menuOnly ? undefined : item.href,
        section: section.label,
      })),
    ]),
  )
    .filter(({ item }) => {
      const pattern = item.href.split("?")[0];
      if (seen.has(pattern)) return false;
      seen.add(pattern);
      return true;
    })
    .map(({ item, parent, section }) => ({
      pattern: item.href.split("?")[0],
      title: item.label,
      section,
      navHref: item.href,
      parent: item.parent ?? parent,
      roles: item.roles,
    }));
})();

// Keep these routes resolvable for existing deep links and notifications,
// without exposing them as sidebar navigation entries.
const detachedNavDefs: RouteDef[] = [
  {
    pattern: "/automation/reminders",
    title: "Automated Schedules",
    section: "Settings",
    navHref: "/automation",
    roles: OWNER_ONLY,
  },
  {
    pattern: "/notifications",
    title: "Notifications",
    section: "Communications",
    navHref: "/notifications",
    roles: ALL,
  },
  {
    pattern: "/reminders",
    title: "Events & reminders",
    section: "Communications",
    navHref: "/reminders",
    parent: "/notifications",
    roles: ALL,
  },
  {
    pattern: "/overview",
    title: "Owner exceptions",
    section: "Overview",
    navHref: "/dashboard",
    roles: OWNER_ONLY,
  },
  {
    pattern: "/reports",
    title: "Operational reports",
    section: "Reports",
    navHref: "/reports",
    roles: FINANCE,
  },
  {
    pattern: "/summaries",
    title: "Archived operations reports",
    section: "Reports",
    navHref: "/summaries",
    roles: OWNER_ONLY,
  },
  {
    pattern: "/maintenance/plans",
    title: "Preventative schedules",
    section: "Station service",
    navHref: "/maintenance",
    parent: "/maintenance",
    roles: MANAGERS,
  },
  {
    pattern: "/operations",
    title: "Operations manager",
    section: "Operations",
    navHref: "/operations",
    roles: MANAGERS,
  },
  {
    pattern: "/operations/schedule",
    title: "My weekly schedule",
    section: "Operations",
    navHref: "/operations",
    roles: MANAGERS,
  },
  {
    pattern: "/operations/supplies",
    title: "Weekly supplies",
    section: "Operations",
    navHref: "/operations",
    roles: MANAGERS,
  },
  {
    pattern: "/operations/registers",
    title: "Payment & deposit evidence",
    section: "Operations",
    navHref: "/operations",
    roles: MANAGERS,
  },
  {
    pattern: "/tasks",
    title: "Tasks",
    section: "Operations",
    navHref: "/tasks",
    roles: OPERATORS,
  },
  {
    pattern: "/schedule",
    title: "Schedule",
    section: "Operations",
    navHref: "/schedule",
    roles: OPERATORS,
  },
  {
    pattern: "/tasks/templates",
    title: "Task templates",
    section: "Operations",
    navHref: "/tasks/templates",
    roles: MANAGERS,
  },
];

function detail(
  pattern: string,
  title: string,
  parent: string,
  roles: readonly NavRole[],
): RouteDef {
  // Detail routes may remain directly reachable after their parent link has
  // been removed from the sidebar. Keep matching/breadcrumb metadata valid.
  const p = [...navDefs, ...detachedNavDefs].find((d) => d.pattern === parent);
  return {
    pattern,
    title,
    section: p?.section ?? "Records",
    navHref: parent,
    parent,
    roles,
  };
}

export const ROUTES: RouteDef[] = [
  ...navDefs,
  ...detachedNavDefs,
  detail("/notes/expenses", "Expenses", "/notes", MANAGERS),
  detail("/tasks/:id", "Task detail", "/tasks", OPERATORS),
  detail("/employees/:id", "Employee profile", "/employees", MANAGERS),
  detail("/payroll/:id", "Payroll period", "/payroll", FINANCE),
  detail("/maintenance/:id", "Maintenance ticket", "/maintenance", OPERATORS),
  detail("/vendors/:id", "Vendor profile", "/vendors", OPERATORS),
  detail("/dealerships/:id", "Dealership account", "/dealerships", FINANCE),
  detail("/invoices/new", "New invoice", "/invoices", FINANCE),
  detail(
    "/invoices/collections/policy",
    "Collections policy",
    "/invoices/collections",
    FINANCE,
  ),
  detail(
    "/invoices/collections/:id",
    "Collections account",
    "/invoices/collections",
    FINANCE,
  ),
  detail("/invoices/:id", "Invoice", "/invoices", FINANCE),
  detail("/inbox/:id", "Email", "/inbox", FINANCE),
  detail("/summaries/:id", "Operations report", "/summaries", OWNER_ONLY),
  detail(
    "/automation/daily-email/reports/:id",
    "Saved owner report",
    "/automation/daily-email",
    OWNER_ONLY,
  ),
  detail("/marketing/campaigns/:id", "Campaign", "/marketing", MANAGERS),
  detail(
    "/performance/tests/:id",
    "Station test evidence",
    "/performance",
    OWNER_ONLY,
  ),
  detail(
    "/emissions/georgia-weekly-brief/status",
    "Weekly brief status",
    "/emissions/georgia-weekly-brief",
    MANAGERS,
  ),
];

const ID_SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;

function segments(path: string) {
  return path.split("/").filter(Boolean);
}

/** Resolve a pathname to its route definition. Static routes win over `:id` patterns. */
export function matchRoute(pathname: string): RouteDef | undefined {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const exact = ROUTES.find((r) => r.pattern === clean);
  if (exact) return exact;
  const segs = segments(clean);
  return ROUTES.find((r) => {
    const ps = segments(r.pattern);
    if (!r.pattern.includes(":") || ps.length !== segs.length) return false;
    return ps.every((p, i) =>
      p === ":id" ? ID_SEGMENT.test(segs[i]) : p === segs[i],
    );
  });
}

/**
 * The single nav href to mark current: the route's own nav entry if visible,
 * otherwise the longest visible nav href that prefixes the path on a segment boundary.
 */
export function activeNavHref(
  pathname: string,
  role: string,
  search = "",
): string | undefined {
  const query = new URLSearchParams(
    search.startsWith("?") ? search.slice(1) : search,
  );
  const items = allNavItems(role);
  const queryMatch = items.find((item) => {
    if (!item.matchQuery) return false;
    if (item.href.split("?")[0] !== pathname) return false;
    return Object.entries(item.matchQuery).every(
      ([key, value]) => query.get(key) === value,
    );
  });
  const exact =
    queryMatch ??
    items.find(
      (item) => !item.matchQuery && item.href.split("?")[0] === pathname,
    );
  if (exact) return exact.href;
  const visible = items.map((item) => item.href);
  const route = matchRoute(pathname);
  if (route && visible.includes(route.navHref)) return route.navHref;
  let best: string | undefined;
  for (const href of visible) {
    const base = href.split("?")[0];
    if (pathname === base || pathname.startsWith(base + "/")) {
      if (!best || base.length > best.split("?")[0].length) best = href;
    }
  }
  return best;
}

export type Crumb = { label: string; href?: string };

/** Breadcrumb trail: section, then list page link for details, then current title (no href). */
export function breadcrumbs(pathname: string): Crumb[] {
  const route = matchRoute(pathname);
  if (!route) return [{ label: "Workspace" }, { label: "Operations" }];
  const trail: Crumb[] = [{ label: route.section }];
  if (route.parent) {
    const parent = matchRoute(route.parent);
    if (parent) trail.push({ label: parent.title, href: parent.pattern });
  }
  trail.push({ label: route.title });
  return trail;
}

const MAX_RETURN_LENGTH = 512;
const BLOCKED_PREFIXES = ["/api", "/login", "/invite", "/_next"];

/**
 * Validate an untrusted return destination. Returns a same-origin relative
 * path+query that maps to a registered, role-visible app route, else null.
 */
export function safeReturnPath(
  raw: unknown,
  role: string,
  depth = 0,
): string | null {
  if (
    typeof raw !== "string" ||
    raw.length === 0 ||
    raw.length > MAX_RETURN_LENGTH
  )
    return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  // Reject backslashes, control characters/whitespace and any encoded separators or dots.
  if (/[\\\s\u0000-\u001f\u007f]/.test(raw)) return null;
  const rawPath = raw.split("?")[0];
  // Encoded dots/separators are only dangerous in the path; query filter values may contain them.
  if (/%(2e|2f|5c|00|09|0a|0d)/i.test(rawPath)) return null;
  if (raw.includes("#")) return null;
  let url: URL;
  try {
    url = new URL(raw, "http://quickpass.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "http://quickpass.invalid") return null;
  const path = url.pathname;
  if (segments(rawPath).some((s) => s === "." || s === "..")) return null;
  if (BLOCKED_PREFIXES.some((p) => path === p || path.startsWith(p + "/")))
    return null;
  const route = matchRoute(path);
  if (!route || !isRole(role) || !route.roles.includes(role)) return null;
  // Keep a bounded, recursively validated record → record → filtered-list origin.
  // Deeper or unsafe context is stripped instead of allowing unbounded URL growth.
  const nested = url.searchParams.get("from");
  url.searchParams.delete("from");
  if (nested && depth < 2) {
    const safeNested = safeReturnPath(nested, role, depth + 1);
    if (safeNested && safeNested.split("?")[0] !== path)
      url.searchParams.set("from", safeNested);
  }
  const qs = url.searchParams.toString();
  return qs ? `${path}?${qs}` : path;
}

/** Append a validated origin (`from`) to a record href. Unsafe origins are dropped. */
export function withReturn(href: string, from: string, role: string): string {
  const target = matchRoute(href.split(/[?#]/)[0]);
  if (!target?.parent) return href; // only record-detail routes carry return context
  const safe = safeReturnPath(from, role);
  if (!safe || safe === href.split("#")[0]) return href;
  const hashAt = href.indexOf("#");
  const base = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const hash = hashAt >= 0 ? href.slice(hashAt) : "";
  const url = new URL(base, "http://quickpass.invalid");
  url.searchParams.set("from", safe);
  return `${url.pathname}?${url.searchParams.toString()}${hash}`;
}

export type ReturnTarget = { href: string; label: string };

/**
 * Context-aware return link for detail pages. Uses validated `from` when it
 * differs from the current page; otherwise falls back to the parent list.
 */
export function returnTarget(
  pathname: string,
  from: string | null | undefined,
  role: string,
): ReturnTarget | null {
  const route = matchRoute(pathname);
  if (!route?.parent) return null;
  const safe = safeReturnPath(from, role);
  if (safe && safe.split("?")[0] !== pathname) {
    const origin = matchRoute(safe.split("?")[0])!;
    return { href: safe, label: `Back to ${origin.title.toLowerCase()}` };
  }
  const parent = matchRoute(route.parent)!;
  if (!isRole(role) || !parent.roles.includes(role)) return null;
  return {
    href: parent.pattern,
    label: `Back to ${parent.title.toLowerCase()}`,
  };
}
