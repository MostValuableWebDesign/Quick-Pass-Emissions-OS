"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/require-role";
import type { ActionState } from "./actions";
import {
  saveLowVolumeSettings,
  setLowVolumeAlertEnabled,
} from "@/modules/automation/low-volume";

export async function saveLowVolumeAlert(
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const actor = await requireRole(["OWNER"]);
  try {
    await saveLowVolumeSettings(actor.id, {
      active: form.get("active") === "on",
      email: String(form.get("email") ?? "").trim(),
      threshold: Number(String(form.get("threshold") ?? "")),
      employeeId: String(form.get("employeeId") ?? ""),
      recommendation: String(form.get("recommendation") ?? ""),
    });
    revalidatePath("/automation");
    return { ok: true, message: "Staffing alert settings saved." };
  } catch {
    return {
      ok: false,
      message:
        "Could not save. Check the threshold, active employee, recommendation, and email.",
    };
  }
}

export async function setLowVolumeAlertEnabledAction(
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const actor = await requireRole(["OWNER"]);
  try {
    await setLowVolumeAlertEnabled(actor.id, form.get("active") === "true");
    revalidatePath("/automation");
    revalidatePath("/automation/reminders");
    revalidatePath("/dashboard");
    return { ok: true, message: "Staffing alert status saved." };
  } catch {
    return {
      ok: false,
      message:
        "Set up an active employee, threshold, and contact email before enabling alerts.",
    };
  }
}
