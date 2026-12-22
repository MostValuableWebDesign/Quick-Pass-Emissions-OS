import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";
import { businessDate, dueInstant } from "../../src/lib/time";
import { login, form, save } from "./workflow-helpers";

test("retired recurrence screens redirect and historical and manual work remain accessible", async ({
  page,
}) => {
  test.setTimeout(90_000);
  assertOwnedDatabase(process.env);
  const db = new PrismaClient();
  try {
    const fixture = JSON.parse(
      await readFile(
        path.join(process.env.E2E_PRIVATE_DIR!, "workflow.json"),
        "utf8",
      ),
    );
    const owner = await db.user.findUniqueOrThrow({
      where: { email: fixture.accounts["owner@example.test"] },
      include: { employee: true },
    });
    const businessId = owner.businessId ?? "quick-pass";
    const person =
      owner.employee ??
      (await db.employee.create({ data: { userId: owner.id, businessId } }));
    const date = businessDate();
    const template = await db.taskTemplate.create({
      data: {
        businessId,
        title: "Historical station duty",
        frequency: "DAILY",
        startDate: date,
        dueTime: "09:00",
        employeeId: person.id,
        active: false,
      },
    });
    const task = await db.taskInstance.create({
      data: {
        businessId,
        templateId: template.id,
        occurrenceDate: date,
        title: template.title,
        description: "Saved task",
        employeeId: person.id,
        dueAt: dueInstant(date, "09:00"),
        priority: "NORMAL",
        reviewRequired: false,
        escalationHours: 0,
      },
    });
    const equipment = await db.equipment.create({
      data: {
        businessId,
        name: "Retirement preview analyzer",
        code: "recurring-preview",
        category: "ANALYZER",
      },
    });
    const plan = await db.maintenancePlan.create({
      data: {
        businessId,
        equipmentId: equipment.id,
        title: "Historical analyzer maintenance",
        instructions: "Saved inspection",
        employeeId: person.id,
        intervalDays: 7,
        nextDueDate: date,
        dueTime: "09:00",
        priority: "NORMAL",
        createdBy: owner.id,
        active: false,
      },
    });
    const ticket = await db.maintenanceTicket.create({
      data: {
        businessId,
        planId: plan.id,
        occurrenceDate: date,
        equipmentId: equipment.id,
        title: plan.title,
        description: plan.instructions,
        assignedId: person.id,
        priority: "NORMAL",
        targetDate: date,
        dueAt: dueInstant(date, "09:00"),
        reportedBy: owner.id,
      },
    });
    await login(page, "owner@example.test");
    await page.goto("/automation");
    await expect(
      page.getByRole("article", {
        name: /Recurring work|Historical station duty|Historical analyzer maintenance|Next duty occurrence|Next maintenance occurrence/,
      }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /Task templates|Maintenance plans/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("article", {
        name: "Maintenance, certification & station authorization alerts",
      }),
    ).toBeVisible();

    await page.goto("/tasks/templates");
    await expect(page).toHaveURL(/\/tasks$/);
    await page.getByRole("link", { name: task.title, exact: true }).click();
    await expect(
      page.getByRole("heading", { name: task.title, exact: true }),
    ).toBeVisible();
    await page.goto("/maintenance/plans");
    await expect(page).toHaveURL(/\/maintenance$/);
    await page.getByRole("link", { name: ticket.title, exact: false }).click();
    await expect(
      page.getByRole("heading", { name: ticket.title, exact: true }),
    ).toBeVisible();

    await page.goto("/operations/schedule");
    await expect(
      page.getByText("Availability-aware task planner", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /create recurring duties/i }),
    ).toHaveCount(0);
    await page.goto("/operations");
    await page.getByText("Create a task", { exact: true }).click();
    const create = form(page, "Create responsibility");
    await expect(create.getByLabel("Recurrence")).toHaveCount(0);
    await create.getByLabel("Task title").fill("Manual preview task");
    await create.getByLabel("Business area").selectOption("GENERAL");
    await create.getByLabel("Execution assigned to").selectOption(person.id);
    await create.getByLabel("Manager overseeing work").selectOption(owner.id);
    await save(create, "Create responsibility");
    expect(
      await db.taskInstance.count({
        where: { businessId, title: "Manual preview task" },
      }),
    ).toBe(1);

    await page.goto("/maintenance");
    const report = form(page, "Report maintenance issue");
    await report
      .getByLabel("Emissions or shared equipment")
      .selectOption(equipment.id);
    await report.getByLabel("Issue title").fill("Manual preview repair");
    await report.getByLabel("Issue details").fill("Check analyzer readiness");
    await save(report, "Report maintenance issue");
    await expect(
      page.getByRole("link", { name: /Manual preview repair/ }),
    ).toBeVisible();
    expect(
      await db.maintenanceTicket.count({
        where: { businessId, planId: plan.id },
      }),
    ).toBe(1);
    expect(
      await db.taskInstance.count({
        where: { businessId, templateId: template.id },
      }),
    ).toBe(1);
  } finally {
    await db.$disconnect();
  }
});
