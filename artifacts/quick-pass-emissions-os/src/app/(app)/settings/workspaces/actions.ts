"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentUser } from "@/lib/access";
import { systemDb } from "@/lib/system-db";
import type { ActionState } from "@/app/actions";
import { BusinessInvitationError, inviteBusinessOwner } from "@/modules/setup/business-invitation";
import { canProvisionBusiness } from "@/modules/setup/provisioning-access";

export async function createWorkspaceOwnerInvitation(
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const actor = await currentUser();
  if (!canProvisionBusiness(actor))
    return { ok: false, message: "Only a Quick Pass Owner can create a preview workspace." };

  try {
    const input = z
      .object({
        businessName: z.string().trim().min(2, "Enter a business name.").max(120),
        ownerName: z.string().trim().min(2, "Enter the owner's name.").max(160),
        ownerEmail: z.email("Enter a valid owner email.").max(254),
      })
      .parse(Object.fromEntries(form));
    const invitation = await inviteBusinessOwner(systemDb, input, {
      userId: actor.id,
      businessId: actor.businessId,
    });
    revalidatePath("/settings/account");
    return {
      ok: true,
      message: "Workspace created. Share this private link with its Owner; no email was sent.",
      invite: invitation.invitePath,
    };
  } catch (error) {
    if (error instanceof z.ZodError)
      return { ok: false, message: error.issues[0]?.message ?? "Check your entries." };
    if (error instanceof BusinessInvitationError) return { ok: false, message: error.message };
    console.error(
      "Workspace invitation failed",
      error instanceof Error ? error.name : "UnknownError",
    );
    return {
      ok: false,
      message: "The workspace could not be created. Check the details and try again.",
    };
  }
}
