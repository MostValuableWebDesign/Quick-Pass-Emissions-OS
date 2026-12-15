import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { readAsActor } from "@/lib/read-as-actor";
import { businessDate } from "@/lib/time";
import { createTicket } from "./service";
import { optionalId } from "./validation";

export const COMMON_CARWASH_PROBLEMS = [
  "No water or low pressure",
  "No soap or chemicals",
  "Payment equipment problem",
  "Hose, brush or nozzle problem",
  "Drain blocked",
  "Leak",
  "Other",
] as const;

export const CUSTOMER_IMPACTS = {
  AVAILABLE: "Customers can still use the bay",
  UNAVAILABLE: "Customers cannot use the bay",
  UNKNOWN: "Customer impact not yet confirmed",
} as const;

const impactPrefix = "Customer impact: ";

/** Only our explicit report prefix is interpreted; legacy reports stay unknown. */
export function reportedCustomerImpact(description: string) {
  const firstLine = description.split("\n", 1)[0];
  return (
    Object.values(CUSTOMER_IMPACTS).find((value) => firstLine === `${impactPrefix}${value}`) ??
    "Customer impact not recorded"
  );
}

// Analyzer/kiosk-only work remains in the existing maintenance register, not
// recategorized as a car-wash fault. Unassigned non-emissions equipment is labeled shared.
export const carwashEquipmentWhere: Prisma.EquipmentWhereInput = {
  OR: [{ bayId: { not: null } }, { category: { notIn: ["ANALYZER", "KIOSK"] } }],
};
const openCarwashWhere: Prisma.MaintenanceTicketWhereInput = {
  status: { notIn: ["COMPLETED", "CANCELLED"] },
  OR: [{ bayId: { not: null } }, { equipment: { is: carwashEquipmentWhere } }],
};

/** Fresh management authorization, read-only; never creates jobs or changes bay status. */
export async function readCarwashProblems(actorId: string) {
  return readAsActor(actorId, ["OWNER", "ADMIN"], async (tx) => {
    const [tickets, total, configuredBays, unknownBays] = await Promise.all([
      tx.maintenanceTicket.findMany({
        where: openCarwashWhere,
        orderBy: [{ dueAt: "asc" }, { id: "asc" }],
        take: 100,
        select: {
          id: true,
          title: true,
          description: true,
          status: true,
          priority: true,
          targetDate: true,
          bay: { select: { identifier: true } },
          equipment: { select: { name: true, bay: { select: { identifier: true } } } },
        },
      }),
      tx.maintenanceTicket.count({ where: openCarwashWhere }),
      tx.carwashBay.count(),
      tx.carwashBay.count({ where: { status: "UNKNOWN" } }),
    ]);
    return { tickets, total, configuredBays, unknownBays };
  });
}

export async function carwashReportEquipment(actorId: string) {
  return readAsActor(actorId, ["OWNER", "ADMIN"], (tx) =>
    tx.equipment.findMany({
      where: { active: true, ...carwashEquipmentWhere },
      orderBy: { name: "asc" },
      select: { id: true, name: true, bay: { select: { identifier: true } } },
    }),
  );
}

export const carwashProblemInput = z
  .object({
    bayId: optionalId,
    equipmentId: optionalId,
    problem: z.enum(COMMON_CARWASH_PROBLEMS),
    impact: z.enum(["AVAILABLE", "UNAVAILABLE", "UNKNOWN"]),
    details: z.string().trim().max(1500).default(""),
  })
  .refine(
    (value) => !!value.bayId !== !!value.equipmentId,
    "Choose either a bay or equipment item.",
  )
  .refine(
    (value) => value.problem !== "Other" || value.details.length > 0,
    "Describe the problem when choosing Other.",
  );

/** Reuses the existing audited ticket creation and manager review lifecycle. */
export async function reportCarwashProblem(actorId: string, input: unknown) {
  const data = carwashProblemInput.parse(input);
  return createTicket(actorId, {
    bayId: data.bayId,
    equipmentId: data.equipmentId,
    title: data.problem === "Other" ? data.details.slice(0, 160) : data.problem,
    description: `${impactPrefix}${CUSTOMER_IMPACTS[data.impact]}\n\n${data.details || data.problem}`,
    priority: data.impact === "UNAVAILABLE" ? "HIGH" : "NORMAL",
    targetDate: businessDate(),
    assignedId: null,
    vendorId: null,
  });
}
