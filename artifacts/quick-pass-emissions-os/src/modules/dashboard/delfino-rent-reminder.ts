import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { addDays, businessDate, dueInstant } from "@/lib/time";
import { audit, requireRule } from "@/modules/phase2";
import { automation } from "@/modules/automation/transaction";
import { readAsActor } from "@/lib/read-as-actor";

export const DELFINO_RENT_REMINDER_START_MONTH = "2026-12";
export const DELFINO_RENT_REMINDER_ACTION = "DELFINO_RENT_REMINDER_CLEARED";
const REMINDER_ENTITY_PREFIX = "delfino-rent:";
const monthInput = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a valid rent reminder month.");

export type DelfinoRentReminderSnapshot = {
  month: string | null;
  date: string | null;
  pendingCount: number;
  nextRefreshAt: string;
};

export function pendingDelfinoRentReminderMonths(today: string, clearedEntityIds: string[]) {
  const currentMonth = Temporal.PlainYearMonth.from(today.slice(0, 7));
  let month = Temporal.PlainYearMonth.from(DELFINO_RENT_REMINDER_START_MONTH);
  if (Temporal.PlainYearMonth.compare(currentMonth, month) < 0) return [];

  const cleared = new Set(clearedEntityIds);
  const pending: string[] = [];
  while (Temporal.PlainYearMonth.compare(month, currentMonth) <= 0) {
    const key = month.toString();
    if (!cleared.has(`${REMINDER_ENTITY_PREFIX}${key}`)) pending.push(key);
    month = month.add({ months: 1 });
  }
  return pending;
}

export async function readDelfinoRentReminder(actorId: string, now = new Date()) {
  return readAsActor(actorId, ["OWNER", "ADMIN"], async (tx) => {
    const today = businessDate(now);
    const completions = await tx.auditLog.findMany({
      where: {
        action: DELFINO_RENT_REMINDER_ACTION,
        entityId: { startsWith: "delfino-rent:" },
      },
      select: { entityId: true },
    });
    const pending = pendingDelfinoRentReminderMonths(
      today,
      completions.map((completion) => completion.entityId),
    );
    return {
      month: pending[0] ?? null,
      date: pending[0] ? `${pending[0]}-01` : null,
      pendingCount: pending.length,
      nextRefreshAt: dueInstant(addDays(today, 1), "00:00").toISOString(),
    } satisfies DelfinoRentReminderSnapshot;
  });
}

export function delfinoRentReminderEntityId(month: string) {
  return `${REMINDER_ENTITY_PREFIX}${month}`;
}

export async function clearDelfinoRentReminder(
  actorId: string,
  rawMonth: unknown,
  now = new Date(),
) {
  const month = monthInput.parse(rawMonth);
  const currentMonth = businessDate(now).slice(0, 7);
  requireRule(
    month >= DELFINO_RENT_REMINDER_START_MONTH && month <= currentMonth,
    "This rent reminder is not due yet or is no longer available.",
  );

  const entityId = delfinoRentReminderEntityId(month);
  await automation(actorId, ["OWNER", "ADMIN"], async (tx) => {
    const existing = await tx.auditLog.findFirst({
      where: { action: DELFINO_RENT_REMINDER_ACTION, entityId },
      select: { id: true },
    });
    if (existing) return;
    await audit(tx, actorId, DELFINO_RENT_REMINDER_ACTION, entityId, {
      month,
      reminderOnly: true,
    });
  });
}
