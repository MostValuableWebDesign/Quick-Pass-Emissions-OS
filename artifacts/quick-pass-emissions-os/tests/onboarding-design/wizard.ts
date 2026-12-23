import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  digest,
  expires,
  limit,
  type Login,
  type Tx,
} from "@/modules/identity/account";
import { check } from "../identity-design/principal";
import {
  questions,
  decision,
  checkpoint,
  order,
  nextStep,
  validate,
} from "./contract";
import { locked, log, principal, transaction } from "./access";

// Static generated model names only. Never consider even an inactive station
// or an unassigned historical hash available for self-service transfer.
function sources(hash: string) {
  return Prisma.dmmf.datamodel.models.flatMap((m) =>
    m.fields
      .filter((f) => ["stationHash", "stationHashes"].includes(f.name))
      .map((f) => {
        const column = Prisma.raw('"' + (f.dbName ?? f.name) + '"');
        const matches =
          f.name === "stationHash"
            ? Prisma.sql`${column}=${hash}`
            : Prisma.sql`${column}::text LIKE ${"%" + hash + "%"}`;
        return Prisma.sql`SELECT 1 FROM ${Prisma.raw('"' + (m.dbName ?? m.name) + '"')} WHERE ${matches}`;
      }),
  );
}
export async function available(tx: Tx, hash: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${hash}))`;
  // Repeat the number check at binding even though the plaintext was
  // discarded. Normalize provider aliases within PostgreSQL.
  const [existing] = await tx.$queryRaw<{ used: boolean }[]>(
    Prisma.sql`SELECT EXISTS(${Prisma.join(sources(hash), " UNION ALL ")}
      UNION ALL SELECT 1 FROM "GcafStationAuthority"
      WHERE encode(sha256(convert_to(upper(trim("stationNumber")), 'UTF8')), 'hex')=${hash}
      UNION ALL SELECT 1 FROM "StationGcafConnection"
      WHERE encode(sha256(convert_to(upper(trim("verifiedStationNumber")), 'UTF8')), 'hex')=${hash}
    ) AS used`,
  );
  check(!existing.used);
}

export async function claim(tx: Tx, id: string) {
  const [row] = await tx.$queryRaw<
    {
      id: string;
      fingerprint: string;
      label: string;
      state: string;
      expires: Date;
      reviewer: string | null;
    }[]
  >`
 SELECT * FROM enrollment.claim WHERE draft=${id}::uuid AND state<>'SUPERSEDED' ORDER BY (state='REJECTED'),expires DESC LIMIT 1`;
  return row;
}
export function resume(key: Login, id: string) {
  return transaction(async (tx) => {
    const { d } = await locked(tx, key, z.uuid().parse(id));
    const c = await claim(tx, id);
    const station = c
      ? {
          id: c.id,
          state:
            c.state !== "BOUND" && c.expires <= new Date()
              ? "EXPIRED"
              : c.state,
          name: c.label,
        }
      : null;
    const stationId =
      d.state === "ACTIVE"
        ? (
            await tx.station.findFirstOrThrow({
              where: {
                businessId: d.business,
                active: true,
                stationHash: c.fingerprint,
              },
            })
          ).id
        : null;
    return {
      stationId,
      id: d.id,
      version: d.version,
      mode: d.mode,
      state: d.state,
      answers: d.answers,
      step: nextStep(d.answers),
      station,
      expires: d.expires,
    };
  });
}

export async function save(key: Login, raw: unknown) {
  const v = checkpoint.parse(raw);
  const value = validate(v.section, v.value);
  return transaction(async (tx) => {
    const { d } = await locked(tx, key, v.id);
    check(d.state === "SETUP" && v.version === d.version);
    check(
      order
        .slice(0, order.indexOf(v.section))
        .every((k) => Object.hasOwn(d.answers, k)),
    );
    let answer: unknown = value;
    if (v.section === "station") {
      await limit("station:" + key.subject, 8);
      const { name, number } = questions.station.parse(value);
      const hash = digest(number);
      await available(tx, hash);
      await tx.$executeRaw`UPDATE enrollment.claim SET state='SUPERSEDED' WHERE draft=${d.id}::uuid AND state IN ('PENDING','VERIFIED','REJECTED')`;
      await tx.$executeRaw`INSERT INTO enrollment.claim(draft,fingerprint,label,expires)
     VALUES (${d.id}::uuid,${hash},${name},${expires(1440)})`;
      answer = { name };
    }
    // A change to business identity invalidates verification of a previous claim.
    if (v.section === "profile" && d.answers.station) {
      await tx.$executeRaw`UPDATE enrollment.claim SET state='SUPERSEDED' WHERE draft=${d.id}::uuid AND state IN ('PENDING','VERIFIED','REJECTED')`;
      delete d.answers.station;
    }
    const next = { ...d.answers, [v.section]: answer };
    await tx.$executeRaw`UPDATE enrollment.draft SET version=version+1,answers=${JSON.stringify(next)}::jsonb WHERE id=${d.id}::uuid`;
    await log(
      tx,
      d.id,
      key.subject,
      (value === null ? "DEFER_" : "SAVE_") + v.section,
    );
  });
}

// Available only to a verified platform reviewer. Do not disclose unrelated
// draft settings, staff, credentials, source numbers or operational history.
export function queue(key: Login) {
  return transaction(async (tx) => {
    await principal(tx, key, undefined, true);
    return tx.$queryRaw<
      { id: string; business: string; contact: string; station: string }[]
    >`
    SELECT c.id,d.answers->'profile'->>'name' AS business,
    d.answers->'profile'->>'email' AS contact,c.label AS station
    FROM enrollment.claim c JOIN enrollment.draft d ON d.id=c.draft
    WHERE c.state='PENDING' AND c.expires>clock_timestamp() AND d.state='SETUP'
    AND d.subject<>${key.subject} ORDER BY c.expires,c.id LIMIT 50`;
  });
}

// The reviewer independently supplies the number and evidence reference. This
// entry point is intentionally absent from the customer HTTP surface.
export function adjudicate(key: Login, raw: unknown) {
  const v = decision.parse(raw);
  return transaction(async (tx) => {
    await principal(tx, key, v.code, true);
    const [record] = await tx.$queryRaw<
      { id: string; subject: string }[]
    >`SELECT d.id,d.subject FROM enrollment.draft d JOIN enrollment.claim c ON c.draft=d.id
   WHERE c.id=${v.claim}::uuid AND d.state='SETUP' FOR UPDATE OF d`;
    check(record && record.subject !== key.subject);
    const c = await claim(tx, record.id);
    check(
      c?.id === v.claim &&
        c.state === "PENDING" &&
        c.expires > new Date() &&
        c.fingerprint === digest(v.number),
    );
    if (v.approve) {
      await available(tx, c.fingerprint);
      await tx.$executeRaw`UPDATE enrollment.claim SET state='SUPERSEDED' WHERE fingerprint=${c.fingerprint} AND state='VERIFIED' AND expires<=clock_timestamp()`;
    }
    const state = v.approve ? "VERIFIED" : "REJECTED";
    check(
      (await tx.$executeRaw`UPDATE enrollment.claim SET state=${state},reviewer=${key.subject},evidence=${v.evidence}::uuid
    WHERE id=${c.id}::uuid AND state='PENDING' AND expires>clock_timestamp()`) ===
        1,
    );
    await tx.$executeRaw`UPDATE enrollment.draft SET version=version+1 WHERE id=${record.id}::uuid`;
    await log(tx, record.id, key.subject, state);
  });
}
