import { z } from "zod";
import { readAsActor } from "@/lib/read-as-actor";
import { audit, requireRule } from "../phase2";
import { readCertificatePortalStatusFrom } from "../certificates/portal";
import { automation } from "./transaction";

export const CERTIFICATE_SCHEDULE_ID = "certificate-alerts";
const scheduleInput = z.object({
  revision: z.coerce.number().int().min(0),
  enabled: z.boolean(),
  intervalHours: z.union([z.literal(1), z.literal(4), z.literal(24)]),
});

export async function certificateMonitorScheduleSettings(actorId: string) {
  return readAsActor(actorId, ["OWNER"], async (tx) => {
    const portal = await readCertificatePortalStatusFrom(tx);
    return {
      schedule: await tx.certificateAlertSchedule.findUnique({
        where: { id: CERTIFICATE_SCHEDULE_ID },
      }),
      threshold: portal.threshold,
      portal: { connected: portal.connected, checkedAt: portal.checkedAt, error: portal.error },
    };
  });
}

export async function saveCertificateMonitorSchedule(actorId: string, raw: unknown) {
  const value = scheduleInput.parse(raw);
  return automation(actorId, ["OWNER"], async (tx) => {
    const portal = await readCertificatePortalStatusFrom(tx);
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
    const schedule = old
      ? await tx.certificateAlertSchedule.update({
          where: { id: CERTIFICATE_SCHEDULE_ID },
          data: {
            enabled: value.enabled,
            intervalHours: value.intervalHours,
            revision: { increment: 1 },
            updatedBy: actorId,
          },
        })
      : await tx.certificateAlertSchedule.create({
          data: {
            id: CERTIFICATE_SCHEDULE_ID,
            enabled: value.enabled,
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
