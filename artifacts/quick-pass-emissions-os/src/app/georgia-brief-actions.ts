"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/access";
import type { ActionState } from "./actions";
import { briefPath, briefStatusPath } from "@/modules/georgia-brief/rules";
import { BriefError, retryWeeklyBrief } from "@/modules/georgia-brief/service";

export async function retryGeorgiaBrief(): Promise<ActionState> {
  await currentUser();
  try {
    const result = await retryWeeklyBrief();
    revalidatePath(briefStatusPath);
    revalidatePath(briefPath);
    switch (result.status) {
      case "published":
        return { ok: true, message: "Weekly brief published." };
      case "already-published":
        return { ok: true, message: "This week’s issue is already published." };
      case "already-running":
      case "lease-lost":
        return { ok: true, message: "Another check is handling this week." };
      case "not-due":
        return { ok: false, message: "The next check is due Monday at 8:00 AM Eastern." };
      case "incomplete":
        return { ok: false, message: "Verification is incomplete. The scheduled job will retry." };
    }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof BriefError ? error.message : "The weekly check could not start.",
    };
  }
}
