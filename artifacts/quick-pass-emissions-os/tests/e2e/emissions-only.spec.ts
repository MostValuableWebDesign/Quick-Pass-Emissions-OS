import { test, expect } from "@playwright/test";

test("old bookmarks offer a return to operations without wash controls", async ({
  page,
}) => {
  for (const route of [
    "/carwash",
    "/chemicals",
    "/rentals",
    "/reports?dataset=chemicals",
  ]) {
    await page.goto(route);
    await expect(
      page.getByRole("heading", { name: "This feature has been retired" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Open Manager Dashboard" }),
    ).toHaveAttribute("href", "/dashboard");
    await expect(page.locator("main form")).toHaveCount(0);
  }
});

test("monitoring and sensor ingestion are permanently gone", async ({
  request,
}) => {
  expect((await request.get("/api/chemical-monitoring")).status()).toBe(410);
  for (const route of [
    "/api/chemical-monitoring",
    "/api/integrations/proteus/events",
  ]) {
    const response = await request.post(route, { data: "invalid" });
    expect(response.status()).toBe(410);
    expect((await response.json()).dashboard).toBe("/dashboard");
  }
});
