import { expect, test } from "@playwright/test";
import { login } from "./workflow-helpers";

const settingsLinks = [
  { path: "/settings", name: "Business settings", ownerOnly: false },
  { path: "/settings/gcaf", name: "Connect GCAF", ownerOnly: true },
  { path: "/automation", name: "Automated Schedules", ownerOnly: true },
  {
    path: "/automation/daily-email",
    name: "Daily owner email",
    ownerOnly: true,
  },
  { path: "/settings/account", name: "Account", ownerOnly: false },
];

for (const mobile of [false, true]) {
  test(`Settings and the notification bell work for owners and managers on ${mobile ? "mobile" : "desktop"}`, async ({
    page,
  }) => {
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    const trigger = nav.getByRole("button", { name: "Settings", exact: true });
    const settingsMenu = mobile
      ? nav.locator('[data-nav-root="#settings-menu"] .nav-submenu')
      : page.getByRole("region", { name: "Settings pages" });
    const heading = (name: string) => page.getByRole("heading", { name, exact: true, level: 1 });
    const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
    const bell = page.getByRole("link", { name: /^(?:\d+ unread notifications|notifications)$/i });

    async function openSettings() {
      const openDrawer = page.getByRole("button", { name: "Open navigation menu" });
      if (mobile && (await openDrawer.isVisible())) await openDrawer.click();
      await expect(trigger).toHaveCount(1);
      if (mobile) {
        if ((await trigger.getAttribute("aria-expanded")) === "false") await trigger.click();
      } else {
        await trigger.hover();
      }
      await expect(settingsMenu).toBeVisible();
    }

    for (const role of ["owner", "manager"]) {
      await test.step(role, async () => {
        await login(page, `${role}@example.test`);
        await openSettings();
        await expect(nav.getByText("Automation settings", { exact: true })).toHaveCount(0);
        await expect(settingsMenu.locator(".nav-submenu-caption")).toHaveText(
          role === "owner"
            ? ["Business", "Emissions", "Automations", "Account & security"]
            : ["Business", "Account & security"],
        );
        const allowed = settingsLinks.filter((link) => !link.ownerOnly || role === "owner");
        await expect(settingsMenu.getByRole("link")).toHaveText(allowed.map((link) => link.name));

        for (const link of allowed) {
          await openSettings();
          const target = settingsMenu.getByRole("link", { name: link.name, exact: true });
          await expect(target).toHaveAttribute("href", link.path);
          await target.click();
          await expect(heading(link.name)).toBeVisible();
          if (link.path === "/automation") {
            await page.getByRole("link", { name: "Preview report & view history" }).click();
            await expect(page).toHaveURL(/\/automation\/daily-email$/);
            await expect(heading("Daily owner email")).toBeVisible();
          }
        }

        for (const link of settingsLinks.filter((link) => link.ownerOnly)) {
          await page.goto(link.path);
          if (role === "owner") {
            await expect(heading(link.name)).toBeVisible();
            await expect(breadcrumb.getByText("Settings", { exact: true })).toBeAttached();
            await openSettings();
            await expect(trigger).toHaveClass(/\bnav-parent-active\b/);
            await expect(
              settingsMenu.getByRole("link", { name: link.name, exact: true }),
            ).toHaveAttribute("aria-current", "page");
          } else {
            await expect(page).toHaveURL(/\/dashboard$/);
          }
        }

        await page.goto("/automation/reminders");
        if (role === "owner") {
          await expect(page).toHaveURL(/\/automation\/reminders$/);
          await expect(heading("Automated Schedules")).toBeVisible();
        } else {
          await expect(page).toHaveURL(/\/dashboard$/);
        }

        await page.goto("/dashboard");
        await bell.click();
        await expect(page).toHaveURL(/\/notifications$/);
        await expect(heading("Notifications")).toBeVisible();
        await page.reload();
        await expect(heading("Notifications")).toBeVisible();
        await expect(bell).toHaveAttribute("aria-current", "page");
        await page.getByRole("link", { name: "Events & reminders", exact: true }).click();
        await expect(page).toHaveURL(/\/reminders$/);
        await expect(heading("Events & reminders")).toBeVisible();
        await expect(page.getByText("Add reminder", { exact: true })).toBeVisible();
        await page.reload();
        await expect(heading("Events & reminders")).toBeVisible();
      });
    }
  });
}

test("retired finance screens are removed from navigation and direct URLs", async ({ page }) => {
  await login(page, "owner@example.test");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link", { name: "Operational finance", exact: true })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Finance reports", exact: true })).toHaveCount(0);
  for (const path of ["/finance", "/finance/reports?start=2026-01-01&end=2026-01-31"]) {
    await page.goto(path);
    await expect.poll(() => new URL(page.url()).pathname).toBe("/dashboard");
  }
  await page.goto("/reports");
  await expect(page.getByRole("heading", { name: "Financial reports", exact: true })).toHaveCount(
    0,
  );
  await expect(page.locator('a[href^="/finance"], a[href^="/api/finance/export"]')).toHaveCount(0);
});
