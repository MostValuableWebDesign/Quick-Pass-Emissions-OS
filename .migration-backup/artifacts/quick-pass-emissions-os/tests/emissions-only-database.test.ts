import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { businessDate, dueInstant } from "../src/lib/time";
import { emissionsNotificationWhere, emissionsTaskWhere } from "../src/lib/product-scope";

const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith("_test"))
    throw new Error("A disposable test database is required.");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
(enabled ? describe : describe.skip)("Emissions-only operations preserve retired records", () => {
  let db: PrismaClient;
  let maintenance: typeof import("../src/modules/maintenance/service");
  let manager: typeof import("../src/modules/manager/service");
  let generateMaintenance: typeof import("../src/modules/maintenance/jobs").generateMaintenance;
  let owner: string, employeeId: string, bayId: string, pumpId: string, analyzerId: string;
  const today = businessDate();
  beforeAll(async () => {
    db = (await import("../src/lib/db")).db;
    maintenance = await import("../src/modules/maintenance/service");
    manager = await import("../src/modules/manager/service");
    generateMaintenance = (await import("../src/modules/maintenance/jobs")).generateMaintenance;
  });
  beforeEach(async () => {
    await db.$executeRawUnsafe(
      'TRUNCATE "OwnerEmailReport", "CarwashBay", "Equipment", "User", "BusinessSetting", "Closure" CASCADE',
    );
    const user = await db.user.create({
      data: {
        name: "Synthetic owner",
        email: `${randomUUID()}@example.test`,
        role: "OWNER",
        employee: { create: { demo: true } },
      },
      include: { employee: true },
    });
    owner = user.id;
    employeeId = user.employee!.id;
    bayId = (
      await db.carwashBay.create({
        data: { slot: 1, identifier: "Historical wash bay", type: "SELF_SERVICE" },
      })
    ).id;
    pumpId = (
      await db.equipment.create({
        data: { code: "OLD-PUMP", name: "Historical pump", category: "PUMP", bayId },
      })
    ).id;
    analyzerId = (
      await db.equipment.create({
        data: { code: "ANALYZER", name: "Station analyzer", category: "ANALYZER" },
      })
    ).id;
  });
  const ticket = (equipmentId: string, title: string) =>
    db.maintenanceTicket.create({
      data: {
        equipmentId,
        title,
        priority: "NORMAL",
        description: "Synthetic retained report",
        targetDate: today,
        dueAt: dueInstant(today, "00:00"),
        reportedBy: owner,
      },
    });
  it("hides wash maintenance and keeps analyzer service available without changing old records", async () => {
    const wash = await ticket(pumpId, "Historical wash pump repair");
    const shared = await maintenance.createTicket(owner, {
      equipmentId: analyzerId,
      bayId: "",
      title: "Analyzer service follow-up",
      description: "Synthetic analyzer service",
      priority: "NORMAL",
      targetDate: today,
      assignedId: "",
      vendorId: "",
    });
    const property = await db.equipment.create({
      data: { code: "SHARED-PROPERTY", name: "Shared station property", category: "PROPERTY" },
    });
    const untargeted = await ticket(property.id, "Shared vendor follow-up");
    const current = await maintenance.maintenanceOverview(owner);
    expect(new Set(current.tickets.map((row) => row.id))).toEqual(
      new Set([shared.id, untargeted.id]),
    );
    expect(new Set(current.equipment.map((row) => row.id))).toEqual(
      new Set([analyzerId, property.id]),
    );
    expect(current.bays).toEqual([]);
    expect(await db.maintenanceTicket.count()).toBe(3);
    expect((await db.maintenanceTicket.findUniqueOrThrow({ where: { id: wash.id } })).status).toBe(
      "OPEN",
    );
    expect(await db.carwashBay.count()).toBe(1);
    expect(await db.equipment.count()).toBe(3);
  });
  it("rejects retired bay configuration and new wash targets at the service boundary", async () => {
    await expect(
      maintenance.configureBays(owner, {
        identifiers: ["1", "2", "3", "4", "5", "6"],
        reason: "Synthetic",
      }),
    ).rejects.toThrow("retired");
    await expect(maintenance.updateBay(owner, {})).rejects.toThrow("retired");
    await expect(
      maintenance.createTicket(owner, {
        equipmentId: pumpId,
        bayId: "",
        title: "New pump report",
        description: "Synthetic wash-only report",
        priority: "NORMAL",
        targetDate: today,
        assignedId: "",
        vendorId: "",
      }),
    ).rejects.toThrow("retired");
    expect(await db.maintenanceTicket.count()).toBe(0);
    expect(await db.carwashBay.count()).toBe(1);
  });
  it("does not generate wash duties, including legacy duties without a work-area label", async () => {
    for (const [area, title] of [
      ["SELF_SERVICE_WASH", "Check equipment"],
      ["DETAIL_RENTALS", "Review monthly rent"],
      ["GENERAL", "Inspect carwash bays"],
      ["GENERAL", "Check chemical inventory"],
      ["EMISSIONS", "Analyzer opening check"],
      ["TAG_RENEWAL", "Tag renewal kiosk check"],
      ["PROPERTY", "Shared vendor follow-up"],
    ]) {
      await db.taskTemplate.create({
        data: {
          area,
          title,
          managerTask: true,
          employeeId,
          frequency: "DAILY",
          weekdays: [1, 2, 3, 4, 5, 6, 7],
          startDate: today,
          dueTime: "09:00",
        },
      });
    }
    await db.$transaction((tx) => manager.generateOccurrences(tx, today, owner));
    const current = await db.taskInstance.findMany({ where: emissionsTaskWhere });
    expect(new Set(current.map((row) => row.title))).toEqual(
      new Set(["Analyzer opening check", "Tag renewal kiosk check", "Shared vendor follow-up"]),
    );
    expect(await db.taskTemplate.count()).toBe(7);
    expect(await db.taskInstance.count({ where: { title: "Inspect carwash bays" } })).toBe(0);
    expect(
      await db.taskTemplate.count({
        where: {
          active: true,
          area: { in: ["SELF_SERVICE_WASH", "DETAIL_RENTALS"] },
          generatedThrough: null,
        },
      }),
    ).toBe(2);
  });
  it("runs only emissions maintenance plans and suppresses existing wash notifications", async () => {
    const wash = await ticket(pumpId, "Old wash issue");
    const shared = await ticket(analyzerId, "Analyzer issue");
    for (const row of [wash, shared])
      await db.notification.create({
        data: { key: `scope:${row.id}`, userId: owner, maintenanceId: row.id, title: row.title },
      });
    for (const equipmentId of [pumpId, analyzerId])
      await db.maintenancePlan.create({
        data: {
          equipmentId,
          title: equipmentId === pumpId ? "Retired pump plan" : "Analyzer plan",
          priority: "NORMAL",
          instructions: "",
          employeeId,
          intervalDays: 7,
          nextDueDate: today,
          dueTime: "09:00",
          createdBy: owner,
        },
      });
    await db.$transaction((tx) =>
      generateMaintenance(tx, new Date(), [1, 2, 3, 4, 5, 6, 7], new Set()),
    );
    expect(await db.maintenanceTicket.count({ where: { title: "Retired pump plan" } })).toBe(0);
    expect(await db.maintenanceTicket.count({ where: { title: "Analyzer plan" } })).toBeGreaterThan(
      0,
    );
    expect(
      (await db.maintenancePlan.findFirstOrThrow({ where: { equipmentId: pumpId } })).nextDueDate,
    ).toBe(today);
    const visible = await db.notification.findMany({ where: emissionsNotificationWhere });
    expect(visible.some((notice) => notice.maintenanceId === wash.id)).toBe(false);
    expect(visible.some((notice) => notice.maintenanceId === shared.id)).toBe(true);
    expect(await db.notification.count({ where: { key: `scope:${wash.id}` } })).toBe(1);
  });
  it("pauses and resumes an emissions maintenance plan with version checks", async () => {
    const plan = await db.maintenancePlan.create({
      data: {
        equipmentId: analyzerId,
        title: "Analyzer service",
        priority: "NORMAL",
        instructions: "Inspect the analyzer.",
        employeeId,
        intervalDays: 7,
        nextDueDate: today,
        dueTime: "09:00",
        createdBy: owner,
      },
    });
    const paused = await maintenance.setPlanActive(owner, {
      id: plan.id,
      version: plan.version,
      active: false,
    });
    if (!paused) throw new Error("Expected the maintenance plan to pause.");
    expect(paused).toMatchObject({ active: false, version: plan.version + 1 });
    const resumed = await maintenance.setPlanActive(owner, {
      id: plan.id,
      version: paused.version,
      active: true,
    });
    expect(resumed).toMatchObject({ active: true, version: paused.version + 1 });
    await expect(
      maintenance.setPlanActive(owner, {
        id: plan.id,
        version: plan.version,
        active: false,
      }),
    ).rejects.toThrow("changed");
  });
  it("holds pre-retirement owner emails for review without rewriting or sending their frozen contents", async () => {
    const now = new Date();
    await db.ownerEmailSetting.create({
      data: { active: true, recipients: [owner], nextDate: today, updatedBy: owner },
    });
    const report = await db.ownerEmailReport.create({
      data: { date: today, generatedAt: now, payload: { oldScope: "historical" } },
    });
    const ownerRow = await db.user.findUniqueOrThrow({ where: { id: owner } });
    const delivery = await db.ownerSummaryEmail.create({
      data: {
        userId: owner,
        reportId: report.id,
        reportDate: today,
        revision: 1,
        status: "RUNNING",
        attempts: 1,
        nextAttemptAt: now,
        firstAttemptAt: now,
        leaseToken: "synthetic-lease",
        leaseUntil: new Date(now.getTime() + 120000),
        toEmail: ownerRow.email,
        fromEmail: "synthetic@example.test",
        subject: "Archived summary",
        text: "Historical wash alert; preserve evidence",
        html: "<p>Historical wash alert; preserve evidence</p>",
      },
    });
    const outbound = vi.fn(() =>
      Promise.reject(new Error("External requests are forbidden in this fixture.")),
    );
    vi.stubGlobal("fetch", outbound);
    try {
      const { processOwnerEmail } = await import("../src/modules/automation/owner-email");
      expect(await processOwnerEmail(delivery, now)).toBe("review");
      expect(outbound).not.toHaveBeenCalled();
      const saved = await db.ownerSummaryEmail.findUniqueOrThrow({ where: { id: delivery.id } });
      expect(saved.status).toBe("REVIEW");
      expect(saved.text).toBe(delivery.text);
      expect(saved.html).toBe(delivery.html);
      expect(saved.providerId).toBeNull();
      expect(saved.leaseToken).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
