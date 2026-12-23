import { randomBytes } from "node:crypto";
import { z } from "zod";
import { digest } from "@/modules/station/report";
import { currentScope } from "@/lib/tenancy/scope";
import { systemDb } from "@/lib/system-db";
import { enqueue } from "@/modules/gcaf/retrieval/jobs";
import { permission } from "@/modules/gcaf/retrieval/access";
import type { Context } from "@/modules/gcaf/independent/service";
import {
  authenticated,
  authorized,
  check,
  member,
  scoped,
  audit,
  requireTrial,
  type Selected,
  type Tx,
} from "./principal";

const change = z
  .object({
    recipient: z.string().min(1),
    operation: z.enum(["SUSPEND", "REMOVE", "RESTORE", "RESTRICT"]),
    version: z.number().int().positive(),
  })
  .strict();

export function manage(headers: Headers, nonce: string, input: unknown) {
  const { recipient, operation, version } = change.parse(input);
  return authorized(headers, nonce, "members", async (tx, m) => {
    // Another current owner must initiate even an owner suspension. Never edit User.active.
    check(m.subject !== recipient);
    const state =
      operation === "SUSPEND"
        ? "SUSPENDED"
        : operation === "REMOVE"
          ? "REMOVED"
          : "ACTIVE";
    const count =
      await tx.$executeRaw`UPDATE identity_trial.member SET state=${state},
       kind=CASE WHEN ${operation}='RESTRICT' THEN 'STATION' ELSE kind END,
       rights=CASE WHEN ${operation}='RESTRICT' THEN '{}' ELSE rights END
       WHERE business=${m.business} AND subject=${recipient} AND version=${version}
        AND legacy_all IS NULL
        AND (state='ACTIVE' AND ${operation}<>'RESTORE' OR state='SUSPENDED' AND ${operation} IN ('RESTORE','REMOVE'))`;
    check(count === 1);
    if (operation === "RESTRICT") {
      await tx.$executeRaw`DELETE FROM identity_trial.assignment WHERE business=${m.business} AND subject=${recipient}`;
      await tx.$executeRaw`INSERT INTO identity_trial.assignment VALUES(${m.business},${recipient},${m.station})`;
    }
    await audit(tx, m, operation, recipient);
  });
}

// One narrowly defined offer to an existing verified subject. Never attach staff or rewrite credentials by email.
export function offer(headers: Headers, nonce: string, recipient: string) {
  return authorized(headers, nonce, "members", async (tx, m) => {
    check(m.subject !== recipient);
    const raw = randomBytes(32).toString("hex");
    const issued = await tx.$executeRaw`
      INSERT INTO identity_trial.invitation (digest,business,issuer,version,recipient,email,station,expires)
      SELECT ${digest(raw)},${m.business},${m.subject},${m.version},u.id,u.email,${m.station},clock_timestamp()+interval '24 hours'
      FROM "User" u JOIN identity_trial.verified v ON v.subject=u.id AND v.email=u.email
      WHERE u.id=${recipient} AND u.active AND u."emailVerified" AND u.role IN ('OWNER','ADMIN')
      AND NOT EXISTS(SELECT FROM identity_trial.member WHERE business=${m.business} AND subject=u.id)`;
    check(issued === 1);
    await audit(tx, m, "OFFER_STATION", recipient);
    return raw; // delivered to the in-memory test mailbox only
  });
}
export function accept(headers: Headers, token: string) {
  return authenticated(headers, async (tx, p) => {
    check(/^[a-f0-9]{64}$/.test(token));
    const [i] = await tx.$queryRaw<
      { business: string; issuer: string; version: number; station: string }[]
    >`
      UPDATE identity_trial.invitation SET used=clock_timestamp()
      WHERE digest=${digest(token)} AND recipient=${p.subject} AND email=${p.email}
      AND used IS NULL AND expires>clock_timestamp() RETURNING business,issuer,version,station`;
    check(i);
    const issuer = await member(tx, i.issuer, i.business, i.station);
    check(issuer.kind === "OWNER" && issuer.version === i.version);
    const added =
      await tx.$executeRaw`INSERT INTO identity_trial.member(business,subject,kind)
      VALUES(${i.business},${p.subject},'STATION') ON CONFLICT DO NOTHING`;
    check(added === 1);
    await tx.$executeRaw`INSERT INTO identity_trial.assignment VALUES(${i.business},${p.subject},${i.station})`;
    await audit(
      tx,
      await member(tx, p.subject, i.business, i.station),
      "ACCEPT_STATION",
      i.issuer,
    );
  });
}

