"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentUser } from "@/lib/access";
import type { ActionState } from "./actions";
import { briefPath, editorialPath, monday } from "@/modules/georgia-brief/rules";
import {
  BriefError,
  editBrief,
  newBriefItemId,
  refreshBriefSources,
} from "@/modules/georgia-brief/service";

export async function updateGeorgiaBrief(
  _state: ActionState,
  form: FormData,
): Promise<ActionState> {
  await currentUser();
  const kind = form.get("kind");
  try {
    if (kind === "prepare") {
      const requested = form.get("week");
      const result = await refreshBriefSources(requested ? monday.parse(requested) : undefined);
      revalidatePath(editorialPath);
      if (result.status === "not-due")
        return { ok: false, message: "The next draft is due Monday at 8:00 AM Eastern." };
      if (result.status === "already-prepared")
        return { ok: true, message: "A draft or an active source check already exists." };
      return { ok: true, message: "Source checks finished. Review the results below." };
    }
    const week = monday.parse(form.get("week"));
    const version = z
      .string()
      .regex(/^\d+$/)
      .transform(Number)
      .pipe(z.int().nonnegative())
      .parse(form.get("version"));
    let change: unknown;
    switch (kind) {
      case "item":
        change = {
          kind,
          item: {
            id: form.get("itemId") || newBriefItemId(),
            headline: form.get("headline"),
            summary: form.get("summary"),
            audience: form.get("audience"),
            sourceUrl: form.get("sourceUrl"),
            sourceDate: form.get("sourceDate"),
            effectiveDate: form.get("effectiveDate"),
            deadline: form.get("deadline") ?? "",
            action: form.get("action"),
            topic: form.get("topic"),
            priority: form.get("priority"),
          },
        };
        break;
      case "remove":
        change = { kind, itemId: form.get("itemId") };
        break;
      case "review":
        change = { kind, sourceId: form.get("sourceId"), evidence: form.get("evidence") };
        break;
      case "publish":
        change = { kind, confirmQuiet: form.get("confirmQuiet") === "on" };
        break;
      default:
        throw new BriefError("Choose a valid draft action.");
    }
    await editBrief(week, version, change);
    revalidatePath(editorialPath);
    if (kind === "publish") revalidatePath(briefPath);
    return { ok: true, message: kind === "publish" ? "Issue published." : "Draft updated." };
  } catch (error) {
    const message =
      error instanceof BriefError
        ? error.message
        : error instanceof z.ZodError
          ? (error.issues[0]?.message ?? "Check the draft fields.")
          : "The change could not be saved. Check the source configuration or try again.";
    return { ok: false, message };
  }
}
