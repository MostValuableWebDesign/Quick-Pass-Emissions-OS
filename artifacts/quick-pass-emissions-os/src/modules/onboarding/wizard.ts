import { offer } from "../platform/customer";
import { createHmac } from "node:crypto";
import { duration } from "./boundary";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  digest,
  expires,
  limit,
  type Login,
  type Tx,
} from "@/modules/identity/account";
import { requireAccess as check } from "../identity/boundary";
import {
  type Draft,
  questions,
  decision,
  checkpoint,
  pointer,
  proof,
  step,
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
            : f.isList
              ? Prisma.sql`${column} @> ARRAY[${hash}]::text[]`
              : Prisma.sql`${column} @> ${JSON.stringify([hash])}::jsonb`;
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
      WHERE public.qp_station_key("stationNumber")=${hash}
      UNION ALL SELECT 1 FROM "StationGcafConnection"
      WHERE public.qp_station_key("verifiedStationNumber")=${hash}
    ) AS used`,
  );
  check(!existing.used);
}

export async function claim(tx: Tx, id: string, slot = 0) {
  const [row] = await tx.$queryRaw<
    {
      id: string;
      fingerprint: string;
      label: string;
      state: string;
      expires: Date;
      reviewer: string | null;
      evidence: string | null;
      slot: number;
    }[]
  >`
 SELECT * FROM "EnrollmentClaim" WHERE draft=${id}::uuid AND slot=${slot} AND state<>'SUPERSEDED' ORDER BY (state='REJECTED'),expires DESC LIMIT 1`;
  return row;
}
// Approval belongs to this signed session and this exact persisted preview.
export function preview(
  d: Draft,
  key: Login,
  release?: Awaited<ReturnType<typeof offer>>,
) {
  return createHmac("sha256", process.env.QP_IDENTITY_KEY!)
    .update(
      JSON.stringify([
        key.subject,
        key.sessionId,
        d.id,
        d.version,
        d.mode,
        release?.days ?? duration(d.mode),
        ...(release ? [release.version] : []),
        d.answers,
      ]),
    )
    .digest("hex");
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
    const terms = await offer(tx, d.mode);
    return {
      preview: preview(d, key, terms),
      days: terms?.days ?? duration(d.mode),
      stationId,
      id: d.id,
      version: d.version,
      mode: d.mode,
      state: d.state,
      answers: d.answers,
      scratch: d.scratch,
      staffConfirmed: !!d.confirmed,
      staffInvitePending: !!d.invite_until && d.invite_until > new Date(),
      locations: await tx.$queryRaw<
        { id: string; name: string; state: string; slot: number }[]
      >`
      SELECT id,label AS name,slot,CASE WHEN state<>'BOUND' AND expires<=clock_timestamp() THEN 'EXPIRED' ELSE state END AS state
      FROM "EnrollmentClaim" WHERE draft=${id}::uuid AND slot>0 AND state<>'SUPERSEDED' ORDER BY slot`,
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
      await tx.$executeRaw`UPDATE "EnrollmentClaim" SET state='SUPERSEDED' WHERE draft=${d.id}::uuid AND state IN ('PENDING','VERIFIED','REJECTED')`;
      await tx.$executeRaw`INSERT INTO "EnrollmentClaim"(draft,fingerprint,label,expires)
     VALUES (${d.id}::uuid,${hash},${name},${expires(1440)})`;
      answer = { name };
    }
    // A change to business identity invalidates verification of a previous claim.
    if (v.section === "profile" && d.answers.station) {
      await tx.$executeRaw`UPDATE "EnrollmentClaim" SET state='SUPERSEDED' WHERE draft=${d.id}::uuid AND state IN ('PENDING','VERIFIED','REJECTED')`;
      delete d.answers.station;
    }
    const next = { ...d.answers, [v.section]: answer };
    await tx.$executeRaw`UPDATE "EnrollmentDraft" SET version=version+1,scratch='{}',answers=${JSON.stringify(next)}::jsonb WHERE id=${d.id}::uuid`;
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
    FROM "EnrollmentClaim" c JOIN "EnrollmentDraft" d ON d.id=c.draft
    WHERE c.state='PENDING' AND c.expires>clock_timestamp() AND (d.state='SETUP' OR (c.slot>0 AND public.qp_workspace_open(d.business)))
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
      { id: string; subject: string; slot: number }[]
    >`SELECT d.id,d.subject,c.slot FROM "EnrollmentDraft" d JOIN "EnrollmentClaim" c ON c.draft=d.id
   WHERE c.id=${v.claim}::uuid AND (d.state='SETUP' OR (c.slot>0 AND public.qp_workspace_open(d.business))) FOR UPDATE OF d`;
    check(record && record.subject !== key.subject);
    const c = await claim(tx, record.id, record.slot);
    check(
      c?.id === v.claim &&
        c.state === "PENDING" &&
        c.expires > new Date() &&
        c.fingerprint === digest(v.number),
    );
    await verifyEvidence(tx, c.id, c.fingerprint, v.evidence, key.subject);
    if (v.approve) {
      await available(tx, c.fingerprint);
      await tx.$executeRaw`UPDATE "EnrollmentClaim" SET state='SUPERSEDED' WHERE fingerprint=${c.fingerprint} AND state='VERIFIED' AND expires<=clock_timestamp()`;
    }
    const state = v.approve ? "VERIFIED" : "REJECTED";
    check(
      (await tx.$executeRaw`UPDATE "EnrollmentClaim" SET state=${state},reviewer=${key.subject},evidence=${v.evidence}::uuid
    WHERE id=${c.id}::uuid AND state='PENDING' AND expires>clock_timestamp()`) ===
        1,
    );
    await tx.$executeRaw`UPDATE "EnrollmentDraft" SET version=version+1 WHERE id=${record.id}::uuid`;
    await log(tx, record.id, key.subject, state);
  });
}

// A separate signed operator attests a fixture document after checking entity,
// site and signer. Store only its digest. No customer or public upload path.
export async function attest(key: Login, input: unknown) {
  const v = decision
    .omit({ approve: true, evidence: true })
    .extend({
      document: z.string().regex(/^[a-f0-9]{64}$/),
      entity: z.literal(true),
      site: z.literal(true),
      signer: z.literal(true),
    })
    .parse(input);
  return transaction(async (tx) => {
    await principal(tx, key, v.code, true);
    const [record] = await tx.$queryRaw<{ id: string; draft: string }[]>`
   INSERT INTO "EnrollmentProof"(claim,witness,fingerprint,document,valid_until)
   SELECT c.id,${key.subject},c.fingerprint,${v.document},c.expires
   FROM "EnrollmentClaim" c JOIN "EnrollmentDraft" d ON d.id=c.draft
   WHERE c.id=${v.claim}::uuid AND c.fingerprint=${digest(v.number)} AND d.subject<>${key.subject}
    AND c.state='PENDING' AND c.expires>clock_timestamp()
   RETURNING id,(SELECT draft FROM "EnrollmentClaim" WHERE id=${v.claim}::uuid) AS draft`;
    check(record);
    await log(tx, record.draft, key.subject, "WITNESSED");
    return record.id;
  });
}
export async function verifyEvidence(
  tx: Tx,
  id: string,
  fingerprint: string,
  evidence: string,
  reviewer: string,
) {
  const rows = await tx.$queryRaw<
    unknown[]
  >`SELECT p.id FROM "EnrollmentProof" p
 JOIN "AccessIdentity" i ON i."userId"=p.witness JOIN "User" u ON u.id=i."userId"
 WHERE p.id=${evidence}::uuid AND p.claim=${id}::uuid AND p.fingerprint=${fingerprint}
 AND p.valid_until>clock_timestamp() AND p.witness<>${reviewer}
 AND u.active AND i.platform AND i."confirmedAt" IS NOT NULL AND i."verifiedAt" IS NOT NULL
 AND i."verifiedEmail"=u.email FOR SHARE OF i,u`;
  check(rows.length === 1);
}

// Unapproved field values have no effect on provisioning. Only the current
// section may be checkpointed. Never persist credentials or raw identifiers.
export function discardEdit(key: Login, input: unknown) {
  const v = pointer.parse(input);
  return transaction(async (tx) => {
    const { d } = await locked(tx, key, v.id);
    check(
      d.state === "SETUP" &&
        d.version === v.version &&
        nextStep(d.answers) === "review",
    );
    await tx.$executeRaw`UPDATE "EnrollmentDraft" SET version=version+1,scratch='{}' WHERE id=${d.id}::uuid`;
    await log(tx, d.id, key.subject, "DISCARD_EDIT");
  });
}
export async function autosave(key: Login, input: unknown) {
  const v = pointer
    .extend({
      section: step,
      fields: z.record(
        z.string().regex(/^[a-zA-Z0-9]+$/),
        z.string().max(4200),
      ),
    })
    .parse(input);
  const fields = Object.keys(v.fields);
  const accepted: Record<string, string[]> = {
    profile: ["name", "phone", "email", "address", "theme"],
    station: ["name"],
    team: ["inspector", "contact", "manager"],
    pricing: ["priceCents"],
    hours: [
      "holidays",
      ...Array.from({ length: 7 }, (_, i) => ["start" + i, "end" + i]).flat(),
    ],
    pay: ["amountCents", "threshold", "rateCents", "eligible"],
    billing: ["termsDays", "unitCents", "prefix", "taxBps"],
    stock: [
      "observed",
      "minimumOrder",
      "reorderPoint",
      "leadDays",
      "windowDays",
    ],
    history: ["option"],
    gcaf: ["option"],
  };
  check(
    fields.every((k) => accepted[v.section].includes(k)) &&
      JSON.stringify(v.fields).length < 10000,
  );
  return transaction(async (tx) => {
    const { d } = await locked(tx, key, v.id);
    check(
      d.state === "SETUP" &&
        d.version === v.version &&
        order
          .slice(0, order.indexOf(v.section))
          .every((k) => Object.hasOwn(d.answers, k)),
    );
    await tx.$executeRaw`UPDATE "EnrollmentDraft" SET scratch=${JSON.stringify({ section: v.section, fields: v.fields })}::jsonb,version=version+1 WHERE id=${v.id}::uuid`;
    await log(tx, d.id, key.subject, "CHECKPOINT_" + v.section);
    return d.version + 1;
  });
}

export function location(key: Login, input: unknown) {
  const v = pointer
    .extend({ value: questions.station, code: proof })
    .parse(input);
  return transaction(async (tx) => {
    const { d } = await locked(tx, key, v.id);
    check(d.state === "ACTIVE" && d.version === v.version);
    await principal(tx, key, v.code);
    await limit("station:" + key.subject, 8);
    const hash = digest(v.value.number);
    await available(tx, hash);
    await tx.$executeRaw`UPDATE "EnrollmentClaim" SET state='SUPERSEDED' WHERE draft=${d.id}::uuid AND slot>0
   AND state<>'BOUND' AND (state='REJECTED' OR expires<=clock_timestamp())`;
    check(
      !(await tx.enrollmentClaim.count({
        where: {
          draft: d.id,
          slot: { gt: 0 },
          state: { in: ["PENDING", "VERIFIED"] },
        },
      })),
    );
    await tx.$executeRaw`INSERT INTO "EnrollmentClaim"(draft,slot,fingerprint,label,expires)
   SELECT ${d.id}::uuid,1+max(slot),${hash},${v.value.name},${expires(1440)} FROM "EnrollmentClaim" WHERE draft=${d.id}::uuid`;
    await tx.$executeRaw`UPDATE "EnrollmentDraft" SET version=version+1 WHERE id=${d.id}::uuid`;
    await log(tx, d.id, key.subject, "EXTRA_LOCATION");
  });
}
