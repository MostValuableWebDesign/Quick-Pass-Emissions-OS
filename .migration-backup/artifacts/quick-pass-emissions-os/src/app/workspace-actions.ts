"use server";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { manager } from "@/lib/access";
import { db } from "@/lib/db";
import { id } from "@/lib/validation";
import { verifiedStationIds } from "@/lib/tenancy/stations";
import { TenantScopeError } from "@/lib/tenancy/context";
import { currentScope, memberScope, STATION_COOKIE } from "@/lib/tenancy/scope";
import type { ActionState } from "./actions";

function failure(error: unknown): ActionState {
  if (error instanceof TenantScopeError) return { ok: false, message: error.message };
  if (error instanceof z.ZodError) return { ok: false, message: "Check your selection." };
  if (error instanceof Error && /^(Only|Choose|You )/.test(error.message))
    return { ok: false, message: error.message };
  return { ok: false, message: "Unable to save. Refresh and try again." };
}

/** Switch the active station. The choice is re-verified against current grants on every use. */
export async function selectStation(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const actor = await manager();
    const stationId = id.parse(form.get("stationId"));
    const scope = await memberScope(actor.id, stationId);
    if (scope.activeStationId !== stationId)
      throw new TenantScopeError("That station is not available to your account.");
    (await cookies()).set(STATION_COOKIE, stationId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 180,
    });
    revalidatePath("/", "layout");
    return { ok: true, message: "Station switched." };
  } catch (error) {
    return failure(error);
  }
}

/**
 * Owner-only: give a manager every station, or only the chosen ones, and decide whether they
 * may use business-wide records (invoices, payroll, finance, marketing).
 */
export async function setManagerStationAccess(
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  try {
    const actor = await manager();
    if (actor.role !== "OWNER") throw new Error("Only an owner may change station access.");
    const userId = id.parse(form.get("id"));
    const allStations = form.get("allStations") === "on";
    const businessWideAccess = form.get("businessWideAccess") === "on";
    const stationIds = allStations
      ? []
      : await verifiedStationIds(form.getAll("stationIds").map(String));
    if (!allStations && !stationIds.length)
      throw new Error("Choose at least one station, or allow all stations.");
    const scope = await currentScope();
    await db.$transaction(async (tx) => {
      // Scoped read: a user ID from another business is simply not found.
      const target = await tx.user.findFirst({
        where: { id: userId, role: "ADMIN" },
        select: { id: true },
      });
      if (!target) throw new Error("Choose a manager in this business.");
      await tx.user.update({
        where: { id: target.id },
        data: { allStations, businessWideAccess },
      });
      await tx.userStationAccess.deleteMany({ where: { userId: target.id } });
      if (stationIds.length)
        await tx.userStationAccess.createMany({
          data: stationIds.map((stationId) => ({ userId: target.id, stationId })),
        });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: "MANAGER_STATION_ACCESS",
          entityId: target.id,
          details: { allStations, stationIds, businessWideAccess, businessId: scope.businessId },
        },
      });
    });
    revalidatePath("/settings/account");
    return {
      ok: true,
      message: "Access saved. It applies on the manager's next page load.",
    };
  } catch (error) {
    return failure(error);
  }
}
