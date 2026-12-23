import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { businessDate, addDays } from "../src/lib/time";
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith("_test"))
    throw Error("Test database name must end in _test");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
(enabled ? describe : describe.skip)("Phase 3 PostgreSQL operations", () => {
  let db: PrismaClient, m: typeof import("../src/modules/maintenance/service");
  let owner: string,
    manager: string,
    employee: string,
    peer: string,
    employeeId: string;
  const today = businessDate(),
    why = "Verified fixture business record";
  beforeAll(async () => {
    db = (await import("../src/lib/db")).db;
    m = await import("../src/modules/maintenance/service");
  });
  beforeEach(async () => {
    await db.$executeRawUnsafe(
      'TRUNCATE "CarwashBay", "Vendor", "ChemicalItem", "User", "BusinessSetting", "Closure", "JobRun" CASCADE',
    );
    const user = async (role: "OWNER" | "ADMIN" | "BOOKKEEPER" | "EMPLOYEE") =>
      (
        await db.user.create({
          data: { name: `Fixture ${role}`, email: `${randomUUID()}@example.test`, role },
        })
      ).id;
    owner = await user("OWNER");
    manager = await user("ADMIN");
    employee = await user("EMPLOYEE");
    peer = await user("EMPLOYEE");
    employeeId = (await db.employee.create({ data: { userId: employee } })).id;
  });
  async function vendor() {
    return m.saveVendor(owner, {
      id: "",
      version: 0,
      name: "Fixture vendor",
      contact: "Verified support",
      phone: "555-555-0123",
      email: "",
      services: "Maintenance",
      reference: "checked-source",
      verifiedDate: today,
      notes: "Private vendor notes",
      active: true,
      reason: why,
    });
  }
  async function equipment() {
    return m.saveEquipment(manager, {
      id: "",
      version: 0,
      code: "ANALYZER-1",
      name: "Fixture analyzer",
      category: "ANALYZER",
      bayId: "",
      vendorId: "",
      active: true,
      reason: why,
    });
  }
  async function ticket(assignedId = employeeId) {
    const e = await equipment();
    return m.createTicket(manager, {
      equipmentId: e.id,
      bayId: "",
      title: "Fix analyzer",
      description: "Reported leak",
      priority: "HIGH",
      targetDate: today,
      assignedId,
      vendorId: "",
    });
  }
  it("generates internal equipment IDs and preserves hidden asset details during registry edits", async () => {
    const e = await m.saveEquipment(manager, {
      id: "",
      version: 0,
      name: "Analyzer",
      category: "ANALYZER",
      bayId: "",
      vendorId: "",
      model: "OPUS fixture",
      serial: "HT fixture",
      notes: "Existing asset detail",
      reason: why,
    });
    expect(e.code).toMatch(/^EQ-[0-9A-F-]{36}$/);
    expect(e.active).toBe(true);
    const updated = await m.saveEquipment(manager, {
      id: e.id,
      version: e.version,
      name: "Analyzer",
      category: "ANALYZER",
      bayId: "",
      vendorId: "",
      notes: "Updated without hidden asset fields",
    });
    expect(updated).toMatchObject({
      code: e.code,
      model: "OPUS fixture",
      serial: "HT fixture",
      active: true,
      notes: "Updated without hidden asset fields",
    });
  });
  it("denies unauthorized reads, mutations and stale active/role claims", async () => {
    for (const actor of [employee, peer]) {
      await expect(m.registry(actor)).rejects.toThrow("permission");
      await expect(m.saveEquipment(actor, {})).rejects.toThrow();
    }
    await expect(m.maintenanceOverview(employee)).rejects.toThrow("permission");
    await db.user.update({ where: { id: owner }, data: { active: false } });
    await expect(m.registry(owner)).rejects.toThrow("permission");
    await db.user.update({ where: { id: manager }, data: { role: "EMPLOYEE" } });
    await expect(m.registry(manager)).rejects.toThrow("permission");
  });
  it("keeps verified vendor details and checks active references", async () => {
    const v = await vendor();
    await expect(
      m.saveVendor(manager, { ...v, verifiedDate: addDays(today, 1), reason: why }),
    ).rejects.toThrow("future");
    await m.saveVendor(manager, { ...v, active: false, reason: why });
    await expect(
      m.saveEquipment(manager, {
        version: 0,
        code: "X",
        name: "X",
        category: "ANALYZER",
        vendorId: v.id,
        active: true,
        reason: why,
      }),
    ).rejects.toThrow("active verified");
    expect((await db.vendor.findUniqueOrThrow({ where: { id: v.id } })).notes).toBe(
      "Private vendor notes",
    );
  });
  it("adds minimal vendor contacts as active but unconfirmed and blocks their assignment", async () => {
    const input = {
      name: "Unconfirmed fixture vendor",
      phone: "555-555-0124",
      active: false,
      verifiedDate: today,
    };
    const added = await m.addUnverifiedVendor(manager, input);
    expect(added).toMatchObject({
      name: input.name,
      phone: input.phone,
      active: true,
      verifiedDate: null,
      contact: "",
      services: "",
      reference: "",
    });
    await expect(m.addUnverifiedVendor(manager, input)).rejects.toThrow("already listed");
    await expect(m.addUnverifiedVendor(employee, input)).rejects.toThrow();
    await expect(
      m.saveEquipment(manager, {
        id: "",
        version: 0,
        code: "UNCONFIRMED-PUMP",
        name: "Unconfirmed analyzer",
        category: "ANALYZER",
        bayId: "",
        vendorId: added.id,
        active: true,
        reason: why,
      }),
    ).rejects.toThrow("active verified");
  });
  it("retains equipment downtime and prevents archival with unresolved work", async () => {
    const t = await ticket(),
      e = await db.equipment.findUniqueOrThrow({ where: { id: t.equipmentId! } });
    await m.equipmentDowntime(manager, { id: e.id, version: 0, decision: "START", reason: why });
    await expect(
      m.equipmentDowntime(manager, { id: e.id, version: 1, decision: "START", reason: why }),
    ).rejects.toThrow("already");
    await expect(
      m.saveEquipment(manager, { ...e, version: 1, active: false, reason: why }),
    ).rejects.toThrow("Close open");
    await m.equipmentDowntime(owner, { id: e.id, version: 1, decision: "END", reason: why });
    expect((await db.downtimeEvent.findFirstOrThrow()).endedAt).not.toBeNull();
    const duplicateSubmission = await m.saveEquipment(manager, {
      ...e,
      id: "",
      code: e.code,
      active: true,
      reason: why,
    });
    expect(duplicateSubmission.code).not.toBe(e.code);
  });
  it("denies staff issue reports, reads and work updates", async () => {
    const t = await ticket();
    for (const actor of [employee, peer]) {
      await expect(m.createTicket(actor, {})).rejects.toThrow("permission");
      await expect(m.ticketDetail(actor, t.id)).rejects.toThrow("permission");
      await expect(m.updateTicket(actor, {})).rejects.toThrow("permission");
    }
    expect((await db.maintenanceTicket.findUniqueOrThrow({ where: { id: t.id } })).version).toBe(0);
  });
  it("persists management-recorded work, cost review, history and terminal locks", async () => {
    const t = await ticket();
    const work = {
      id: t.id,
      assignedId: employeeId,
      vendorId: "",
      targetDate: today,
      repairCostCents: "",
      reason: why,
    };
    await m.updateTicket(manager, { ...work, version: 0, status: "IN_PROGRESS" });
    await m.updateTicket(manager, {
      ...work,
      version: 1,
      status: "AWAITING_REVIEW",
      workPerformed: "Replaced hose",
    });
    await m.updateTicket(owner, {
      ...work,
      version: 2,
      status: "COMPLETED",
      repairCostCents: 2500,
      workPerformed: "Verified replacement",
    });
    const fresh = await m.ticketDetail(owner, t.id);
    expect(fresh.ticket?.repairCostCents).toBe(2500);
    expect(fresh.ticket?.events).toHaveLength(4);
    await expect(
      m.assignTicket(manager, {
        id: t.id,
        version: 3,
        assignedId: employeeId,
        targetDate: today,
        reason: why,
      }),
    ).rejects.toThrow("Closed");
  });
  it("rejects simultaneous stale maintenance changes atomically", async () => {
    const t = await ticket(),
      input = { id: t.id, version: 0, status: "IN_PROGRESS", reason: why };
    const result = await Promise.allSettled([
      m.updateTicket(manager, {
        ...input,
        assignedId: employeeId,
        vendorId: "",
        targetDate: today,
        repairCostCents: "",
      }),
      m.updateTicket(manager, {
        ...input,
        assignedId: employeeId,
        vendorId: "",
        targetDate: today,
        repairCostCents: "",
      }),
    ]);
    expect(result.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await db.maintenanceEvent.count({ where: { ticketId: t.id } })).toBe(2);
  });
});
