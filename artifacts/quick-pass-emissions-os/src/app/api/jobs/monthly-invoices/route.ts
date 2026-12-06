import { timingSafeEqual } from "node:crypto";
import { prepareMonthlyInvoiceDrafts } from "@/modules/finance/monthly-billing";
import { forEachBusiness } from "@/lib/tenancy/scope";

export const runtime = "nodejs";
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (
    !secret ||
    secret.length < 32 ||
    actual.length !== expected.length ||
    !timingSafeEqual(actual, expected)
  )
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    // One run per business workspace; totals keep the scheduler's existing response shape.
    const runs = await forEachBusiness(() => prepareMonthlyInvoiceDrafts());
    const failed = runs.reduce((sum, r) => sum + r.result.failed, 0);
    const body = {
      status: failed ? "needs-attention" : "checked",
      prepared: runs.reduce((sum, r) => sum + r.result.prepared, 0),
      empty: runs.reduce((sum, r) => sum + (r.result.empty ?? 0), 0),
      failed,
      businesses: runs.map((r) => ({ businessId: r.businessId, ...r.result })),
    };
    return Response.json(body, {
      status: failed ? 500 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "Monthly invoice preparation failed." }, { status: 500 });
  }
}
