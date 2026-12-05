import { RETIRED_WASH_MESSAGE } from "@/lib/product-scope";
function retired() {
  return Response.json(
    { error: RETIRED_WASH_MESSAGE, dashboard: "/dashboard" },
    {
      status: 410,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
export const GET = retired;
export const POST = retired;
