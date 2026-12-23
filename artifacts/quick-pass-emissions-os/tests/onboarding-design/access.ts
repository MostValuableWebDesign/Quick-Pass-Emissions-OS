// Test-only broker. This module is not imported from the application.
import { randomBytes, randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { systemDb as db } from "@/lib/system-db";
import {
  authenticated,
  digest,
  expires,
  limit,
  mail,
  secondFactor,
  type Login,
  type Tx,
} from "@/modules/identity/account";
import { operationsEnabled } from "@/modules/identity/boundary";
import { resolve } from "@/modules/identity/scope";
import { check, requireTrial } from "../identity-design/principal";
import { admission, credential, extra, type Draft } from "./contract";

export function isolated() {
  requireTrial();
  check(operationsEnabled() && process.env.RUN_ONBOARDING_TRIAL === "1");
}
export function transaction<T>(work: (tx: Tx) => Promise<T>) {
  isolated();
  return db.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT inet_server_addr()='127.0.0.1'::inet AND inet_client_addr()='127.0.0.1'::inet
   AND current_database()=${new URL(process.env.TEST_DATABASE_URL!).pathname.slice(1)}
   AND to_regclass('enrollment.draft') IS NOT NULL AND "instanceId"::text=${process.env.QP_ENROLL_PIN!} AS ok FROM "DataStore" WHERE id='business'`;
    check(row?.ok);
    return work(tx);
  });
}
export async function log(
  tx: Tx,
  id: string | null,
  subject: string | null,
  action: string,
) {
  await tx.$executeRaw`INSERT INTO enrollment.event(draft,actor,action) VALUES (${id}::uuid,${subject},${action})`;
}
export async function principal(
  tx: Tx,
  key: Login,
  code?: string,
  operator = false,
) {
  const { p, login } = await authenticated(tx, key);
  check(p.platform === operator);
  if (code) {
    await limit("factor:" + key.subject);
    await secondFactor(tx, p, code);
  }
  return { login, home: p.user.businessId! };
}

// Separate operator entry point. Only an attested fixture mailbox receives the code.
export async function issue(key: Login, raw: unknown) {
  const v = admission.parse(raw);
  const token = randomBytes(32).toString("hex");
  await transaction(async (tx) => {
    await principal(tx, key, v.code, true);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${v.email}))`;
    await tx.$executeRaw`UPDATE enrollment.permit SET used=clock_timestamp() WHERE email=${v.email} AND used IS NULL`;
    await tx.$executeRaw`INSERT INTO enrollment.permit(digest,email,purpose,mode,issuer,expires)
     VALUES(${digest(token)},${v.email},${v.purpose},${v.mode},${key.subject},${expires(30)})`;
    await log(tx, null, key.subject, "ISSUED_" + v.purpose);
  });
  await mail(v.email, v.purpose, token);
}

async function shell(tx: Tx) {
  const id = "trial-" + randomUUID();
  return tx.business.create({
    data: {
      id,
      slug: id,
      name: "Private setup",
      environmentIntegrations: false,
      setupRequired: true,
    },
  });
}

export async function register(input: unknown) {
  isolated();
  const v = credential.parse(input);
  return transaction(async (tx) => {
    await limit("enroll:" + v.email, 4);
    await limit("enroll:loopback", 20);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${v.email}))`;
    const [ticket] = await tx.$queryRaw<
      { mode: string }[]
    >`UPDATE enrollment.permit t SET used=clock_timestamp()
    WHERE digest=${digest(v.token)} AND email=${v.email} AND used IS NULL AND expires>clock_timestamp()
      AND EXISTS (SELECT FROM "AccessIdentity" i JOIN "User" u ON u.id=i."userId" WHERE i."userId"=t.issuer AND i.platform AND u.active
        AND i."confirmedAt" IS NOT NULL AND i."verifiedAt" IS NOT NULL AND i."verifiedEmail"=u.email)
    RETURNING mode`;
    check(ticket);
    const found = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM "User" WHERE lower(trim(email))=${v.email}`;
    check(!found.length);
    const home = await shell(tx);
    const id = randomUUID();
    await tx.user.create({
      data: {
        id,
        businessId: home.id,
        email: v.email,
        name: v.name,
        role: "OWNER",
        emailVerified: false,
        active: true,
        allStations: false,
        businessWideAccess: false,
        accessIdentity: { create: {} },
        accounts: {
          create: {
            id: randomUUID(),
            providerId: "credential",
            accountId: id,
            password: await hashPassword(v.password),
          },
        },
      },
    });
    const [row] = await tx.$queryRaw<
      { id: string }[]
    >`INSERT INTO enrollment.draft(subject,business,request,mode,permit)
    VALUES(${id},${home.id},${randomUUID()}::uuid,${ticket.mode},${digest(v.token)}) RETURNING id`;
    await log(tx, row.id, id, "REGISTERED");
  });
}

