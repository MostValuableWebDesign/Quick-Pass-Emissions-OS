"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentUser } from "@/lib/access";
import { BusinessError } from "@/modules/phase2";
import { saveCertificateMonitorSchedule } from "@/modules/automation/certificate-monitor-schedule";
import type { ActionState } from "./actions";

export async function saveCertificateMonitorScheduleAction(
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  try {
    const actor = await currentUser();
    await saveCertificateMonitorSchedule(actor.id, {
      revision: form.get("revision"),
      enabled: form.get("enabled") === "true",
      intervalHours: Number(form.get("intervalHours")),
      time: form.has("time") ? form.get("time") || null : undefined,
      stationId: form.get("stationId") || undefined,
    });
    revalidatePath("/automation");
    revalidatePath("/automation/reminders");
    revalidatePath("/dashboard");
    revalidatePath("/certificates");
    revalidatePath("/operations");
    return { ok: true, message: "Saved successfully." };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof BusinessError
          ? error.message
          : error instanceof z.ZodError
            ? "Choose daily, every 4 hours, or every hour."
            : "Could not save the certificate check schedule.",
    };
  }
}
