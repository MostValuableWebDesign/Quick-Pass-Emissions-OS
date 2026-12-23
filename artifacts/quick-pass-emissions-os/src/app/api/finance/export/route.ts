import { z } from "zod";
import { requireBusinessWideAccess } from "@/lib/tenancy/scope";
import { TenantScopeError } from "@/lib/tenancy/context";
import { currentUser } from "@/lib/access";
import { exportFinance } from "@/modules/finance/service";
import { BusinessError } from "@/modules/phase4";
import { RETIRED_WASH_MESSAGE } from "@/lib/product-scope";
export async function GET(request: Request) {
  const actor = await currentUser();
  try {
    const query = Object.fromEntries(new URL(request.url).searchParams);
    if (query.dataset === "rental-payments")
      return new Response(RETIRED_WASH_MESSAGE, {
        status: 410,
        headers: { "Cache-Control": "private, no-store" },
      });
    await requireBusinessWideAccess();
    const csv = await exportFinance(actor.id, query);
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="quick-pass-${query.dataset}-${query.start}-${query.end}.csv"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof TenantScopeError)
      return new Response("Export access denied.", {
        status: 403,
        headers: { "Cache-Control": "private, no-store" },
      });
    return new Response(
      error instanceof BusinessError
        ? error.message
        : error instanceof z.ZodError
          ? "Invalid export selection or dates."
          : "Unable to export finance records.",
      {
        status: error instanceof BusinessError ? 403 : error instanceof z.ZodError ? 400 : 500,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }
}
