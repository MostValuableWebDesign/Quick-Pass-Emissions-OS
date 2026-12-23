import { test, expect } from "@playwright/test";
import { login, privatePassword } from "./workflow-helpers";

test("unauthenticated access and public signup are denied", async ({
  page,
  request,
}) => {
  await page.context().clearCookies();
  await page.goto("/employees");
  await expect(page).toHaveURL(/login/);
  const response = await request.post("/api/auth/sign-up/email", {
    headers: {
      Origin: new URL(process.env.E2E_BASE_URL ?? "http://localhost:3000")
        .origin,
    },
    data: {
      name: "Unauthorized",
      email: "intruder@example.test",
      password: await privatePassword(),
    },
  });
  expect(response.ok()).toBe(false);
  const job = await request.post("/api/jobs");
  expect(job.status()).toBe(401);
});
test("owner can provision, schedule, assign, complete and audit work", async ({
  page,
  browser,
}) => {
  await login(page, "owner@example.test");
  await expect(
    page.getByText("DEMONSTRATION WORKSPACE", { exact: false }),
  ).toBeVisible();
  await page.goto("/employees");
  await page.getByRole("button", { name: "Add employee", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Add employee" }),
  ).toBeVisible();
  const suffix = Date.now();
  const name = `E2E Employee ${suffix}`;
  const staff = page.getByRole("dialog", { name: "Add employee" });
  await staff.locator('[name="name"]').fill(name);
  await expect(staff.locator('[name="email"],[name="role"]')).toHaveCount(0);
  await staff
    .getByRole("button", { name: "Create employee", exact: true })
    .click();
  await expect(staff).not.toBeVisible();
  await page.getByRole("link", { name, exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Employee profile" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /invitation/i })).toHaveCount(
    0,
  );
  // Manager credentials are issued only from Account, separately from payroll staff.
  await page.goto("/settings/account");
  await page.locator("summary").filter({ hasText: "Add user" }).click();
  const manager = page
    .locator("form")
    .filter({
      has: page.getByRole("button", { name: "Add user", exact: true }),
    });
  await manager.getByLabel("Full name").fill(`E2E Manager ${suffix}`);
  await manager
    .getByLabel("Account email")
    .fill(`manager-${suffix}@example.test`);
  await manager.getByLabel("Sign-in role").selectOption("ADMIN");
  await manager.locator('[name="stationIds"]').first().check();
  await manager.getByRole("button", { name: "Add user" }).click();
  const invitation = page.getByLabel("Private invitation link");
  await expect(invitation).toBeVisible();
  const link = await invitation.inputValue();
  const context = await browser.newContext();
  try {
    const managerPage = await context.newPage();
    await managerPage.goto(link);
    await managerPage.getByLabel("New password").fill(await privatePassword());
    await managerPage.getByRole("button", { name: "Activate account" }).click();
    await expect(managerPage.getByRole("status")).toHaveText(
      /Account activated/,
    );
    await managerPage.goto(link);
    await managerPage.getByLabel("New password").fill(await privatePassword());
    await managerPage.getByRole("button", { name: "Activate account" }).click();
    await expect(managerPage.getByRole("status")).toHaveText(
      /invalid or expired/,
    );
  } finally {
    await context.close();
  }
  await page.goto("/schedule");
  await page.locator('select[name="employeeId"]').selectOption({ label: name });
  await page.getByLabel("Start · Eastern").fill("08:00");
  await page.getByLabel("End · Eastern").fill("17:00");
  await page.getByLabel("Assigned duties").fill("E2E inspection");
  await page.getByRole("button", { name: "Save shift" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved successfully.");
  await page.goto("/tasks/templates");
  await expect(page).toHaveURL(/\/tasks$/);
  await page.getByRole("link", { name: "Create task" }).click();
  await page.getByText("Create a task", { exact: true }).click();
  const title = `E2E task ${suffix}`;
  await page.getByLabel("Task title").fill(title);
  await page.getByLabel("Execution assigned to").selectOption({ label: name });
  await page.getByLabel("Another manager reviews completion").uncheck();
  await page
    .getByRole("button", { name: "Create responsibility", exact: true })
    .click();
  await expect(page.getByRole("status")).toHaveText("Saved successfully.");
  await page.goto("/tasks");
  await page.getByRole("link", { name: title, exact: true }).click();
  await expect(page).toHaveURL(/\/tasks\/[^/]+$/);
  await page
    .getByLabel("Completion note / reason")
    .fill("Management verified work in browser");
  await page.getByRole("button", { name: "Update task" }).click();
  await expect(page.getByRole("status").first()).toHaveText(
    "Saved successfully.",
  );
  await page.reload();
  await expect(
    page.getByText("Management verified work in browser"),
  ).toBeVisible();

  await page.goto("/employees");
  const directoryRow = page
    .getByRole("row")
    .filter({ has: page.getByRole("link", { name, exact: true }) });
  await directoryRow
    .getByRole("button", { name: "Remove from active staff", exact: true })
    .click();
  const confirmation = page.getByRole("alertdialog", {
    name: "Confirm employee removal",
  });
  await expect(confirmation).toBeVisible();
  await confirmation
    .getByRole("button", { name: "Remove from active staff" })
    .click();
  await expect(directoryRow).toHaveCount(0);
  await page.getByRole("link", { name: "Removed staff" }).click();
  await expect(
    directoryRow.getByRole("button", { name: "Restore employee" }),
  ).toBeVisible();
});
test("manager mobile workspace contains team operations", async ({ page }) => {
  await login(page, "manager@example.test");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    )
    .toBe(true);
  await page
    .getByRole("button", { name: /^(open|close|toggle) navigation( menu)?$/i })
    .click();
  await expect(
    page.getByRole("link", { name: "Notes & Tasks", exact: true }),
  ).toBeVisible();
});
