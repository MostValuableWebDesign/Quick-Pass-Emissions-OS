"use server";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/require-role";
import { manageConnection } from "@/modules/gcaf/independent/service";
import type { ConnectionCommand } from "@/modules/gcaf/independent/contract";

export async function manageSyntheticConnection(command: ConnectionCommand) {
  const user = await requireRole(["OWNER"]);
  try {
    const event = await manageConnection(user.id, command);
    revalidatePath("/settings/gcaf");
    return { event };
  } catch {
    return { event: "UNAVAILABLE" };
  }
}
