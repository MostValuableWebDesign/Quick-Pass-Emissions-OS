import { billingEnabled } from "@/modules/subscription/boundary";
import { accept } from "@/modules/subscription/webhook";

import { intake } from "@/modules/integrations/billing";
import { stripeMode } from "@/modules/integrations/stripe";
// The dealership webhook has its own handler and keys.
export async function POST(request: Request) {
  if (!billingEnabled()) return new Response(null, { status: 404 });
  const signature = request.headers.get("stripe-signature");
  const reader = request.body?.getReader();
  if (
    !signature ||
    !reader ||
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    return new Response(null, { status: 400 });
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 65536) {
        await reader.cancel();
        return new Response(null, { status: 413 });
      }
      parts.push(value);
    }
    await (stripeMode() ? intake : accept)({
      raw: Buffer.concat(parts),
      signature,
    });
    return new Response(null, { status: 202 });
  } catch {
    return new Response(null, { status: 400 });
  }
}
