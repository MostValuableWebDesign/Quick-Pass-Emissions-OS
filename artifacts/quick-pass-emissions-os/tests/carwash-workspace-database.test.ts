import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith("_test"))
    throw new Error("Test database name must end in _test");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
(enabled ? describe : describe.skip)(
  "Car Wash workspace persistent records and permissions",
  () => {
    let db: PrismaClient;
    let problems: typeof import("../src/modules/maintenance/carwash-problems");
    let maintenance: typeof import("../src/modules/maintenance/service");
    let owner: string, manager: string, employee: string, bookkeeper: string;
    let bayId: string;
    beforeAll(async () => {
      db = (await import("../src/lib/db")).db;
      problems = await import("../src/modules/maintenance/carwash-problems");
      maintenance = await import("../src/modules/maintenance/service");
    });
    beforeEach(async () => {
      await db.$executeRawUnsafe('TRUNCATE "CarwashBay", "User" CASCADE');
      const user = async (role: "OWNER" | "ADMIN" | "EMPLOYEE" | "BOOKKEEPER") =>
        (
          await db.user.create({
            data: {
              name: "Synthetic workspace check",
              email: `${randomUUID()}@example.test`,
              role,
            },
          })
        ).id;
      owner = await user("OWNER");
      manager = await user("ADMIN");
      employee = await user("EMPLOYEE");
      bookkeeper = await user("BOOKKEEPER");
      await maintenance.configureBays(owner, {
        identifiers: ["S1", "S2", "S3", "D1", "D2", "D3"],
        reason: "Synthetic existing bay layout",
      });
      bayId = (await db.carwashBay.findFirstOrThrow({ where: { slot: 1 } })).id;
    });
    const reportInput = () => ({
      bayId,
      equipmentId: "",
      problem: "No water or low pressure",
      impact: "UNAVAILABLE",
      details: "Synthetic low pressure report",
    });
    it("persists a report as an existing maintenance record without changing bay layout or condition", async () => {
      const ticket = await problems.reportCarwashProblem(manager, reportInput());
      const result = await problems.readCarwashProblems(owner);
      expect(result.total).toBe(1);
      expect(result.tickets[0].id).toBe(ticket.id);
      expect(result.tickets[0].bay?.identifier).toBe("S1");
      expect(problems.reportedCustomerImpact(result.tickets[0].description)).toBe(
        "Customers cannot use the bay",
      );
      expect(await db.carwashBay.count()).toBe(6);
      expect((await db.carwashBay.findUniqueOrThrow({ where: { id: bayId } })).status).toBe(
        "UNKNOWN",
      );
      expect(await db.downtimeEvent.count()).toBe(0);
      expect(
        await db.maintenanceEvent.count({ where: { ticketId: ticket.id, action: "REPORTED" } }),
      ).toBe(1);
    });
    it("uses existing resolution to remove closed reports while retaining ticket history", async () => {
      const ticket = await problems.reportCarwashProblem(manager, reportInput());
      await maintenance.updateTicket(owner, {
        id: ticket.id,
        version: ticket.version,
        status: "COMPLETED",
        workPerformed: "Synthetic repair reviewed",
        reason: "Synthetic resolution verification",
        assignedId: "",
        vendorId: "",
        targetDate: ticket.targetDate,
        repairCostCents: "",
      });
      expect((await problems.readCarwashProblems(manager)).total).toBe(0);
      expect(
        (await db.maintenanceTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status,
      ).toBe("COMPLETED");
      expect(await db.maintenanceEvent.count({ where: { ticketId: ticket.id } })).toBe(2);
    });
    it("keeps existing car-wash equipment issues but not analyzer-only issues on the manager home", async () => {
      for (const category of ["PUMP", "ANALYZER", "KIOSK"] as const) {
        const equipment = await db.equipment.create({
          data: { code: category, name: `Synthetic ${category}`, category },
        });
        await maintenance.createTicket(manager, {
          equipmentId: equipment.id,
          bayId: "",
          title: category,
          description: "Existing synthetic issue",
          priority: "NORMAL",
          targetDate: "2026-12-05",
          assignedId: "",
          vendorId: "",
        });
      }
      const data = await problems.readCarwashProblems(owner);
      expect(data.tickets.map((ticket) => ticket.title)).toEqual(["PUMP"]);
      expect(problems.reportedCustomerImpact(data.tickets[0].description)).toBe(
        "Customer impact not recorded",
      );
    });
    it("rejects legacy roles and revoked managers on both reads and writes", async () => {
      await db.user.update({ where: { id: manager }, data: { active: false } });
      for (const actor of [employee, bookkeeper, manager]) {
        await expect(problems.readCarwashProblems(actor)).rejects.toThrow("permission");
        await expect(problems.reportCarwashProblem(actor, reportInput())).rejects.toThrow(
          "permission",
        );
      }
      expect(await db.maintenanceTicket.count()).toBe(0);
    });
  },
);
