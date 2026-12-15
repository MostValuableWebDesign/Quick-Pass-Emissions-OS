"use server";

import { currentUser } from "@/lib/access";
import { businessDate } from "@/lib/time";
import type { readDelfinoRentReminder } from "@/modules/dashboard/delfino-rent-reminder";
import { RETIRED_WASH_MESSAGE } from "@/lib/product-scope";

export async function readDelfinoRentReminderAction(): Promise<
  Awaited<ReturnType<typeof readDelfinoRentReminder>>
> {
  await currentUser();
  return {
    month: businessDate().slice(0, 7),
    date: null,
    pendingCount: 0,
    nextRefreshAt: new Date(Date.now() + 86400000).toISOString(),
  };
}

export async function clearDelfinoRentReminderAction(
  _: { ok: boolean; message: string; month?: string },
  formData: FormData,
): Promise<{ ok: boolean; message: string; month?: string }> {
  await currentUser();
  const month = String(formData.get("month") ?? "");
  return { ok: false, message: RETIRED_WASH_MESSAGE, month };
}
