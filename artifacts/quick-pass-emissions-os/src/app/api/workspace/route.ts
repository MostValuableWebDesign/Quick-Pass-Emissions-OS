import { subscription } from "@/modules/subscription/service";
import { setup } from "@/modules/onboarding/service";
import { register } from "@/modules/onboarding/access";
import { operate } from "@/modules/operations/service";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { enabled, requireAccess as check } from "@/modules/identity/boundary";
import {
  beginEnrollment,
  devices,
  limit,
  resetPassword,
  sendChallenge,
  signed,
  verifyAddress,
  verifyFactor,
} from "@/modules/identity/account";
import {
  acceptInvite,
  accountView,
  changeMembership,
  createInvite,
  request,
  roster,
  secret,
  selectWorkspace,
} from "@/modules/identity/membership";
import { provider, readFile, report } from "@/modules/identity/resources";

const email = z.email().max(254).toLowerCase();
const password = z.string().min(12).max(128);
const token = z.string().regex(/^[0-9a-f]{64}$/);
const empty = z.strictObject({});
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
function result(value: unknown = null) {
  return Response.json({ value }, { headers });
}
function withFactor(out: Response, proof = "") {
  out.headers.append(
    "set-cookie",
    `qp-factor=${proof}; HttpOnly; Path=/api/workspace; SameSite=Strict; Max-Age=${proof ? 43200 : 0}`,
  );
  return out;
}
function cookies(response: Response) {
  check(response.ok);
  const out = result();
  for (const cookie of response.headers.getSetCookie())
    out.headers.append("set-cookie", cookie);
  return withFactor(out);
}
// Content-Length is optional. Apply the same bound to chunked uploads.
async function body(req: Request) {
  const reader = req.body?.getReader();
  check(reader);
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size >= 600000) {
      await reader.cancel();
      throw Error();
    }
    parts.push(value);
  }
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts)),
  );
}
async function execute(req: Request) {
  const origin = process.env.BETTER_AUTH_URL!;
  // Next normalizes the loopback address in req.url. Compare the original Host and Origin to the fixed operator URL.
  check(
    enabled() &&
      req.method === "POST" &&
      !req.headers.has("next-action") &&
      (req.headers.get("host") ?? new URL(req.url).host) ===
        new URL(origin).host &&
      req.headers.get("origin") === origin &&
      req.headers.get("content-type")?.split(";")[0] === "application/json" &&
      Number(req.headers.get("content-length") ?? 0) < 600000,
  );
  const { action, ...data } = z
    .record(z.string(), z.unknown())
    .parse(await body(req));
  if (action === "redeem") {
    await register(data);
    return result();
  }
  if (action === "login") {
    const credentials = z.strictObject({ email, password }).parse(data);
    await limit("login:" + credentials.email, 5);
    return cookies(
      await auth.handler(
        new Request(origin + "/api/auth/sign-in/email", {
          method: "POST",
          headers: {
            origin,
            "content-type": "application/json",
            "x-forwarded-for": "127.0.0.1",
          },
          body: JSON.stringify(credentials),
        }),
      ),
    );
  }
  if (action === "resetStart") {
    const v = z.strictObject({ email }).parse(data);
    await sendChallenge(v.email).catch(() => undefined);
    return result();
  }
  if (action === "reset") {
    const v = z.strictObject({ token, password, code: secret }).parse(data);
    await resetPassword(v.token, v.password, v.code);
    return result();
  }
  // Forward only the signed cookie. No client principal, role or workspace header.
  const h = new Headers({ cookie: req.headers.get("cookie") ?? "", origin });
  if (action === "logout")
    return cookies(await auth.api.signOut({ headers: h, asResponse: true }));
  if (action === "view") {
    empty.parse(data);
    const key = await signed(h).catch(() => null);
    return result(key ? await accountView(key) : { stage: "login" });
  }
  const key = await signed(h);
  switch (action) {
    case "subscription":
      return result(await subscription(key, data));
    case "setup":
      return result(await setup(key, data));
    case "operate":
      return result(await operate(key, data));
    case "verifyStart":
      empty.parse(data);
      return result(await sendChallenge(key));
    case "verifyEmail":
      return result(
        await verifyAddress(key, z.strictObject({ token }).parse(data).token),
      );
    case "begin":
      return result(
        await beginEnrollment(
          key,
          z.strictObject({ password }).parse(data).password,
        ),
      );
    case "verify": {
      const { codes, proof } = await verifyFactor(
        key,
        z.strictObject({ code: secret }).parse(data).code,
      );
      return withFactor(result(codes), proof);
    }
    case "devices": {
      const v = z
        .strictObject({ code: secret, device: token.optional() })
        .parse(data);
      return result(await devices(key, v.code, v.device));
    }
    case "switch":
      return result(await selectWorkspace(key, data));
    case "invite":
      return result(await createInvite(key, data));
    case "accept": {
      const v = request.extend({ token, code: secret }).strict().parse(data);
      return result(await acceptInvite(key, v.token, v.nonce, v.code));
    }
    case "change":
      return result(await changeMembership(key, data));
    case "roster":
      return result(await roster(key, request.parse(data).nonce));
    case "report":
    case "export":
      return result(await report(key, data, action === "export"));
    case "file":
      return result(await readFile(key, data));
    case "provider":
      return result(await provider(key, data));
    default:
      throw Error();
  }
}
export async function POST(req: Request) {
  try {
    return await execute(req);
  } catch {
    return Response.json(
      { error: "Access denied or request expired." },
      { status: 403, headers },
    );
  }
}
