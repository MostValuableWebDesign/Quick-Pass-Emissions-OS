import { z } from "zod";
import { requireAccess as check } from "../identity/boundary";
import type { Message } from "./messages";

// Resend protocol, restricted to a loopback emulator and fixture keys.
// This worker cannot fall back to the managed station's mail connection.
const connections = z.array(
  z.strictObject({
    business: z.string().nullable(),
    port: z.int().min(1024).max(65535),
    domain: z.uuid(),
    key: z.string().regex(/^re_fixture_[a-f0-9]{32}$/),
  }),
);
export function transport(b: string | null) {
  const raw = process.env.QP_MAIL_CONNECTIONS;
  if (!raw) return null;
  const list = connections.parse(JSON.parse(raw));
  const matches = list.filter((c) => c.business === b);
  check(
    b !== "quick-pass" &&
      matches.length === 1 &&
      new Set(list.map((x) => x.key)).size === list.length,
  );
  const c = matches[0];
  async function call<T>(
    schema: z.ZodType<T>,
    path: string,
    headers: Record<string, string> = {},
    body?: object,
  ) {
    const response = await fetch("http://127.0.0.1:" + c.port + "/" + path, {
      headers: { Authorization: "Bearer " + c.key, ...headers },
      cache: "no-store",
      redirect: "error",
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(1800),
    });
    if (!response.ok) throw Error("Mail service unavailable");
    return schema.parse(await response.json());
  }
  return {
    binding: c.domain,
    async submit(id: string, m: Message) {
      const domain = m.from.split("@")[1];
      check(domain.endsWith(".test") && m.to.endsWith(".test"));
      await call(
        z.object({
          id: z.literal(c.domain),
          name: z.literal(domain),
          status: z.literal("verified"),
        }),
        "domains/" + c.domain,
      );
      const receipt = await call(
        z.object({ id: z.uuid() }),
        "emails",
        { "Content-Type": "application/json", "Idempotency-Key": "mail/" + id },
        { from: m.from, to: [m.to], subject: m.subject, text: m.text },
      );
      return c.domain + "/" + receipt.id;
    },
    async track(receipt: string) {
      const [domain, id] = receipt.split("/");
      check(domain === c.domain);
      const event = await call(
        z.object({ id: z.literal(z.uuid().parse(id)), last_event: z.string() }),
        "emails/" + id,
      );
      if (["delivered", "opened", "clicked"].includes(event.last_event))
        return "DELIVERED";
      if (
        ["bounced", "complained", "suppressed", "failed"].includes(
          event.last_event,
        )
      )
        return "BOUNCED";
      return "ACCEPTED";
    },
  };
}
