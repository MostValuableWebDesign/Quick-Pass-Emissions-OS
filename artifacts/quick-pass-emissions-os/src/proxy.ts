import { billingEnabled } from "./modules/subscription/boundary";
import { NextResponse, type NextRequest } from "next/server";
import { screens } from "./modules/operations/screens";
import { operationsEnabled, enabled } from "./modules/identity/boundary";

// In the dedicated rehearsal process no legacy action, exported API or public
// token endpoint may fall back to home-user authority. Default runtime is unchanged.
export function proxy(req: NextRequest) {
  if (
    process.env.QP_IDENTITY_MODE !== "isolated" ||
    process.env.NODE_ENV === "production"
  )
    return NextResponse.next();
  const path = req.nextUrl.pathname;
  if (!enabled() || req.headers.has("next-action"))
    return new NextResponse(null, { status: 403 });
  if (
    path === "/api/workspace" ||
    (path === "/api/subscription/webhook" &&
      req.method === "POST" &&
      billingEnabled() &&
      req.headers.has("stripe-signature")) ||
    (req.method === "GET" &&
      (path === "/workspace" ||
        path.startsWith("/_next/static/") ||
        path.startsWith("/fonts/") ||
        path === "/emissions-os-icon.svg"))
  )
    return NextResponse.next();
  if (
    req.method === "GET" &&
    operationsEnabled() &&
    screens.some((s) => s.path === path)
  ) {
    const target = req.nextUrl.clone();
    target.pathname = "/workspace";
    return NextResponse.rewrite(target, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  if (req.method === "GET" && ["/", "/login", "/dashboard"].includes(path))
    return NextResponse.redirect(
      new URL("/workspace", process.env.BETTER_AUTH_URL),
    );
  return new NextResponse(null, {
    status: 403,
    headers: { "Cache-Control": "no-store" },
  });
}
