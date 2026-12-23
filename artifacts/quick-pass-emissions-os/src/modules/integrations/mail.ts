import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  link,
  lstat,
  realpath,
  readFile,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { scoped, isolatedRoles } from "@/lib/service-db";
const systemDb = scoped("delivery");
import { enabled, requireAccess as check } from "../identity/boundary";
import type { Tx } from "../identity/account";
import { transport } from "./delivery";
import {
  hash,
  render,
  routes,
  type Source,
  type Message,
  type Notice,
} from "./messages";
export function mailEnabled() {
  return enabled() && process.env.QP_TRANSACTIONAL_MAIL === "isolated";
}
function key() {
  const value = process.env.QP_MAIL_KEY;
  check(
    mailEnabled() &&
      value &&
      /^[a-f0-9]{64}$/.test(value) &&
      ![
        process.env.QP_IDENTITY_KEY,
        process.env.QP_SUBSCRIPTION_KEY,
        process.env.GCAF_FIXTURE_KEY,
        process.env.BETTER_AUTH_SECRET,
      ].includes(value),
  );
  return Buffer.from(value, "hex");
}
type Binding = { business: string | null; purpose: string; id: string };
type Row = Binding & {
  provider: string | null;
  envelope: string;
  fingerprint: string;
  lease: string;
  attempts: number;
  expires: Date;
};
const context = (r: Binding) =>
  Buffer.from(JSON.stringify(["qp-mail-1", r.id, r.business, r.purpose]));
