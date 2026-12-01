"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/access";
import { clearDelfinoRentReminder } from "@/modules/dashboard/delfino-rent-reminder";

export async function clearDelfinoRentReminderAction(formData: FormData) {
  const actor = await currentUser();
  await clearDelfinoRentReminder(actor.id, formData.get("month"));
  revalidatePath("/dashboard");
}
