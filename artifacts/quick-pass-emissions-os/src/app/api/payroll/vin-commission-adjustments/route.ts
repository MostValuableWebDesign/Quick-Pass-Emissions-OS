import { z } from "zod";
import { currentUser } from "@/lib/access";
import { BusinessError } from "@/modules/phase2";
import { approveVinCommissionAdjustment } from "@/modules/payroll/vin-commission-adjustments";
import {
  recordVinCommissionAdjustmentInPayroll,
  recordVinCommissionCorrectionInPayroll,
  reverseVinCommissionAdjustment,
  reviewVinCommissionAdjustmentCorrection,
} from "@/modules/payroll/vin-commission-adjustment-ledger";
import { id } from "@/lib/validation";

export const runtime = "nodejs";

const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

export async function POST(request: Request) {
  const origins = [new URL(request.url).origin];
  if (process.env.BETTER_AUTH_URL)
    origins.push(new URL(process.env.BETTER_AUTH_URL).origin);
  if (process.env.NODE_ENV === "development" && process.env.REPLIT_DEV_DOMAIN)
    origins.push(`https://${process.env.REPLIT_DEV_DOMAIN}`);
  if (!origins.includes(request.headers.get("origin") || ""))
    return reply({ error: "Forbidden" }, 403);
  const actor = await currentUser();
  if (actor.role !== "OWNER")
    return reply(
      { error: "Only an owner can approve a commission adjustment." },
      403,
    );
  try {
    const limit = 8_000;
    if (Number(request.headers.get("content-length") || 0) > limit)
      return reply({ error: "Adjustment request is too large." }, 413);
    const reader = request.body?.getReader();
    if (!reader) return reply({ error: "Missing request." }, 400);
    let size = 0;
    const chunks: Uint8Array[] = [];
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
          await reader.cancel();
          return reply({ error: "Adjustment request is too large." }, 413);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const body = z
      .discriminatedUnion("action", [
        z.object({
          action: z.literal("APPROVE"),
          payrollLineId: id,
          sourceDigest: z.string().regex(/^[a-f0-9]{64}$/),
          reason: z.string().trim().min(1).max(1000),
        }),
        z.object({
          action: z.literal("INCLUDE"),
          adjustmentId: id,
          payrollDraftId: id,
        }),
        z.object({
          action: z.literal("REVERSE"),
          adjustmentId: id,
          reason: z.string().trim().min(1).max(1000),
        }),
        z.object({
          action: z.literal("REVIEW_CORRECTION"),
          reversalId: id,
          reason: z.string().trim().min(1).max(1000),
        }),
        z.object({
          action: z.literal("INCLUDE_CORRECTION"),
          reversalId: id,
          payrollDraftId: id,
        }),
      ])
      .parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    const result =
      body.action === "APPROVE"
        ? await approveVinCommissionAdjustment(actor.id, body)
        : body.action === "INCLUDE"
          ? await recordVinCommissionAdjustmentInPayroll(actor.id, body)
          : body.action === "REVERSE"
            ? await reverseVinCommissionAdjustment(actor.id, body)
            : body.action === "REVIEW_CORRECTION"
              ? await reviewVinCommissionAdjustmentCorrection(actor.id, body)
              : await recordVinCommissionCorrectionInPayroll(actor.id, body);
    return reply(result);
  } catch (error) {
    return reply(
      {
        error:
          error instanceof BusinessError
            ? error.message
            : error instanceof z.ZodError
              ? "Check the selected adjustment and reason."
              : "The adjustment could not be approved. Refresh and review it again.",
      },
      error instanceof BusinessError ? 403 : 400,
    );
  }
}
