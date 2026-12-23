// Lifetime is confined to one Playwright test. No Next route or public listener.
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { POST } from "@/app/api/workspace/route";
import { signed } from "@/modules/identity/account";
import { check } from "../identity-design/principal";
import { additional, isolated, mine, register } from "./access";
import { resume, save } from "./wizard";
import { activate, completeLater } from "./provision";

async function handle(request: Request) {
  const { action, ...data } = z
    .record(z.string(), z.unknown())
    .parse(await request.clone().json());
  // Keep the actual Phase 4 validation, origin checks, signed cookies, MFA and
  // recovery flows. Never proxy arbitrary auth or provider paths.
  if (action === "invite") check(data.role === "STATION");
  if (
    [
      "view",
      "login",
      "logout",
      "verifyStart",
      "verifyEmail",
      "begin",
      "verify",
      "switch",
      "invite",
      "resetStart",
      "reset",
    ].includes(String(action))
  )
    return POST(request);
  if (action === "register") {
    await register(data);
    return Response.json({ value: null });
  }
  const key = await signed(request.headers);
  switch (action) {
    case "mine":
      return Response.json({ value: await mine(key) });
    case "additional":
      return Response.json({ value: await additional(key, data) });
    case "resume":
      return Response.json({
        value: await resume(
          key,
          z.strictObject({ id: z.uuid() }).parse(data).id,
        ),
      });
    case "save":
      await save(key, data);
      break;
    case "activate":
      await activate(key, data);
      break;
    case "later":
      await completeLater(key, data);
      break;
    default:
      throw Error("Unavailable");
  }
  return Response.json({ value: null });
}
export async function serve() {
  isolated();
  check(process.env.RUN_ONBOARDING_BROWSER === "1");
  const origin = new URL(process.env.BETTER_AUTH_URL!);
  check(
    origin.protocol === "http:" &&
      origin.hostname === "127.0.0.1" &&
      origin.port,
  );
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
    );
    try {
      check(req.headers.host === origin.host);
      if (req.method === "GET") {
        const asset =
          req.url === "/"
            ? ["wizard.html", "text/html"]
            : req.url === "/client.mjs"
              ? ["client.mjs", "text/javascript"]
              : req.url === "/wizard.css"
                ? ["wizard.css", "text/css"]
                : null;
        check(asset);
        res.setHeader("content-type", asset[1] + ";charset=UTF-8");
        res.end(await readFile("tests/onboarding-design/" + asset[0]));
        return;
      }
      check(
        req.method === "POST" &&
          req.url === "/api/workspace" &&
          req.headers.origin === origin.origin &&
          req.headers["content-type"] === "application/json",
      );
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of req) {
        bytes += chunk.length;
        check(bytes <= 16384);
        chunks.push(chunk);
      }
      const response = await handle(
        new Request(origin.origin + "/api/workspace", {
          method: "POST",
          headers: {
            host: origin.host,
            origin: origin.origin,
            cookie: req.headers.cookie ?? "",
            "content-type": "application/json",
          },
          body: Buffer.concat(chunks),
        }),
      );
      res.statusCode = response.status;
      res.setHeader("content-type", "application/json");
      res.setHeader("set-cookie", response.headers.getSetCookie());
      res.end(await response.text());
    } catch {
      res.writeHead(403, { "content-type": "application/json" }).end("{}");
    }
  });
  server.listen(Number(origin.port), origin.hostname);
  await once(server, "listening");
  return () => {
    server.close();
    server.closeAllConnections();
  };
}
