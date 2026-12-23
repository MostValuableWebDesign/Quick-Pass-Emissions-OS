import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
async function fixture() {
  const { station } = JSON.parse(
    await readFile(
      path.join(process.env.E2E_PRIVATE_DIR!, "navigation.json"),
      "utf8",
    ),
  );
  return station as { date: string; employeeId: string; employeeName: string };
}
test("Performance summaries and pointer/keyboard layout persist across reload and fit mobile", async ({
  page,
}) => {
  const s = await fixture();
  await page.setViewportSize({ width: 1440, height: 1400 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`/performance?preset=custom&start=${s.date}&end=${s.date}`);
  const panels = page
    .getByTestId("performance-panel-grid")
    .locator(".pd-widget");
  const panel = page.getByTestId("panel-employees");
  const reset = page.getByTestId("button-reset-panel-layout");
  const saved = () =>
    expect(page.getByTestId("performance-layout-save-status")).toHaveText(
      "Layout saved to your account",
    );
  await reset.click();
  await saved();
  await expect(panels).toHaveCount(4);
  for (const id of ["trend", "employees", "busy-hours", "commission-progress"])
    await expect(page.getByTestId("panel-" + id)).toBeAttached();
  if (process.env.E2E_PERFORMANCE_CAPTURE_DIR)
    await page.screenshot({
      path: path.join(
        process.env.E2E_PERFORMANCE_CAPTURE_DIR,
        "performance-desktop.png",
      ),
    });
  const order = () =>
    panels.evaluateAll((nodes) =>
      nodes.map((n) => n.getAttribute("data-testid")),
    );
  const initial = await order();
  const up = page.getByRole("button", { name: "Move Employees panel up" });
  await up.click();
  await expect(panels.first()).toHaveAttribute(
    "data-testid",
    "panel-employees",
  );
  await panel
    .getByRole("button", { name: "Drag to move Employees panel" })
    .dragTo(page.getByTestId("panel-trend"));
  await expect.poll(order).toEqual(initial);
  const width = panel.getByRole("button", {
    name: "Resize Employees panel width",
  });
  await width.press("ArrowLeft");
  await expect(panel).toHaveCSS("grid-column-start", "span 11");
  const edge = panel.getByRole("button", {
    name: "Resize Employees panel height",
  });
  await edge.scrollIntoViewIfNeeded();
  const before = (await panel.boundingBox())!;
  const box = (await edge.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 100, { steps: 8 });
  await page.mouse.up();
  await saved();
  const after = (await panel.boundingBox())!;
  expect(after.height).toBeGreaterThan(before.height + 70);
  await page.reload();
  await expect(panel).toHaveCSS("grid-column-start", "span 11");
  await expect(panel).toBeVisible();
  await expect
    .poll(async () => (await panel.boundingBox())?.height ?? 0)
    .toBeCloseTo(after.height, 0);
  await edge.press("ArrowUp");
  await expect
    .poll(async () => (await panel.boundingBox())!.height)
    .toBeLessThan(after.height);
  await reset.click();
  await saved();
  await expect.poll(order).toEqual(initial);
  await expect
    .poll(async () => (await panel.boundingBox())!.height)
    .toBeCloseTo(before.height, 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    )
    .toBe(true);
  const mobile = (await panel.boundingBox())!;
  expect(mobile.width).toBeLessThan(391);
  if (process.env.E2E_PERFORMANCE_CAPTURE_DIR) {
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: path.join(
        process.env.E2E_PERFORMANCE_CAPTURE_DIR,
        "performance-mobile.png",
      ),
    });
  }
  await up.press("Enter");
  await saved();
  await page.reload();
  await expect(panels.first()).toHaveAttribute(
    "data-testid",
    "panel-employees",
  );
  await reset.click();
  await saved();
  expect(errors).toEqual([]);
});
test("Performance date/filter boundaries, malformed layout and role exclusions", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto(`/performance?preset=custom&start=2026-02-30&end=2026-03-01`);
  await expect(page.locator('.notice[role="alert"]')).toContainText(
    "Enter both custom dates",
  );
  await page.goto(
    "/performance?start=2026-01-15&end=2026-01-15&employee=inspector%3AFixture%2520One",
  );
  const employees = page.getByTestId("panel-employees");
  await expect(employees).toContainText("Fixture One");
  await expect(
    employees.locator('tbody tr[data-testid^="row-employee-"]'),
  ).toHaveCount(1);
  await expect(page.getByTestId("text-trend-period")).toContainText(
    "Fixture One",
  );
  const reset = page.getByTestId("button-reset-panel-layout");
  await reset.click();
  const saved = page.getByTestId("performance-layout-save-status");
  await expect(saved).toHaveText("Layout saved to your account");
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) =>
      k.startsWith("quick-pass-performance-layout-v1:"),
    );
    if (!key) throw new Error("Layout was not saved");
    localStorage.setItem(key, "broken JSON");
  });
  await page.reload();
  const panels = page
    .getByTestId("performance-panel-grid")
    .locator(".pd-widget");
  await expect(panels).toHaveCount(4);
  await expect(panels.first()).toHaveAttribute("data-testid", "panel-trend");
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("quick-pass-performance-layout-v1:"))
        throw new DOMException("Storage blocked", "SecurityError");
      return original.call(this, key, value);
    };
  });
  await page.reload();
  await page.getByRole("button", { name: "Move Employees panel up" }).click();
  await expect(saved).toHaveText("Layout saved to your account");
  await page.reload();
  await expect(panels.first()).toHaveAttribute(
    "data-testid",
    "panel-employees",
  );
  await reset.click();
  await expect(saved).toHaveText("Layout saved to your account");
  for (const role of ["ADMIN", "EMPLOYEE", "BOOKKEEPER", "PUBLIC"]) {
    const context = await browser.newContext({
      baseURL,
      storageState:
        role === "PUBLIC"
          ? { cookies: [], origins: [] }
          : path.join(process.env.E2E_PRIVATE_DIR!, `${role}.json`),
    });
    try {
      const denied = await context.newPage();
      await denied.goto("/performance");
      await expect(denied).not.toHaveURL(/\/performance$/);
      await expect(denied.getByTestId("panel-employees")).toHaveCount(0);
    } finally {
      await context.close();
    }
  }
});
