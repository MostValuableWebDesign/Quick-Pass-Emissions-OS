import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("better-auth/react", () => ({ createAuthClient: () => ({ signOut: vi.fn() }) }));
vi.mock("@/app/actions", () => ({
  createManagerAccount: vi.fn(),
  issueManagerAccountInvite: vi.fn(),
  setManagerAccountActive: vi.fn(),
}));

import { Shell } from "@/components/shell";
import { ManagementAccounts } from "@/components/management-accounts";

const workspace = {
  businessName: "Quick Pass",
  activeStationId: "station-a",
  stations: [{ id: "station-a", name: "Quick Pass" }],
};

describe("account navigation and controls", () => {
  it("shows only a clickable account icon instead of name, role, timezone and theme controls", () => {
    const props = { role: "OWNER", children: "Dashboard", workspace };
    const html = renderToStaticMarkup(createElement(Shell, props));
    const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
    expect(header).toContain('href="/settings/account"');
    expect(header).toContain('aria-label="Open account settings"');
    expect(header).not.toContain("Eastern time");
    expect(header).not.toContain("Toggle theme");
    expect(header).not.toContain("user-label");
  });

  it("removes the secondary workspace identity pane while retaining the accessible logo", () => {
    const props = {
      role: "OWNER",
      children: "Dashboard",
      workspace,
      brand: { name: "Quick Pass Emissions", wordmark: false },
    };
    const html = renderToStaticMarkup(createElement(Shell, props));
    const sidebar = html.slice(html.indexOf("<aside"), html.indexOf("</aside>"));
    expect(sidebar).toContain('aria-label="Quick Pass Emissions dashboard"');
    expect(sidebar).toContain('class="brand-logo"');
    expect(sidebar).not.toContain("Tag renewal");
    expect(sidebar).not.toContain("workspace-dot");
  });

  it("renders Settings as a button and groups its destinations by purpose", () => {
    const props = { role: "OWNER", children: "Dashboard", workspace };
    const html = renderToStaticMarkup(createElement(Shell, props));
    const settingsSection = html.indexOf('data-nav-section="settings"');
    const businessSettingsLink = html.indexOf('href="/settings"');
    expect(settingsSection).toBeGreaterThan(-1);
    expect(businessSettingsLink).toBeGreaterThan(-1);
    expect(businessSettingsLink).toBeGreaterThan(settingsSection);
    expect(html).toContain('id="nav-settings">SETTINGS</p>');
    expect(html).toContain("Business settings");
    expect(html).toContain('class="nav-link nav-menu-trigger"');
    expect(html).toContain('aria-controls="nav-submenu-settings-#settings-menu"');
    expect(html).toContain('class="nav-submenu-caption">Business</p>');
    expect(html).toContain('class="nav-submenu-caption">Automations</p>');
    expect(html).not.toContain('data-nav-section="automation"');
    expect(html).toContain("Account &amp; security");
  });

  it("keeps add user collapsed behind a button and protects the current owner's account", () => {
    const html = renderToStaticMarkup(
      createElement(ManagementAccounts, {
        currentUserId: "owner",
        stations: workspace.stations,
        accounts: [
          {
            user: {
              id: "owner",
              name: "Example Owner",
              email: "owner@example.test",
              phone: "",
              role: "OWNER",
              active: true,
              employee: null,
              allStations: true,
              businessWideAccess: true,
              stationAccess: [],
              accounts: [{ id: "credential" }],
            },
          },
        ],
      }),
    );
    expect(html).toContain("<details");
    expect(html).toContain("Add user");
    expect(html).not.toContain("<details open");
    expect(html).toContain("Protected");
    expect(html).not.toContain(">Deactivate<");
    expect(html).toContain('name="role"');
    expect(html).toContain("Manager — business access");
    expect(html).toContain("Owner — full owner privileges");
  });
});
