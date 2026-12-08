"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/require-role";
import { TenantScopeError } from "@/lib/tenancy/context";
import { BusinessError } from "@/modules/phase2";
import {
  connectAndVerifyGcafStation,
  requestManualGcafSetup,
  resetEnvironmentGcafCredentials,
  retryGcafImportPart,
  updateEnvironmentGcafCredentials,
  type GcafSetupView,
} from "@/modules/gcaf/connection-service";

export type GcafSetupActionResult = {
  ok: boolean;
  message?: string;
  state?: GcafSetupView;
};

function handleError(error: unknown, fallback: string): GcafSetupActionResult {
  if (error instanceof z.ZodError) {
    return { ok: false, message: error.issues[0]?.message || "Check your entries." };
  }
  if (error instanceof BusinessError || error instanceof TenantScopeError) {
    return { ok: false, message: error.message };
  }
  console.error("GCAF setup action failed", error instanceof Error ? error.name : "");
  return { ok: false, message: fallback };
}

export async function connectGcafStationAction(input: {
  stationId: string;
  stationNumber: string;
  analyzer: string;
  username: string;
  password: string;
  providerKind: "LIVE" | "TEST_PROVIDER";
  testScenario?: string;
}): Promise<GcafSetupActionResult> {
  try {
    const user = await requireRole(["OWNER"]);
    const state = await connectAndVerifyGcafStation(user.id, input);
    revalidatePath("/", "layout");
    return {
      ok: state.status === "READY",
      message:
        state.status === "READY"
          ? "Station verified and initial GCAF data imported."
          : (state.lastError ?? "GCAF setup needs attention."),
      state,
    };
  } catch (error) {
    return handleError(error, "GCAF station verification could not be completed.");
  }
}

export async function updateEnvironmentGcafCredentialsAction(input: {
  stationId: string;
  username: string;
  password: string;
}): Promise<{ ok: boolean; message?: string }> {
  try {
    const user = await requireRole(["OWNER"]);
    const result = await updateEnvironmentGcafCredentials(user.id, input);
    revalidatePath("/", "layout");
    return result;
  } catch (error) {
    const result = handleError(error, "GCAF login could not be updated.");
    return { ok: false, message: result.message };
  }
}

export async function resetEnvironmentGcafCredentialsAction(input: {
  stationId: string;
}): Promise<{ ok: boolean; message?: string }> {
  try {
    const user = await requireRole(["OWNER"]);
    const result = await resetEnvironmentGcafCredentials(user.id, input);
    revalidatePath("/", "layout");
    return result;
  } catch (error) {
    const result = handleError(error, "GCAF login could not be reset.");
    return { ok: false, message: result.message };
  }
}

export async function retryGcafImportAction(input: {
  stationId: string;
  part: "certificates" | "inspections" | "all";
}): Promise<GcafSetupActionResult> {
  try {
    const user = await requireRole(["OWNER"]);
    const state = await retryGcafImportPart(user.id, input);
    revalidatePath("/", "layout");
    return {
      ok: state.status === "READY",
      message:
        state.status === "READY"
          ? "Retry succeeded. Both GCAF data sources are ready."
          : (state.lastError ?? "Retry finished with remaining issues."),
      state,
    };
  } catch (error) {
    return handleError(error, "Retry could not be completed.");
  }
}

export async function requestManualGcafSetupAction(input: {
  stationId: string;
  note: string;
}): Promise<GcafSetupActionResult> {
  try {
    const user = await requireRole(["OWNER"]);
    const state = await requestManualGcafSetup(user.id, input);
    revalidatePath("/", "layout");
    return {
      ok: true,
      message: "Setup request saved. You can return here whenever your credentials are ready.",
      state,
    };
  } catch (error) {
    return handleError(error, "Setup request could not be saved.");
  }
}
