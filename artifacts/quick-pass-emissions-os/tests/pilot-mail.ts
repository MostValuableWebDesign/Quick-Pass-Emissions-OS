import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { expect, vi } from "vitest";
import { systemDb as db } from "@/lib/system-db";
import { digest } from "@/modules/identity/account";
import {
  enqueue,
  dispatchMail,
  prepareNotices,
} from "@/modules/integrations/mail";

// Protocol test only. No outbound relay, persisted inbox or printed challenges.
export async function controlledMailbox(
  business: string,
  subject: string,
  to: string,
) {
  const sealed = (business: string | null) => ({
    business,
    key: "re_fixture_" + randomBytes(16).toString("hex"),
    domain: randomUUID(),
  });
  const tenant = sealed(business),
    identity = sealed(null);
  const receipts = new Map<
    string,
    { id: string; domain: string; subject: string }
  >();
  const submissions: string[] = [];
  const server = createServer(async (req, res) => {
    const binding = [tenant, identity].find(
      (b) => req.headers.authorization === "Bearer " + b.key,
    );
    const deny = () => res.writeHead(403).end();
    if (!binding) return deny();
    const { domain } = binding;
    const ok = (data: object) =>
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(data));
    if (req.method === "GET" && req.url === "/domains/" + domain)
      return ok({ id: domain, name: "example.test", status: "verified" });
    if (req.method === "GET") {
      const receipt = [...receipts.values()].find(
        (r) => r.domain === domain && req.url === "/emails/" + r.id,
      );
      return receipt ? ok({ id: receipt.id, last_event: "delivered" }) : deny();
    }
    const key = req.headers["idempotency-key"];
    if (
      req.method !== "POST" ||
      req.url !== "/emails" ||
      typeof key !== "string" ||
      !/^mail\/[0-9a-f-]{36}$/.test(key)
    )
      return deny();
    try {
      let body = "";
      for await (const part of req) {
        body += part;
        if (body.length > 4096) return deny();
      }
      const m = JSON.parse(body);
      if (
        Object.keys(m).sort().join(",") !== "from,subject,text,to" ||
        !Array.isArray(m.to) ||
        m.to.length !== 1 ||
        m.to[0] !== to ||
        m.from !==
          (binding === tenant ? "sender" : "identity") + "@example.test" ||
        (binding === tenant
          ? m.subject !== "Subscription update" ||
            !m.text.includes("Subscription status")
          : !/[a-f0-9]{64}$/.test(m.text))
      )
        return deny();
      const prior = receipts.get(key);
      if (prior && (prior.domain !== domain || prior.subject !== m.subject))
        return deny();
      submissions.push(key);
      const id = prior?.id ?? randomUUID();
      receipts.set(key, { id, domain, subject: m.subject });
      // Simulate a lost acknowledgment after the provider accepted the first message.
      if (submissions.length === 1) return res.writeHead(503).end();
      return ok({ id });
    } catch {
      return deny();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw Error("Expected a private listener");
    vi.stubEnv(
      "QP_MAIL_CONNECTIONS",
      JSON.stringify(
        [identity, tenant].map((c) => ({ ...c, port: address.port })),
      ),
    );
    expect(await prepareNotices()).toEqual({ attempted: 3, blocked: 0 });
    expect(await dispatchMail()).toBe("RETRY");
    await db.$executeRaw`UPDATE integration.mail SET due=now() WHERE state='RETRY'`;
    expect(await dispatchMail()).toBe("ACCEPTED");
    expect(submissions[1] === submissions[0]).toBe(true);
    expect(receipts.size).toBe(1);
    for (const purpose of ["VERIFY", "ADMISSION", "RESET"] as const) {
      const token = randomBytes(32).toString("hex");
      const expires = new Date(Date.now() + 60000);
      const kind = purpose === "ADMISSION" ? "INVITE" : purpose;
      const common = { digest: digest(token), email: to };
      await db.$transaction(async (tx) => {
        if (purpose === "ADMISSION")
          await tx.enrollmentPermit.create({
            data: {
              ...common,
              purpose: kind,
              mode: "TRIAL",
              issuer: (
                await tx.enrollmentPermit.findFirstOrThrow({
                  where: { email: to, purpose: "INVITE", used: { not: null } },
                })
              ).issuer,
              expires,
            },
          });
        else
          await tx.accessToken.create({
            data: { ...common, userId: subject, kind, expiresAt: expires },
          });
        const challenge = { business: null, purpose, kind, email: to, token };
        const id = await enqueue(tx, challenge);
        expect(await enqueue(tx, challenge)).toBe(id);
      });
      expect(await dispatchMail()).toBe("ACCEPTED");
    }
    await db.$executeRaw`UPDATE integration.mail SET due=now() WHERE state='ACCEPTED'`;
    for (let i = 0; i < 4; i++) expect(await dispatchMail()).toBe("DELIVERED");
    expect(await dispatchMail()).toBe("IDLE");
    expect(submissions).toHaveLength(5);
    expect([...receipts.values()].map((r) => r.subject)).toEqual([
      "Subscription update",
      "Verify your email",
      "Invitation",
      "Password recovery",
    ]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
