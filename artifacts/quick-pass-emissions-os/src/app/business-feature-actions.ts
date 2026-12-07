"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/access";
import { BusinessError } from "@/modules/phase2";
import { saveBusinessFeatures } from "@/modules/business-features/policy";
import type { ActionState } from "./actions";

export async function saveBusinessFeaturesAction(
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const actor = await currentUser();
  try {
    await saveBusinessFeatures(actor.id, {
      revision: form.get("revision"),
      employeeManagement: form.get("employeeManagement") === "on",
      staffScheduling: form.get("staffScheduling") === "on",
      payrollTracking: form.get("payrollTracking") === "on",
      commissions: form.get("commissions") === "on",
      staffingAlerts: form.get("staffingAlerts") === "on",
      inspectorCertification: form.get("inspectorCertification") === "on",
      paydayWeekday: form.get("paydayWeekday"),
    });
    revalidatePath("/", "layout");
    revalidatePath("/settings");
    revalidatePath("/dashboard");
    revalidatePath("/operations");
    revalidatePath("/automation/reminders");
    return { ok: true, message: "Business features saved." };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof BusinessError
          ? error.message
          : "Could not save business features. Refresh and try again.",
    };
  }
}
