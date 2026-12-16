"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { systemDb } from "@/lib/system-db";
import {
  recoverQuickPassWorkspace,
  WorkspaceOwnershipUnverifiedError,
  WorkspaceRecoveryUnavailableError,
} from "@/modules/tenancy/workspace-recovery";

export async function recoverQuickPassWorkspaceAction(form: FormData) {
  if (process.env.NODE_ENV !== "production") redirect("/login?error=workspace");
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login?error=workspace");
  if (form.get("confirm") !== "yes") redirect("/workspace-recovery?status=confirm");
  if (form.get("backupConfirmed") !== "yes") redirect("/workspace-recovery?status=backup");

  let result: Awaited<ReturnType<typeof recoverQuickPassWorkspace>>;
  try {
    result = await recoverQuickPassWorkspace(
      systemDb,
      session.user.id,
      process.env.NODE_ENV === "production",
      process.env,
    );
  } catch (error) {
    if (error instanceof WorkspaceOwnershipUnverifiedError) {
      const total = (values: Record<string, number>) =>
        Object.values(values).reduce((sum, value) => sum + value, 0);
      const summary = new URLSearchParams({
        status: "verification",
        unassigned: String(total(error.report.unassigned)),
        crossBusiness: String(total(error.report.crossBusinessReferences)),
        unverifiedStations: String(total(error.report.unverifiedStationRows)),
        guardTriggers: String(error.report.guard?.guarded ?? 0),
        businessTables: String(error.report.guard?.tables ?? 0),
      });
      redirect(`/workspace-recovery?${summary}`);
    }
    if (error instanceof WorkspaceRecoveryUnavailableError)
      redirect("/workspace-recovery?status=unavailable");
    console.error(
      "Quick Pass workspace recovery failed",
      error instanceof Error ? error.name : "unknown",
    );
    redirect("/workspace-recovery?status=failed");
  }

  if (result.stationIssue) redirect("/workspace-recovery?status=station");
  redirect("/workspace-recovery?status=complete");
}
