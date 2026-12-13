"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentUser } from "@/lib/access";
import { BusinessError } from "@/modules/phase2";
import {
  saveCertificateEmailPolicy,
  setCertificateEmailEnabled,
  retryCertificateEmail,
} from "@/modules/automation/certificate-email-settings";
import type { ActionState } from "./actions";

async function perform(work: (id: string) => Promise<unknown>): Promise<ActionState> {
  const actor = await currentUser();
  try {
    await work(actor.id);
    revalidatePath("/automation/reminders");
    revalidatePath("/automation");
    revalidatePath("/dashboard");
    revalidatePath("/certificates");
    revalidatePath("/operations");
    return { ok: true, message: "Saved successfully." };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof BusinessError
          ? error.message
          : error instanceof z.ZodError
            ? "Check the selected recipients and try again."
            : "Unable to save; refresh and try again.",
    };
  }
}
export async function saveCertificateEmailAction(_: ActionState, form: FormData) {
  return perform((id) =>
    saveCertificateEmailPolicy(id, {
      revision: form.get("revision"),
      active: form.get("active") === "true",
      recipients: form.getAll("recipients").map(String),
    }),
  );
}
export async function setCertificateEmailEnabledAction(_: ActionState, form: FormData) {
  return perform((id) =>
    setCertificateEmailEnabled(id, {
      revision: form.get("revision"),
      active: form.get("active") === "true",
    }),
  );
}
export async function retryCertificateEmailAction(_: ActionState, form: FormData) {
  const id = z.string().min(1).max(200).parse(form.get("id"));
  return perform((actorId) => retryCertificateEmail(actorId, id));
}
