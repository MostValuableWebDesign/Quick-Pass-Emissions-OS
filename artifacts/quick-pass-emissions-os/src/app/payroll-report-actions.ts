"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentUser } from "@/lib/access";
import { BusinessError } from "@/modules/phase2";
import {
  createCorrectedWeeklyPayrollReport,
  generateLatestPayrollReport,
  requestWeeklyPayrollReportEmail,
} from "@/modules/payroll/weekly-report";
import type { ActionState } from "./actions";

async function reportAction(work: (actorId: string, actorEmail: string) => Promise<string>) {
  const actor = await currentUser();
  try {
    const message = await work(actor.id, actor.email);
    revalidatePath("/payroll");
    revalidatePath("/payroll/reports");
    return { ok: true, message } satisfies ActionState;
  } catch (error) {
    revalidatePath("/payroll");
    revalidatePath("/payroll/reports");
    return {
      ok: false,
      message:
        error instanceof BusinessError
          ? error.message
          : error instanceof z.ZodError
            ? "Choose a valid payroll report."
            : "The payroll report could not be updated. Refresh and try again.",
    } satisfies ActionState;
  }
}

export async function generateLatestPayrollReportAction(previous: ActionState, form: FormData) {
  void previous;
  void form;
  return reportAction(async (actorId) => {
    const report = await generateLatestPayrollReport(actorId);
    return `PDF ready for ${report.weekStart} through ${report.weekEnd}.`;
  });
}

export async function createCorrectedPayrollReportAction(
  previous: ActionState,
  form: FormData,
) {
  void previous;
  return reportAction(async (actorId) => {
    const reportId = z.string().min(1).max(100).parse(form.get("reportId"));
    const report = await createCorrectedWeeklyPayrollReport(actorId, reportId);
    return `Corrected copy v${report.revision} is ready. The previous version was kept, and no email was sent.`;
  });
}

export async function emailPayrollReportAction(_previous: ActionState, form: FormData) {
  return reportAction(async (actorId, actorEmail) => {
    const reportId = z.string().min(1).max(100).parse(form.get("reportId"));
    const result = await requestWeeklyPayrollReportEmail(actorId, reportId);
    if (result === "accepted") return `PDF accepted for delivery to ${actorEmail}.`;
    if (result === "already-sent") return "This report was already accepted for delivery.";
    if (result === "queued")
      return "The email is queued for retry. The PDF is still available to download.";
    if (result === "failed")
      throw new BusinessError(
        "The email could not be confirmed. Check your inbox before retrying; the PDF is still available to download.",
      );
    throw new BusinessError("The email could not be sent. Refresh and check the report status.");
  });
}
