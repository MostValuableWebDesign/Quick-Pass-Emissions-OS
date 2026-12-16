import { requireRole } from "@/lib/require-role";
import { createSelectedPayrollPdf } from "@/modules/payroll/weekly-report";
import { BusinessError } from "@/modules/phase2";
import { z } from "zod";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const actor = await requireRole(["OWNER"]);
  const searchParams = new URL(request.url).searchParams;
  const start = searchParams.get("start");
  const end = searchParams.get("end");
  if (!start || !end) {
    return new Response("Select a payroll date or range before downloading.", { status: 400 });
  }

  try {
    const { payload, bytes } = await createSelectedPayrollPdf(actor.id, {
      start,
      end,
      date: end,
    });
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="Quick-Pass-Payroll-${payload.period.start}-to-${payload.period.end}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return new Response("Choose valid payroll dates ending today or earlier.", { status: 400 });
    }
    if (error instanceof BusinessError) {
      return new Response(error.message, { status: 400 });
    }
    throw error;
  }
}
