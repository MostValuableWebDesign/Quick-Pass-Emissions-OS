import { NextResponse, type NextRequest } from "next/server";
import {
  cookie,
  stage,
  cookieOptions,
  origin,
} from "@/modules/platform/boundary";
import {
  registerOptions,
  authenticationOptions,
  verifyKey,
  login,
  begin,
  finish,
  recovery,
  logout,
  revoke,
  denied,
} from "@/modules/platform/accounts";
import {
  change,
  extend,
  review,
  propose,
  decide,
  ticket,
} from "@/modules/platform/broker";
import { requireAccess as check } from "@/modules/identity/boundary";

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
function receipt(message: string, content: string) {
  return new NextResponse(
    `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Quick Pass OS</title><link rel="stylesheet" href="/platform-access.css"></head>
 <body><main><small>QUICK PASS OS · PLATFORM</small><h1>${message}</h1>${content}</main></body></html>`,
    { headers: { ...headers, "Content-Type": "text/html;charset=utf-8" } },
  );
}
async function fields(req: Request) {
  check(
    req.headers.get("content-type") === "application/x-www-form-urlencoded",
  );
  const reader = req.body?.getReader();
  check(reader);
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.length;
    check(size <= 24576);
    parts.push(chunk.value);
  }
  const params = new URLSearchParams(Buffer.concat(parts).toString("utf8"));
  const features = params.getAll("features");
  params.delete("features");
  const data = Object.fromEntries(params);
  check(params.size === Object.keys(data).length);
  return { data, features };
}
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ command: string }> },
) {
  const site = origin();
  if (
    !site ||
    req.headers.get("host") !== new URL(site).host ||
    req.headers.get("origin") !== site ||
    req.headers.has("next-action")
  )
    return new NextResponse(null, { status: 403, headers });
  const { command } = await params;
  const send = (index = "", notice = "") =>
    new NextResponse(null, {
      status: 303,
      headers: {
        ...headers,
        Location:
          site +
          "/platform" +
          (index ? "/" + index : "") +
          (notice ? "?notice=" + notice : ""),
      },
    });
  const key = req.cookies.get(cookie)?.value ?? "";
  try {
    const { data: f, features } = await fields(req);
    switch (command) {
      case "key-register":
      case "key-login": {
        const { options, handle } =
          command === "key-register"
            ? await registerOptions(key, f.code)
            : await authenticationOptions(f.email, f.password);
        const result = NextResponse.json(options, { headers });
        result.cookies.set("qp-challenge", handle, {
          ...cookieOptions,
          maxAge: 120,
        });
        return result;
      }
      case "key-bind":
      case "key-verify": {
        const token = await verifyKey(
          req.cookies.get("qp-challenge")?.value ?? "",
          f.response,
          command === "key-bind" ? key : undefined,
        );
        const result = NextResponse.json({ verified: true }, { headers });
        result.cookies.set("qp-challenge", "", { ...cookieOptions, maxAge: 0 });
        result.cookies.set(cookie, token, cookieOptions);
        return result;
      }
      case "login": {
        const result = send();
        result.cookies.set(
          cookie,
          await login(f.email, f.password, f.code),
          cookieOptions,
        );
        return result;
      }
      case "recover":
        await recovery(f.email);
        return send("", "mail");
      case "logout": {
        const result = send();
        if (key) await logout(key).catch(() => undefined);
        result.cookies.set(cookie, "", { ...cookieOptions, maxAge: 0 });
        return result;
      }
      case "begin": {
        const start = await begin(f.token, f.password, f.backup);
        check(/^[A-Z2-7]+=*$/i.test(start.secret));
        const response = receipt(
          "Connect an authenticator",
          `<p>Add this private setup key to your authenticator, then enter the six-digit code.</p><code>${start.secret}</code>
 <form method="post" action="/platform/action/finish"><label>Authenticator code<input name="code" required autocomplete="off" inputmode="numeric"></label><button>Verify and enroll</button></form>`,
        );
        response.cookies.set(stage, start.stage, {
          ...cookieOptions,
          maxAge: 600,
        });
        return response;
      }
      case "finish": {
        const result = await finish(
          req.cookies.get(stage)?.value ?? "",
          f.code,
        );
        const response = receipt(
          "Save your recovery codes",
          `<p>Store these one-time codes privately. They will only appear once.</p><pre>${result.codes.join("\n")}</pre><a href="/platform">Continue to dashboard</a>`,
        );
        response.cookies.set(stage, "", { ...cookieOptions, maxAge: 0 });
        response.cookies.set(cookie, result.token, cookieOptions);
        return response;
      }
      case "control":
        await change(key, f);
        return send("1", "saved");
      case "review":
        check(["yes", "no"].includes(f.approve));
        await review(key, { ...f, approve: f.approve === "yes" });
        return send("2", "saved");
      case "extend":
        await extend(key, f);
        return send("3", "saved");
      case "publish": {
        const { code, ...proposal } = f;
        await propose(
          key,
          "PRICE",
          {
            ...proposal,
            features,
            effective: new Date(f.effective + "Z").toISOString(),
            advanced: f.advanced === "on",
          },
          code,
        );
        return send("4", "pending");
      }
      case "invite":
        await propose(key, "INVITE", { email: f.email, role: f.role }, f.code);
        return send("8", "pending");
      case "decide":
        check(["yes", "no"].includes(f.approve));
        await decide(key, f.id, f.approve === "yes", f.code);
        return send("8", "saved");
      case "revoke":
        await revoke(key, f.code, f.id);
        return send("8", "saved");
      case "ticket": {
        const missing = await ticket(key, f);
        if (missing) {
          check(
            missing.every((item) =>
              ["billing", "payroll", "staff", "certificates"].includes(item),
            ),
          );
          return receipt(
            "Setup check",
            `<p>${missing.length ? "Incomplete areas include " + missing.join(", ") : "All four setup checks passed"}.</p><a href="/platform/7">Return to support</a>`,
          );
        }
        return send("7", "saved");
      }
      default:
        throw Error("Unknown action");
    }
  } catch {
    await denied("POST", key).catch(() => undefined);
    return new NextResponse(
      "Request unavailable. Check access, code and request freshness. Return to the previous page and refresh.",
      { status: 403, headers },
    );
  }
}
