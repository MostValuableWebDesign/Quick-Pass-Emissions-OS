import { timingSafeEqual } from "node:crypto";
import { prepareMonthlyInvoiceDrafts } from "@/modules/finance/monthly-billing";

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
    const result = await prepareMonthlyInvoiceDrafts();
    return Response.json(result, {
      status: result.failed ? 500 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "Monthly invoice preparation failed." }, { status: 500 });
  }
}
