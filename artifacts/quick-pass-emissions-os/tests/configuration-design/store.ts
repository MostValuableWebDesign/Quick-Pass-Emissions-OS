import { z } from "zod";
import { localSettings } from "@/lib/tenancy/runtime";
import type { Login, Tx } from "@/modules/identity/account";
import { authorize, secret } from "@/modules/identity/membership";
import { event } from "@/modules/identity/scope";
import { check, requireTrial } from "../identity-design/principal";
import {
  enabledFor,
  example,
  publishRequest,
  resolve,
  source,
  type Company,
} from "./policy";

type Choice = { key: Login; nonce: string };
type Context = { tx: Tx; b: string; s: string; actor: string };
type Purpose =
  | "emissions"
  | "config-view"
  | "config-publish"
  | "config-freeze"
  | "config-summary";

// Only called by this drill. The transaction callback is trusted test code, never client input.
export async function access<T>(
  { key, nonce }: Choice,
  p: Purpose,
  work: (ctx: Context) => Promise<T>,
  code?: string,
) {
  requireTrial();
  const proof =
    p === "config-publish" || p === "config-freeze"
      ? secret.parse(code)
      : undefined;
  return authorize(
    key,
    nonce,
    p === "emissions" ? "emissions" : "settings",
    async (tx, { m, scope, station }) => {
      check(
        m.identity.user.businessId === m.businessId || m.authority?.actorId,
      );
      await event(tx, m, p, station.id);
      check(
        (await tx.$executeRaw`UPDATE "AccessLogin" SET "readPermit"=pg_current_xact_id()::text||'/'||${p}
   WHERE "sessionId"=${key.sessionId} AND nonce=${nonce} AND "proofDigest"=${key.proofDigest}`) ===
          1,
      );
      await tx.$executeRawUnsafe("SET LOCAL ROLE qp_config");
      for (const setting of localSettings(scope))
        await tx.$executeRawUnsafe(setting);
      await tx.$queryRaw`SELECT set_config('qp.choice',${nonce},true),set_config('qp.purpose',${p},true)`;
      return work({ tx, b: m.businessId, s: station.id, actor: m.id });
    },
    proof,
    true,
  );
}

// A fixed synthetic business date anchors the no-backdating rule. Never use this as real time.
export const today = "2026-01-05";
export function publish(choice: Choice, body: unknown, code: string) {
  const { effective, change, expected } = publishRequest.parse(body);
  return access(
    choice,
    "config-publish",
    async ({ tx, b, s, actor }) => {
      const station = change.level === "station" ? s : null;
      // authorize() holds the business write lock through commit, including concurrent closes.
      const [state] = await tx.$queryRaw<
        { rev: number; latest: string | null; closed: string | null }[]
      >`
    SELECT coalesce(max(revision),0) rev,max(effective)::text latest,
    (SELECT max(day)::text FROM config_trial.sample WHERE business=${b}
     AND (${station}::text IS NULL OR station=${station})) closed
    FROM config_trial.edition WHERE business=${b} AND station IS NOT DISTINCT FROM ${station}::text`;
      if (state.rev !== expected) throw Error("Stale revision");
      if (
        effective < today ||
        effective <= (state.latest ?? "") ||
        effective <= (state.closed ?? "")
      )
        throw Error("Closed or out of order");
      if (station) {
        const [parent] =
          (await tx.$queryRaw`SELECT id FROM config_trial.edition WHERE business=${b} AND station IS NULL AND effective<=${effective}::date LIMIT 1`) as {
            id: string;
          }[];
        check(parent);
      }
      await tx.$executeRaw`INSERT INTO config_trial.edition(business,station,effective,revision,actor,payload)
     VALUES(${b},${station},${effective}::date,${expected + 1},${actor},${JSON.stringify(change.value)}::jsonb)`;
      return expected + 1;
    },
    code,
  );
}
async function asOf({ tx, b, s }: Context, date: string) {
  const rows = await tx.$queryRaw<
    { station: string | null; id: string; payload: unknown }[]
  >`
  SELECT DISTINCT ON (station) station,id,payload FROM config_trial.edition
  WHERE business=${b} AND (station IS NULL OR station=${s}) AND effective<=${date}::date
  ORDER BY station,effective DESC`;
  const base = rows.find((r) => r.station === null);
  if (!base) throw Error("Unconfigured");
  const override = rows.find((r) => r.station === s);
  const value = resolve(base.payload, override?.payload ?? {});
  const [{ eligible }] = await tx.$queryRaw<
    { eligible: string[] }[]
  >`SELECT eligible FROM config_trial.plan WHERE business=${b}`;
  return { base: base.id, override: override?.id ?? null, value, eligible };
}
export function settings(choice: Choice, date: string) {
  return access(choice, "config-view", (ctx) =>
    asOf(ctx, z.iso.date().parse(date)),
  );
}
export type Counter = Pick<
  Company,
  "name" | "theme" | "price" | "hours" | "holidays"
>;
export function counter(choice: Choice, date: string) {
  return access(choice, "emissions", async ({ tx, b, s }) => {
    const [row] = await tx.$queryRaw<
      Counter[]
    >`SELECT * FROM config_trial.counter(${b},${s},${z.iso.date().parse(date)}::date)`;
    check(row);
    return row;
  });
}
export function freeze(choice: Choice, body: unknown, code: string) {
  const data = source.parse(body);
  return access(
    choice,
    "config-freeze",
    async (ctx) => {
      const { tx, b, s, actor } = ctx;
      const { base, override, value, eligible } = await asOf(ctx, data.day);
      // These fixtures model approved sources for an authenticated owner only.
      for (const key of [
        "employeeManagement",
        "payrollTracking",
        "commissions",
        "dealershipBilling",
      ] as const)
        check(enabledFor(key, value.features, eligible, true, true));
      const numbers = await tx.$queryRaw<
        { invoice: string[] }[]
      >`SELECT coalesce(array_agg(invoice),ARRAY[]::text[]) AS invoice FROM config_trial.sample WHERE business=${b}`;
      const snapshot = example(value, data, numbers[0].invoice);
      await tx.$executeRaw`INSERT INTO config_trial.sample(business,station,day,actor,base,override_id,snapshot,invoice)
   VALUES (${b},${s},${data.day}::date,${actor},${base}::uuid,${override}::uuid,${JSON.stringify(snapshot)}::jsonb,${snapshot.invoice.number})`;
      return snapshot;
    },
    code,
  );
}
export function history(choice: Choice) {
  return access(
    choice,
    "config-view",
    ({ tx, b, s }) => tx.$queryRaw<{ snapshot: ReturnType<typeof example> }[]>`
  SELECT snapshot FROM config_trial.sample WHERE business=${b} AND station=${s} ORDER BY day`,
  );
}
export function consolidated(choice: Choice) {
  return access(
    choice,
    "config-summary",
    ({ tx, b }) => tx.$queryRaw<
      {
        station: string | null;
        paid: string;
        estimate: string;
        billed: string;
      }[]
    >`
   SELECT station,sum((snapshot#>>'{input,paid}')::int)::text AS paid,
   sum((snapshot->>'estimateCents')::bigint)::text AS estimate,
   sum((snapshot#>>'{invoice,totalCents}')::bigint)::text AS billed
   FROM config_trial.sample WHERE business=${b}
   GROUP BY GROUPING SETS ((station),()) ORDER BY station NULLS LAST`,
  );
}
