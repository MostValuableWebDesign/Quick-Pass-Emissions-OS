import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { expect, it, vi } from "vitest";
import { db, systemDb } from "@/lib/db";
import { runInBusiness } from "@/lib/tenancy/scope";
import { businessDate, addDays, dueInstant } from "@/lib/time";
import { runJobs } from "@/modules/tasks/jobs";
import { createManagerTask, refreshWorkspace } from "@/modules/manager/service";
import {
  createTicket,
  assignTicket,
  updateTicket,
  maintenanceOverview,
} from "@/modules/maintenance/service";
import { dispatchWorkspaceJob } from "@/modules/schedules/dispatch-workspace";
import { defaultTiming } from "@/modules/schedules/workspace";

const url = process.env.TEST_DATABASE_URL;
it.skipIf(!url)(
  "retires legacy recurring work and claims while preserving records and manual due-date reminders",
  async () => {
    if (
      !new URL(url!).pathname.endsWith("_test") ||
      process.env.DATABASE_URL !== url
    )
      throw new Error("Use the isolated retirement test database.");
    const businessId = randomUUID();
    const now = new Date();
    const due = new Date(Math.floor(now.getTime() / 3600000) * 3600000);
    const today = businessDate(due);
    const past = addDays(today, -2);
    const scope = <T>(fn: () => Promise<T>) => runInBusiness(businessId, fn);
    const sql = await readFile(
      new URL(
        "../prisma/migrations/202612210001_retire_recurring_work/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const client = new Client({ connectionString: url });
    const network = vi.fn(() => {
      throw new Error("Provider requests disabled in the retirement test");
    });
    vi.stubGlobal("fetch", network);
    await client.connect();
    try {
      await systemDb.$transaction(async (tx) => {
        const prior = await tx.business.findMany({
          where: { ownershipVerifiedAt: null },
          select: { id: true },
        });
        const where = { id: { in: prior.map(({ id }) => id) } };
        await tx.business.updateMany({
          where,
          data: { ownershipVerifiedAt: due },
        });
        await tx.business.create({
          data: {
            id: businessId,
            slug: businessId,
            name: "Recurring work retirement fixture",
            ownershipVerifiedAt: due,
          },
        });
        await tx.business.updateMany({
          where,
          data: { ownershipVerifiedAt: null },
        });
      });
      await client.query(
        'ALTER TABLE "TaskTemplate" DROP CONSTRAINT "TaskTemplate_retired"; ALTER TABLE "MaintenancePlan" DROP CONSTRAINT "MaintenancePlan_retired"',
      );
      const fixture = await scope(async () => {
        const owner = await db.user.create({
          data: {
            role: "OWNER",
            name: "Owner",
            email: `${businessId}@example.test`,
            employee: { create: {} },
          },
          include: { employee: true },
        });
        const employeeId = owner.employee!.id;
        const manager = await db.user.create({
          data: {
            role: "ADMIN",
            name: "Manager",
            email: `manager-${businessId}@example.test`,
          },
        });
        const equipment = await db.equipment.create({
          data: {
            name: "Analyzer fixture",
            code: businessId,
            category: "ANALYZER",
          },
        });
        const templates = await Promise.all(
          [false, true].map((managerTask) =>
            db.taskTemplate.create({
              data: {
                title: managerTask
                  ? "Recurring manager duty"
                  : "Recurring station duty",
                area: "EMISSIONS",
                managerTask,
                frequency: "DAILY",
                weekdays: [1, 2, 3, 4, 5, 6, 7],
                startDate: past,
                dueTime: "09:00",
                employeeId,
                active: true,
              },
            }),
          ),
        );
        const task = await db.taskInstance.create({
          data: {
            templateId: templates[0].id,
            occurrenceDate: past,
            title: templates[0].title,
            description: "Saved work",
            dueAt: dueInstant(past, "09:00"),
            employeeId,
            priority: "NORMAL",
            status: "COMPLETED",
            completedAt: due,
            reviewRequired: false,
            escalationHours: 0,
          },
        });
        await db.taskEvent.create({
          data: {
            taskId: task.id,
            actorId: owner.id,
            actorName: owner.name,
            action: "COMPLETED",
            note: "Existing completion",
          },
        });
        const plan = await db.maintenancePlan.create({
          data: {
            equipmentId: equipment.id,
            title: "Recurring analyzer inspection",
            priority: "NORMAL",
            instructions: "Inspect",
            employeeId,
            intervalDays: 1,
            nextDueDate: past,
            dueTime: "09:00",
            createdBy: owner.id,
            active: true,
          },
        });
        const ticket = await db.maintenanceTicket.create({
          data: {
            planId: plan.id,
            occurrenceDate: past,
            equipmentId: equipment.id,
            title: plan.title,
            description: plan.instructions,
            assignedId: employeeId,
            priority: "NORMAL",
            targetDate: past,
            dueAt: dueInstant(past, "09:00"),
            reportedBy: owner.id,
          },
        });
        await db.maintenanceEvent.create({
          data: {
            ticketId: ticket.id,
            actorId: owner.id,
            action: "REPORTED",
            details: { historical: true },
          },
        });
        const claimed = await db.workspaceJobSchedule.create({
          data: {
            businessId,
            kind: "OPERATIONS",
            ...defaultTiming.OPERATIONS,
            nextDueAt: due,
            leaseToken: "retired-claim",
            leaseUntil: new Date(due.getTime() + 600000),
          },
        });
        await db.workspaceJobRun.create({
          data: {
            businessId,
            kind: "OPERATIONS",
            dueAt: due,
            startedAt: due,
            status: "RUNNING",
          },
        });
        const legacyRun = await db.jobRun.create({
          data: { status: "RUNNING" },
        });
        await db.reminderPolicy.create({
          data: {
            kind: "MAINTENANCE",
            revision: 1,
            active: true,
            advanceDays: 0,
            escalationDays: 5,
            recipients: [manager.id],
            escalationRecipients: [],
            createdBy: owner.id,
          },
        });
        await db.workspaceJobSchedule.create({
          data: {
            businessId,
            kind: "REMINDERS",
            ...defaultTiming.REMINDERS,
            nextDueAt: due,
          },
        });
        return {
          owner,
          manager,
          equipment,
          templates,
          task,
          plan,
          ticket,
          claimed,
          legacyRun,
        };
      });
      await client.query(sql);
      await client.query(sql);
      await scope(async () => {
        expect(
          await db.taskTemplate.findMany({
            where: { id: { in: fixture.templates.map(({ id }) => id) } },
            select: { active: true },
          }),
        ).toEqual([{ active: false }, { active: false }]);
        expect(
          await db.maintenancePlan.findUnique({
            where: { id: fixture.plan.id },
          }),
        ).toMatchObject({ active: false, nextDueDate: past });
        expect(
          await db.jobRun.findUnique({ where: { id: fixture.legacyRun.id } }),
        ).toMatchObject({ status: "SKIPPED" });
        expect(
          await db.workspaceJobRun.findFirst({ where: { kind: "OPERATIONS" } }),
        ).toMatchObject({ status: "SKIPPED" });
        await expect(
          db.taskTemplate.update({
            where: { id: fixture.templates[0].id },
            data: { active: true },
          }),
        ).rejects.toThrow();
        await expect(
          db.maintenancePlan.update({
            where: { id: fixture.plan.id },
            data: { active: true },
          }),
        ).rejects.toThrow();
        expect(await dispatchWorkspaceJob(fixture.claimed, due)).toBeNull();
        const operations = await db.workspaceJobSchedule.findFirstOrThrow({
          where: { kind: "OPERATIONS" },
        });
        expect(operations.leaseToken).toBeNull();
        expect(await dispatchWorkspaceJob(operations, due)).toMatchObject({
          status: "SUCCESS",
        });
        await runJobs(due);
        await runJobs(new Date(due.getTime() + 24 * 3600000));
        await refreshWorkspace(fixture.owner.id, due);
        expect(
          await db.taskInstance.count({
            where: {
              templateId: { in: fixture.templates.map(({ id }) => id) },
            },
          }),
        ).toBe(1);
        expect(
          await db.maintenanceTicket.count({
            where: { planId: fixture.plan.id },
          }),
        ).toBe(1);
        expect(
          await db.taskInstance.findUnique({ where: { id: fixture.task.id } }),
        ).toEqual(fixture.task);
        expect(
          await db.maintenanceTicket.findUnique({
            where: { id: fixture.ticket.id },
          }),
        ).toEqual(fixture.ticket);
        expect(
          await db.taskEvent.count({ where: { taskId: fixture.task.id } }),
        ).toBe(1);
        expect(
          await db.maintenanceEvent.count({
            where: { ticketId: fixture.ticket.id },
          }),
        ).toBe(1);
        const values = {
          title: "Manual responsibility",
          description: "",
          area: "GENERAL",
          station: "",
          employeeId: fixture.owner.employee!.id,
          oversightId: fixture.owner.id,
          date: today,
          time: "17:00",
          priority: "NORMAL",
          durationMinutes: 30,
          reviewRequired: false,
        };
        await expect(
          createManagerTask(fixture.owner.id, {
            ...values,
            frequency: "DAILY",
            weekdays: [1],
          }),
        ).rejects.toThrow();
        const manual = await createManagerTask(fixture.owner.id, values);
        expect(
          await db.taskInstance.count({ where: { templateId: manual.id } }),
        ).toBe(1);
        const reported = await createTicket(fixture.owner.id, {
          equipmentId: fixture.equipment.id,
          bayId: "",
          title: "Manual repair",
          description: "Check analyzer",
          priority: "NORMAL",
          targetDate: past,
          assignedId: fixture.owner.employee!.id,
          vendorId: "",
        });
        const reminders = await db.workspaceJobSchedule.findFirstOrThrow({
          where: { kind: "REMINDERS" },
        });
        expect(await dispatchWorkspaceJob(reminders, due)).toMatchObject({
          status: "SUCCESS",
        });
        expect(
          await db.actionReminder.findMany({
            where: { kind: "MAINTENANCE", resolvedAt: null },
            select: { sourceId: true },
          }),
        ).toEqual(
          expect.arrayContaining([
            { sourceId: fixture.ticket.id },
            { sourceId: reported.id },
          ]),
        );
        const visible = await maintenanceOverview(fixture.owner.id);
        expect(visible.tickets.map(({ id }) => id)).toEqual(
          expect.arrayContaining([fixture.ticket.id, reported.id]),
        );
        expect(await db.maintenanceTicket.count()).toBe(2);
        const assigned = await assignTicket(fixture.owner.id, {
          id: reported.id,
          version: reported.version,
          assignedId: fixture.owner.employee!.id,
          vendorId: "",
          targetDate: today,
          reason: "Manual assignment and adjusted deadline",
        });
        expect(assigned).toMatchObject({
          assignedId: fixture.owner.employee!.id,
          targetDate: today,
        });
        const completed = await updateTicket(fixture.owner.id, {
          id: reported.id,
          version: assigned.version,
          assignedId: assigned.assignedId,
          vendorId: "",
          targetDate: today,
          repairCostCents: "",
          status: "COMPLETED",
          workPerformed: "Analyzer verified",
          reason: "Manual work completion",
        });
        expect(completed).toMatchObject({
          status: "COMPLETED",
          reviewedBy: fixture.owner.id,
        });
        expect(completed.completedAt).not.toBeNull();
        expect(
          await db.maintenanceEvent.count({ where: { ticketId: reported.id } }),
        ).toBe(3);
      });
      expect(network).not.toHaveBeenCalled();
    } finally {
      await client.query(sql);
      await client.end();
      vi.unstubAllGlobals();
      await systemDb.$transaction(async (tx) => {
        await tx.automationDelivery.deleteMany({ where: { businessId } });
        await tx.actionReminder.deleteMany({ where: { businessId } });
        await tx.notification.deleteMany({ where: { businessId } });
        await tx.taskEvent.deleteMany({ where: { businessId } });
        await tx.taskDependency.deleteMany({ where: { businessId } });
        await tx.taskInstance.deleteMany({ where: { businessId } });
        await tx.taskTemplate.deleteMany({ where: { businessId } });
        await tx.maintenanceEvent.deleteMany({ where: { businessId } });
        await tx.maintenanceTicket.deleteMany({ where: { businessId } });
        await tx.maintenancePlan.deleteMany({ where: { businessId } });
        await tx.equipment.deleteMany({ where: { businessId } });
        await tx.automationJob.deleteMany({ where: { businessId } });
        await tx.workspaceJobRun.deleteMany({ where: { businessId } });
        await tx.workspaceJobSchedule.deleteMany({ where: { businessId } });
        await tx.jobRun.deleteMany({ where: { businessId } });
        await tx.reminderPolicy.deleteMany({ where: { businessId } });
        await tx.monthlyInvoicePreparation.deleteMany({
          where: { businessId },
        });
        await tx.monthlyInvoiceSchedule.deleteMany({ where: { businessId } });
        await tx.auditLog.deleteMany({ where: { businessId } });
        await tx.employee.deleteMany({ where: { businessId } });
        await tx.user.deleteMany({ where: { businessId } });
        await tx.business.deleteMany({ where: { id: businessId } });
      });
    }
  },
  30000,
);
