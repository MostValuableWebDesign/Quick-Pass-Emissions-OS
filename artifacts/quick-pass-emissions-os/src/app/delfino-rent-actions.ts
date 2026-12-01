"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/access";
import { BusinessError } from "@/modules/phase2";
import {
  clearDelfinoRentReminder,
  readDelfinoRentReminder,
} from "@/modules/dashboard/delfino-rent-reminder";

export async function readDelfinoRentReminderAction() {
  const actor = await currentUser();
  return readDelfinoRentReminder(actor.id);
}

export async function clearDelfinoRentReminderAction(
  _: { ok: boolean; message: string; month?: string },
  formData: FormData,
) {
  const actor = await currentUser();
  const month = String(formData.get("month") ?? "");
  try {
    await clearDelfinoRentReminder(actor.id, month);
    revalidatePath("/", "layout");
    return { ok: true, message: "Reminder cleared.", month };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof BusinessError
          ? error.message
          : "Could not update the rent reminder. Refresh and try again.",
    };
  }
}