function seal(row: Binding, source: Source) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(context(row));
  const body = Buffer.concat([
    cipher.update(JSON.stringify(source)),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}
function open(row: Row): Source {
  const bytes = Buffer.from(row.envelope, "base64url");
  const cipher = createDecipheriv("aes-256-gcm", key(), bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(12, 28));
  cipher.setAAD(context(row));
  return JSON.parse(
    Buffer.concat([
      cipher.update(bytes.subarray(28)),
      cipher.final(),
    ]).toString(),
  );
}
export async function enqueue(tx: Tx, s: Source) {
  check(mailEnabled());
  const { purpose, business } = s;
  if (isolatedRoles() && business)
    await tx.$queryRaw`SELECT set_config('qp.service_business',${business},true)`;
  const message = await render(tx, s);
  const id = randomUUID(),
    fingerprint = hash(
      JSON.stringify([message, transport(business)?.binding ?? "local"]),
    );
  const dedupe = hash(
    JSON.stringify([business, purpose, "token" in s ? s.token : s.source]),
  );
  const envelope = seal({ id, business, purpose }, s);
  const expires = new Date(Date.now() + ("token" in s ? 15 : 720) * 60000);
  await tx.$executeRaw`INSERT INTO integration.mail(id,business,purpose,dedupe,fingerprint,envelope,expires) VALUES
 (${id}::uuid,${business},${purpose},${dedupe},${fingerprint},${envelope},${expires}) ON CONFLICT(dedupe) DO NOTHING`;
  const [prior] = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM integration.mail WHERE dedupe=${dedupe} AND fingerprint=${fingerprint}`;
  check(prior);
  return prior.id;
}
// Internal event entry point only. No HTTP interface accepts an address or body.
export function notice(s: Notice) {
  return systemDb.$transaction((tx) => enqueue(tx, s));
}
// A bounded sweep of operator-approved routes. Sources remain in their
// original ledgers. A broken route cannot roll back a charge or import.
export async function prepareNotices() {
  key();
  let attempted = 0,
    blocked = 0;
  const configured = routes.parse(
    JSON.parse(process.env.QP_MAIL_ROUTES ?? "[]"),
  );
  for (const route of configured) {
    const { business, purpose, station, invoice } = route;
    if (
      business === "quick-pass" ||
      Date.parse(route.expires) <= Date.now() ||
      !route.since
    )
      continue;
    const since = new Date(
      Math.max(Date.parse(route.since), Date.now() - 12 * 3600000),
    );
    try {
      let sources: string[] = [];
      if (purpose === "BILLING")
        sources = (
          await systemDb.subscriptionHistory.findMany({
            where: { business, revision: { gt: 0 }, recorded: { gte: since } },
            orderBy: { revision: "desc" },
            take: 25,
          })
        ).map((r) => String(r.revision));
      if (purpose === "DIGEST" && station)
        sources = (
          await systemDb.configurationRun.findMany({
            where: {
              businessId: business,
              stationId: station,
              createdAt: { gte: since },
              outcome: "SIMULATED",
            },
            orderBy: { createdAt: "desc" },
            take: 1,
          })
        ).map((r) => r.id);
      if (purpose === "CERTIFICATE" && station)
        sources = (
          await systemDb.gcafReport.findMany({
            select: { summary: true, jobId: true },
            where: {
              businessId: business,
              stationId: station,
              capturedAt: { gte: since },
              work: { kind: "CERTIFICATES", state: "DONE" },
            },
            orderBy: { capturedAt: "desc" },
            take: 1,
          })
        )
          .filter((r) => typeof r.summary === "object" && !!r.summary)
          .map((r) => r.jobId);
      if ((purpose === "INVOICE" || purpose === "COLLECTION") && invoice)
        sources = [invoice];
      for (const source of sources) {
        attempted++;
        const dedupe = hash(JSON.stringify([business, purpose, source]));
        const [exists] = await systemDb.$queryRaw<
          unknown[]
        >`SELECT 1 FROM integration.mail WHERE dedupe=${dedupe}`;
        if (exists) continue;
        try {
          await notice({ business, purpose, station, source });
        } catch {
          blocked++;
        }
      }
    } catch {
      blocked++;
    }
  }
  return { attempted, blocked };
}
async function deliver(id: string, message: Message) {
  // Sink is a private operator-owned test inbox. A hard link publishes a
  // complete file exactly once even after an interrupted acknowledgement.
  const path = process.env.QP_TEST_MAILBOX!;
  const stat = await lstat(path),
    root = await realpath(path);
  check(
    stat.isDirectory() &&
      stat.uid === process.getuid?.() &&
      !(stat.mode & 0o077) &&
      root.startsWith((await realpath(tmpdir())) + "/") &&
      !root.startsWith(process.cwd() + "/"),
  );
  const data = JSON.stringify({ ...message, email: message.to });
  const temp = join(root, "." + randomUUID()),
    dest = join(root, id + ".json");
  await writeFile(temp, data, { mode: 0o600, flag: "wx" });
  try {
    try {
      await link(temp, dest);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      check(
        (await lstat(dest)).isFile() && (await readFile(dest, "utf8")) === data,
      );
    }
  } finally {
    await unlink(temp);
  }
  return "isolated/" + id;
}
async function complete(tx: Tx, r: Row, state: string, receipt: string | null) {
  const delay = 30000 * 2 ** Math.min(r.attempts - 1, 5);
  const changed =
    await tx.$executeRaw`UPDATE integration.mail SET state=${state},lease=NULL,provider=${receipt},updated=now(),due=now()+${delay}*interval '1 millisecond'
 WHERE id=${r.id}::uuid AND lease=${r.lease}::uuid`;
  check(changed === 1);
  await tx.$executeRaw`INSERT INTO integration.attempt(id,message,outcome) VALUES(${r.lease}::uuid,${r.id}::uuid,${state})`;
  if (state === "ACCEPTED") return state;
  const problem = state === "DELIVERED" ? null : state;
  if (r.business)
    await tx.$executeRaw`INSERT INTO integration.signal(business,channel,success,problem)
 VALUES(${r.business},'EMAIL',CASE WHEN ${problem}::text IS NULL THEN now() END,${problem})
 ON CONFLICT(business,channel) DO UPDATE SET observed=now(),success=coalesce(excluded.success,integration.signal.success),problem=excluded.problem`;
  return state;
}
export async function dispatchMail() {
  key();
  const [r] = await systemDb.$queryRaw<Row[]>`WITH item AS (
 SELECT id FROM integration.mail WHERE state IN ('WAITING','RETRY','LEASED','ACCEPTED') AND due<=clock_timestamp()
 ORDER BY due,id LIMIT 1 FOR UPDATE SKIP LOCKED)
 UPDATE integration.mail m SET state='LEASED',attempts=attempts+1,lease=gen_random_uuid(),updated=now(),due=now()+interval '1 minute'
 FROM item WHERE m.id=item.id RETURNING m.*`;
  if (!r) return "IDLE";
  return systemDb.$transaction(
    async (tx) => {
      if (isolatedRoles() && r.business)
        await tx.$queryRaw`SELECT set_config('qp.service_business',${r.business},true)`;
      const [locked] = await tx.$queryRaw<
        unknown[]
      >`SELECT 1 FROM integration.mail WHERE id=${r.id}::uuid AND lease=${r.lease}::uuid AND due>now() FOR UPDATE`;
      if (!locked) return "STALE";
      if (r.provider) {
        // An accepted message is only polled, never resubmitted, even if the
        // original authorization expires while waiting for a terminal receipt.
        if (r.attempts > 12) return complete(tx, r, "FAILED", r.provider);
        let state = "ACCEPTED";
        try {
          state = await transport(r.business)!.track(r.provider);
        } catch {
          /* bounded polling */
        }
        return complete(tx, r, state, r.provider);
      }
      if (r.attempts > 5) return complete(tx, r, "FAILED", null);
      let message: Message;
      try {
        check(r.expires > new Date());
        const source = open(r);
        check(source.business === r.business && source.purpose === r.purpose);
        message = await render(tx, source);
        check(
          hash(
            JSON.stringify([
              message,
              transport(r.business)?.binding ?? "local",
            ]),
          ) === r.fingerprint,
        );
      } catch {
        return complete(tx, r, "BLOCKED", null);
      }
      let receipt: string;
      let remote = false;
      try {
        const provider = transport(r.business);
        remote = !!provider;
        receipt = provider
          ? await provider.submit(r.id, message)
          : await deliver(r.id, message);
      } catch {
        return complete(tx, r, r.attempts >= 5 ? "FAILED" : "RETRY", null);
      }
      return complete(tx, r, remote ? "ACCEPTED" : "DELIVERED", receipt);
    },
    { timeout: 10000 },
  );
}
