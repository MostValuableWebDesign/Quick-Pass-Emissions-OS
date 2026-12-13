"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/require-role";
import { saveWorkspaceSchedule, setWorkspaceScheduleEnabled } from "@/modules/schedules/workspace";
import { BusinessError } from "@/modules/phase2";
import type { ActionState } from "./actions";

export async function saveWorkspaceScheduleAction(
  _state: ActionState,
  form: FormData,
): Promise<ActionState> {
  const actor = await requireRole(["OWNER"]);
  try {
    await saveWorkspaceSchedule(actor.id, {
      kind: form.get("kind"),
      enabled: form.get("enabled") === "true",
      time: form.get("time"),
      weekdays: form.getAll("weekdays").map(Number),
      businessDay: Number(form.get("businessDay")),
      version: Number(form.get("version")),
    });
    revalidatePath("/automation");
    revalidatePath("/emissions/georgia-weekly-brief");
    return { ok: true, message: "Schedule saved." };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof BusinessError
          ? error.message
          : error instanceof z.ZodError
            ? error.issues[0].message
            : "The schedule could not be saved.",
    };
  }
}

export async function setWorkspaceScheduleEnabledAction(
  _state: ActionState,
  form: FormData,
): Promise<ActionState> {
  const actor = await requireRole(["OWNER"]);
  try {
    await setWorkspaceScheduleEnabled(actor.id, {
      kind: form.get("kind"),
      enabled: form.get("enabled") === "true",
      version: Number(form.get("version")),
    });
    revalidatePath("/automation");
    revalidatePath("/emissions/georgia-weekly-brief");
    return { ok: true, message: "Schedule saved." };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof BusinessError
          ? error.message
          : error instanceof z.ZodError
            ? error.issues[0].message
            : "The schedule could not be saved.",
    };
  }
}
