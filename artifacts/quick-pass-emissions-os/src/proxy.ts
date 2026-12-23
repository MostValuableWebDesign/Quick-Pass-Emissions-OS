import { origin as operatorOrigin } from "./modules/platform/boundary";
import { billingEnabled } from "./modules/subscription/boundary";
import { NextResponse, type NextRequest } from "next/server";
import { screens } from "./modules/operations/screens";
import { operationsEnabled, enabled } from "./modules/identity/boundary";

// In the dedicated rehearsal process no legacy action, exported API or public
// token endpoint may fall back to home-user authority. Default runtime is unchanged.
export function proxy(req: NextRequest) {
  // A recovered database can contain still-valid cookies, links and grants
  // revoked after the cutoff. Fence managed and isolated traffic before routing.
  if (process.env.QP_RECOVERY_QUARANTINE)
    return new NextResponse(null, {
      status: 503,
      headers: { "Cache-Control": "private, no-store" },
    });
  const route = req.nextUrl.pathname;
  const platform = route === "/platform" || route.startsWith("/platform/");
  if (
    platform &&
    process.env.QP_IDENTITY_MODE === "isolated" &&
    process.env.QP_PLATFORM !== "isolated"
  )
    return new NextResponse(null, { status: 403 });
  if (platform || process.env.QP_PLATFORM === "isolated") {
    const site = operatorOrigin();
    if (
      !site ||
      req.headers.get("host") !== new URL(site).host ||
      req.headers.has("next-action") ||
      !(
        platform ||
        route.startsWith("/_next/static/") ||
        route.startsWith("/fonts/") ||
        route === "/platform-access.css" ||
        route === "/emissions-os-icon.svg"
      )
    )
      return new NextResponse(null, { status: 404 });
    const out = NextResponse.next();
    out.headers.set("Cache-Control", "private, no-store");
    out.headers.set(
      "Content-Security-Policy",
      "frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
    );
    out.headers.set("Referrer-Policy", "same-origin");
    return out;
  }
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