export function projection(
  headers: Headers,
  nonce: string,
  kind: "emissions" | "integrations" = "emissions",
) {
  return authorized(headers, nonce, kind, async (tx, m) => {
    await tx.$executeRaw`INSERT INTO identity_trial.receipt (business,subject,station,version,purpose)
      VALUES (${m.business},${m.subject},${m.station},${m.version},${kind})`;
    return scoped(tx, m, false, async () => {
      const scope = await currentScope();
      // Intentionally unfiltered projections exercise #20's PostgreSQL policies.
      const rows =
        kind === "emissions"
          ? await tx.stationRecord.findMany({ select: { id: true } })
          : await tx.gcafStationGrant.findMany({ select: { stationId: true } });
      return {
        business: scope.businessId,
        station: scope.activeStationId,
        owner: scope.owner,
        rows,
      };
    });
  });
}

// Substitute membership verification for the legacy broker's single-home lookup
// in this proof only. Reuse the original phase 3 entitlement checks and admission.
async function withProvider<T>(
  tx: Tx,
  m: Omit<Selected, "nonce">,
  work: (ctx: Context) => Promise<T>,
) {
  check(m.business !== "quick-pass" && m.kind === "OWNER");
  for (const lock of [
    tx.$queryRaw`SELECT id FROM "GcafProviderPermit" WHERE "businessId"=${m.business} FOR SHARE`,
    tx.$queryRaw`SELECT "stationId" FROM "GcafStationAuthority" WHERE "businessId"=${m.business} FOR SHARE`,
  ])
    await lock;
  const result = await scoped(tx, m, true, () =>
    work({
      tx,
      businessId: m.business,
      actorId: m.subject,
      activeStationId: m.station,
      stations: [{ ...m, id: m.station }],
    }),
  );
  await tx.$executeRawUnsafe("RESET ROLE");
  return result;
}

export function queue(headers: Headers, nonce: string, date: string) {
  return authorized(headers, nonce, "integrations", async (tx, m) => {
    // Serialize admission with the broker. The worker never uses a browser's latest choice.
    await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${m.business} FOR UPDATE`;
    const job = await withProvider(tx, m, async (ctx) => {
      const id = await enqueue(ctx, {
        stationId: m.station,
        kind: "HISTORY",
        start: date,
        end: date,
      });
      const found = await tx.gcafWork.findFirst({
        where: {
          businessId: m.business,
          stationId: m.station,
          actorId: m.subject,
          id,
          state: "READY",
        },
      });
      check(found);
      return id;
    });
    await tx.$executeRaw`INSERT INTO identity_trial.delegation (business,subject,station,version,job)
      VALUES(${m.business},${m.subject},${m.station},${m.version},${job})`;
    await audit(tx, m, "JOB_BOUND", job);
    return job;
  });
}
export function workerCheck(job: string, stage: "CLAIM" | "COMMIT") {
  requireTrial();
  return systemDb.$transaction(async (tx) => {
    const [d] = await tx.$queryRaw<
      { business: string; subject: string; station: string; version: number }[]
    >`
      SELECT * FROM identity_trial.delegation WHERE job=${job} FOR SHARE`;
    check(d);
    const m = await member(tx, d.subject, d.business, d.station);
    check(m.version === d.version);
    await withProvider(tx, m, async (ctx) => {
      const current = await tx.gcafWork.findFirst({
        where: {
          id: job,
          businessId: m.business,
          stationId: m.station,
          actorId: m.subject,
          state: "READY",
        },
      });
      check(current);
      await permission(ctx, current);
    });
    await audit(tx, m, "SIMULATED_" + stage, job);
    return { business: m.business, station: m.station };
  });
}