// Additional businesses use the existing signed subject. No identity copies.
export async function additional(key: Login, input: unknown) {
  const v = extra.parse(input);
  return transaction(async (tx) => {
    const { login } = await principal(tx, key);
    check(
      login.memberId &&
        login.stationId &&
        login.revision &&
        login.nonce === v.nonce,
    );
    const { m } = await resolve(
      tx,
      key.subject,
      login.memberId,
      login.stationId,
      login.revision,
      true,
    );
    check(m.role === "OWNER");
    const [prior] = await tx.$queryRaw<
      { id: string; source: string }[]
    >`SELECT id,source FROM enrollment.draft
     WHERE subject=${key.subject} AND request=${v.request}::uuid`;
    if (prior) {
      check(prior.source === m.id);
      return prior.id;
    }
    await limit("enroll:owner:" + key.subject, 3);
    await principal(tx, key, v.code);
    // A trial cannot mint further trials or restart its own clock.
    check(
      !(
        await tx.$queryRaw<
          unknown[]
        >`SELECT 1 FROM enrollment.draft WHERE business=${m.businessId}`
      ).length,
    );
    const home = await shell(tx);
    const [row] = await tx.$queryRaw<
      { id: string }[]
    >`INSERT INTO enrollment.draft(subject,business,request,mode,source,source_revision)
     VALUES(${key.subject},${home.id},${v.request}::uuid,'TRIAL',${m.id},${m.revision}) RETURNING id`;
    await log(tx, row.id, key.subject, "ADDITIONAL");
    return row.id;
  });
}

export async function locked(tx: Tx, key: Login, id: string) {
  const identity = await principal(tx, key);
  const [d] = await tx.$queryRaw<
    Draft[]
  >`SELECT * FROM enrollment.draft WHERE subject=${key.subject} AND id=${id}::uuid FOR UPDATE`;
  check(d && d.state !== "EXPIRED" && (!d.expires || d.expires > new Date()));
  if (d.source && d.state === "SETUP") {
    const login = identity.login;
    check(
      login.memberId === d.source &&
        login.stationId &&
        login.revision === d.source_revision,
    );
    const { m } = await resolve(
      tx,
      key.subject,
      d.source,
      login.stationId,
      login.revision!,
      true,
    );
    check(m.role === "OWNER");
  }
  await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${d.business} FOR UPDATE`;
  if (d.state === "ACTIVE") {
    const m = await tx.accessMember.findFirstOrThrow({
      where: {
        businessId: d.business,
        subject: key.subject,
        role: "OWNER",
        state: "ACTIVE",
      },
    });
    check(m.legacyAll === null);
  }
  return { d, ...identity };
}
export function mine(key: Login) {
  return transaction(async (tx) => {
    await principal(tx, key);
    await tx.$queryRaw`SELECT set_config('qp.enrolling',${key.subject},true)`;
    await tx.$executeRawUnsafe("SET LOCAL ROLE qp_enroll");
    return tx.$queryRaw<
      { id: string; state: string; version: number; mode: string }[]
    >`SELECT id,state,version,mode FROM enrollment.draft WHERE state<>'EXPIRED' AND (expires IS NULL OR expires>clock_timestamp()) ORDER BY created DESC`;
  });
}
