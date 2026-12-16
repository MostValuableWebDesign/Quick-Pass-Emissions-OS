"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/access";
import { BusinessError } from "@/modules/phase2";
import { saveStationEmissionsProgram } from "@/modules/station/emissions-program-service";
import type { ActionState } from "./actions";

export async function saveStationEmissionsProgramAction(
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const actor = await currentUser();
  try {
    await saveStationEmissionsProgram(actor.id, {
      program: form.get("program"),
    });
    revalidatePath("/settings");
    revalidatePath("/certification-renewals");
    revalidatePath("/dashboard");
    revalidatePath("/automation/reminders");
    return { ok: true, message: "Station emissions program saved." };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof BusinessError
          ? error.message
          : "Could not save the station emissions program. Refresh and try again.",
    };
  }
}
