import { z } from "zod";
import { dateString } from "@/lib/validation";
import { businessDate } from "@/lib/time";
import { employeeExists, financeRoles, phase2, requireRule } from "../phase2";

export const PRESENCE_ACTION = "PAY_PRESENCE_SET";
export const presenceInput = z.object({
  employeeId: z.string().min(1).max(100),
  date: dateString.refine((date) => date <= businessDate(), "Choose today or an earlier date."),
  status: z.enum(["PRESENT", "ABSENT", "AUTO"]),
  expectedId: z.string().max(100).default(""),
  reason: z.string().trim().min(1, "Enter a reason.").max(500),
});
export type PresenceCorrection = {
  id: string;
  employeeId: string;
  date: string;
  status: "PRESENT" | "ABSENT" | "AUTO";
  reason: string;
};
export const presenceKey = (employeeId: string, date: string) => `${employeeId}:${date}`;

export async function savePresence(actorId: string, input: unknown) {
  const value = presenceInput.parse(input);
  return phase2(actorId, financeRoles, async (tx) => {
    requireRule(
      value.status !== "PRESENT",
      "Paid presence requires employee testing activity. Correct the test records or use testing evidence.",
    );
    const employee = await employeeExists(tx, value.employeeId);
    requireRule(employee.user.active, "This employee is inactive.");
    const entityId = presenceKey(value.employeeId, value.date);
    const previous = await tx.auditLog.findFirst({
      where: { action: PRESENCE_ACTION, entityId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    requireRule(
      (previous?.id ?? "") === value.expectedId,
      "Attendance changed in another session. Refresh before saving.",
    );
    const row = await tx.auditLog.create({
      data: {
        actorId,
        action: PRESENCE_ACTION,
        entityId,
        details: {
          employeeId: value.employeeId,
          date: value.date,
          status: value.status,
          reason: value.reason,
          previousId: previous?.id ?? null,
        },
      },
    });
    return {
      id: row.id,
      employeeId: value.employeeId,
      date: value.date,
      status: value.status,
      reason: value.reason,
    };
  });
}
