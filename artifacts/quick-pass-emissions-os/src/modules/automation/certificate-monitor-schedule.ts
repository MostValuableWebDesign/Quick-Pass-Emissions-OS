import { z } from "zod";
import { addDays, businessDate, dueInstant } from "@/lib/time";
import { currentScope } from "@/lib/tenancy/scope";
import { timeString } from "@/lib/validation";
import { certificateMonitorWindowOpen } from "./certificate-email-rules";
import { readAsActor } from "@/lib/read-as-actor";
import { audit, requireRule } from "../phase2";
import { readCertificatePortalStatusFrom } from "../certificates/portal";
import { automation } from "./transaction";

export const CERTIFICATE_SCHEDULE_ID = "certificate-alerts";
const scheduleInput = z.object({
  revision: z.coerce.number().int().min(0),
  enabled: z.boolean(),
  intervalHours: z.union([z.literal(1), z.literal(4), z.literal(24)]),
  time: timeString
    .refine((time) => time >= "08:00" && time < "17:00")
    .nullable()
    .optional(),
  stationId: z.string().min(1).optional(),
});

export function nextCertificateCheck(
  from: Date,
  time: string | null,
  intervalHours: number,
  closed = new Set<string>(),
) {
  for (let offset = 0; offset < 30; offset++) {
    const day = addDays(businessDate(from), offset);
    if (closed.has(day)) continue;
    const first = dueInstant(day, time ?? "08:00");
    if (!time && certificateMonitorWindowOpen(from, false) && offset === 0) return from;
    for (let hour = 0; hour < 11; hour += intervalHours) {
      const due = new Date(first.getTime() + hour * 3_600_000);
      if (due >= from && certificateMonitorWindowOpen(due, false)) return due;
    }
  }
  return dueInstant(addDays(businessDate(from), 30), "08:00");
}

export async function certificateMonitorScheduleSettings(actorId: string) {
  return readAsActor(actorId, ["OWNER"], async (tx) => {
    const portal = await readCertificatePortalStatusFrom(tx);
    return {
      schedule: await tx.certificateAlertSchedule.findUnique({
        where: { id: CERTIFICATE_SCHEDULE_ID },
      }),
      threshold: portal.threshold,
      portal: { connected: portal.connected, checkedAt: portal.checkedAt, balance: portal.balance, error: portal.error },
    };
  });
}

export async function saveCertificateMonitorSchedule(actorId: string, raw: unknown) {
  const value = scheduleInput.parse(raw);
  return automation(actorId, ["OWNER"], async (tx) => {
    const portal = await readCertificatePortalStatusFrom(tx);
    const scope = await currentScope();
    requireRule(
      !value.stationId || (portal.connected && value.stationId === scope.activeStationId),
      "Choose the verified certificate station.",
    );
    requireRule(
      !value.enabled || portal.connected,
      "GCAF not connected. Connect the station before enabling background checks.",
    );
    const old = await tx.certificateAlertSchedule.findUnique({
      where: { id: CERTIFICATE_SCHEDULE_ID },
    });
    requireRule(
      (old?.revision ?? 0) === value.revision,
      "The schedule changed. Refresh and try again.",
    );
    const time = value.time === undefined ? (old?.time ?? null) : value.time;
    const stationId = value.stationId ?? old?.stationId ?? scope.activeStationId;
    const nextDueAt = value.enabled
      ? nextCertificateCheck(new Date(), time, value.intervalHours)
      : null;
    const schedule = old
      ? await tx.certificateAlertSchedule.update({
          where: { id: CERTIFICATE_SCHEDULE_ID },
          data: {
            enabled: value.enabled,
            time,
            stationId,
            nextDueAt,
            intervalHours: value.intervalHours,
            revision: { increment: 1 },
            updatedBy: actorId,
          },
        })
      : await tx.certificateAlertSchedule.create({
          data: {
            id: CERTIFICATE_SCHEDULE_ID,
            enabled: value.enabled,
            time,
            stationId,
            nextDueAt,
            intervalHours: value.intervalHours,
            updatedBy: actorId,
          },
        });
    if (!schedule.enabled) {
      await tx.certificateAlertSchedule.update({
        where: { id: CERTIFICATE_SCHEDULE_ID },
        data: { leaseToken: null, leaseUntil: null },
      });
    }
    await audit(tx, actorId, "CERTIFICATE_MONITOR_SCHEDULE_REVISED", schedule.id, {
      enabled: schedule.enabled,
      intervalHours: schedule.intervalHours,
      revision: schedule.revision,
    });
    return schedule;
  });
}
