import { z } from "zod";
import { currentUser } from "@/lib/access";
import { BusinessError } from "@/modules/phase2";
import { exportAwaitingVinCommissionAdjustments } from "@/modules/payroll/vin-commission-adjustment-ledger";
import { id } from "@/lib/validation";

export const runtime = "nodejs";

function sameOrigin(request: Request) {
  const origins = [new URL(request.url).origin];
  if (process.env.BETTER_AUTH_URL)
    origins.push(new URL(process.env.BETTER_AUTH_URL).origin);
  if (process.env.NODE_ENV === "development" && process.env.REPLIT_DEV_DOMAIN)
    origins.push(`https://${process.env.REPLIT_DEV_DOMAIN}`);
  return origins.includes(request.headers.get("origin") || "");
}

export async function POST(request: Request) {
  if (!sameOrigin(request))
    return new Response("Forbidden", {
      status: 403,
      headers: { "Cache-Control": "private, no-store" },
    });
  const actor = await currentUser();
  if (actor.role !== "OWNER")
    return new Response("Only an owner can export commission adjustments.", {
      status: 403,
      headers: { "Cache-Control": "private, no-store" },
    });
  const limit = 8_000;
  if (Number(request.headers.get("content-length") || 0) > limit)
    return new Response("Export selection is too large.", {
      status: 413,
      headers: { "Cache-Control": "private, no-store" },
    });
  const reader = request.body?.getReader();
  if (!reader)
    return new Response("Missing export selection.", {
      status: 400,
      headers: { "Cache-Control": "private, no-store" },
    });
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return new Response("Export selection is too large.", {
          status: 413,
          headers: { "Cache-Control": "private, no-store" },
        });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    const input = z
      .object({ adjustmentIds: z.array(id).min(1).max(100) })
      .parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    const result = await exportAwaitingVinCommissionAdjustments(
      actor.id,
      input.adjustmentIds,
    );
    return new Response(result.csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition":
          'attachment; filename="vin-commission-adjustments.csv"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return new Response(
      error instanceof BusinessError
        ? error.message
        : error instanceof z.ZodError
          ? "Check the selected adjustment entries."
          : "Unable to export commission adjustments.",
      {
        status:
          error instanceof BusinessError
            ? 403
            : error instanceof z.ZodError
              ? 400
              : 500,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }
}
