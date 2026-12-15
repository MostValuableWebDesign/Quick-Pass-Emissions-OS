"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/access";
import type { ActionState } from "./actions";
import { briefPath, briefStatusPath } from "@/modules/georgia-brief/rules";
import {
  BriefError,
  retryWeeklyBrief,
  saveBriefCollectionTiming,
} from "@/modules/georgia-brief/service";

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
        return {
          ok: false,
          message: "The shared check is paused or its scheduled time has not arrived.",
        };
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

export async function saveBriefCollectionAction(
  _state: ActionState,
  form: FormData,
): Promise<ActionState> {
  await currentUser();
  try {
    await saveBriefCollectionTiming({
      version: Number(form.get("version")),
      weekday: Number(form.get("weekday")),
      time: form.get("time"),
      enabled: form.get("enabled") === "true",
    });
    revalidatePath(briefStatusPath);
    revalidatePath(briefPath);
    revalidatePath("/automation");
    return { ok: true, message: "Shared collection schedule saved." };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof BriefError ? error.message : "Check the source collection settings.",
    };
  }
}
