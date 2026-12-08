import { timingSafeEqual } from "node:crypto";
import { runJobs } from "@/modules/tasks/jobs";
import { forEachBusiness } from "@/lib/tenancy/scope";
import { runWeeklyBriefJob } from "@/modules/georgia-brief/service";
export const runtime = "nodejs";
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  const supplied = request.headers.get("authorization") ?? "";
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(supplied);
  if (
    !secret ||
    secret.length < 32 ||
    actual.length !== expected.length ||
    !timingSafeEqual(actual, expected)
  )
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    // Each business runs in its own verified workspace; one failure does not stop the others.
    const [results, weeklyBrief] = await Promise.all([
      forEachBusiness(() => runJobs().catch(() => ({ failed: true }) as const)),
      runWeeklyBriefJob().catch(() => ({ status: "failed" }) as const),
    ]);
    const failed = results.some((r) => "failed" in r.result && r.result.failed === true);
    return Response.json(
      { businesses: results.length, results: results.map((r) => r.result), weeklyBrief },
      { status: failed ? 500 : 200 },
    );
  } catch {
    return Response.json({ error: "Operations check failed" }, { status: 500 });
  }
}
