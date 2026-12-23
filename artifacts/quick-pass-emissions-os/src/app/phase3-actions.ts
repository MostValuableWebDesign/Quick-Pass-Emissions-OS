"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentUser } from "@/lib/access";
import { fields } from "@/lib/validation";
import { BusinessError } from "@/modules/phase3";
import * as maintenance from "@/modules/maintenance/service";
import type { ActionState } from "./actions";
async function perform(work: (actorId: string) => Promise<unknown>): Promise<ActionState> {
  const actor = await currentUser();
  try {
    await work(actor.id);
    revalidatePath("/", "layout");
    return { ok: true, message: "Saved successfully." };
  } catch (error) {
    if (error instanceof BusinessError) return { ok: false, message: error.message };
    if (error instanceof z.ZodError)
      return { ok: false, message: error.issues[0]?.message ?? "Check your entries." };
    return {
      ok: false,
      message: "Unable to save. Check your entries and connection, then refresh and try again.",
    };
  }
}
export async function saveVendor(_: ActionState, form: FormData) {
  return perform((actor) =>
    maintenance.saveVendor(actor, { ...fields(form), active: form.get("active") === "true" }),
  );
}
export async function addUnverifiedVendor(_: ActionState, form: FormData) {
  return perform((actor) => maintenance.addUnverifiedVendor(actor, fields(form)));
}
export async function saveEquipment(_: ActionState, form: FormData) {
  return perform((actor) =>
    maintenance.saveEquipment(actor, {
      ...fields(form),
      // The registry omits status. Let the service preserve an existing
      // status or default a new asset to active.
      active: form.has("active")
        ? z.enum(["true", "false"]).parse(form.get("active")) === "true"
        : undefined,
    }),
  );
}
export async function equipmentDowntime(_: ActionState, form: FormData) {
  return perform((actor) => maintenance.equipmentDowntime(actor, fields(form)));
}
export async function createTicket(_: ActionState, form: FormData) {
  return perform((actor) => maintenance.createTicket(actor, fields(form)));
}
export async function updateTicket(_: ActionState, form: FormData) {
  return perform((actor) => maintenance.updateTicket(actor, fields(form)));
}
export async function assignTicket(_: ActionState, form: FormData) {
  return perform((actor) => maintenance.assignTicket(actor, fields(form)));
}
export async function saveVendorAddress(_: ActionState, form: FormData) {
  return perform((actor) => maintenance.saveVendorAddress(actor, fields(form)));
}
