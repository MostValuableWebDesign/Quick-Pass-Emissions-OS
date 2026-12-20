import { notFound } from "next/navigation";
import { requireRole } from "@/lib/require-role";
import { BusinessError } from "@/modules/phase2";
import {
  getWeeklyPayrollReport,
  weeklyPayrollPdfFilename,
} from "@/modules/payroll/weekly-report";
import { createWeeklyPayrollPdf } from "@/modules/payroll/weekly-report-pdf";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ reportId: string }> }) {
  const actor = await requireRole(["OWNER"]);
  const { reportId } = await context.params;
  try {
    const report = await getWeeklyPayrollReport(actor.id, reportId);
    const bytes = await createWeeklyPayrollPdf(report.payload, {
      revision: report.revision,
      correctedCopy: report.source === "CORRECTED",
    });
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${weeklyPayrollPdfFilename(report)}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof BusinessError) notFound();
    throw error;
  }
}
