"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentUser } from "@/lib/access";
import { BusinessError } from "@/modules/phase4";
import { applyApexVinTransfer, previewApexVinTransfer } from "@/modules/finance/apex-vin-transfer";

const transferInput = z.object({
  manifest: z.string().min(1).max(20_000),
});

const message = (error: unknown) =>
  error instanceof BusinessError
    ? error.message
    : error instanceof z.ZodError
      ? "The transfer file is incomplete or invalid."
      : error instanceof Error &&
          /^(The |A |This |An |Two |Choose )/.test(error.message) &&
          error.message.length <= 180
        ? error.message
        : "Unable to verify the transfer. No changes were made.";

export async function previewApexVinTransferAction(raw: unknown) {
  const actor = await currentUser();
  if (actor.role !== "OWNER") return { ok: false as const, message: "Owner access is required." };
  try {
    const input = transferInput.parse(raw);
    return { ok: true as const, data: await previewApexVinTransfer(actor.id, input.manifest) };
  } catch (error) {
    return { ok: false as const, message: message(error) };
  }
}

export async function applyApexVinTransferAction(raw: unknown) {
  const actor = await currentUser();
  if (actor.role !== "OWNER") return { ok: false as const, message: "Owner access is required." };
  try {
    const input = z
      .object({
        manifest: z.string().min(1).max(20_000),
        expectedVersion: z.number().int().min(0),
      })
      .parse(raw);
    const result = await applyApexVinTransfer(actor.id, input.manifest, input.expectedVersion);
    revalidatePath("/dealerships", "layout");
    revalidatePath("/invoices", "layout");
    revalidatePath("/settings/vin-transfer");
    return { ok: true as const, data: result };
  } catch (error) {
    return { ok: false as const, message: message(error) };
  }
}
