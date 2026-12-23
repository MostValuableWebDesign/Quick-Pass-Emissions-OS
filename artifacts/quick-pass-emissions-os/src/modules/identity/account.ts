import type { AccessIdentity, Prisma } from "@prisma/client";
import { createOTP } from "@better-auth/utils/otp";
import {
  hashPassword,
  verifyPassword,
  symmetricEncrypt,
  symmetricDecrypt,
} from "better-auth/crypto";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { lstat, writeFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, isAbsolute } from "node:path";
import { auth } from "@/lib/auth";
import { scoped } from "@/lib/service-db";
const db = scoped("accounts");
import { mailEnabled, enqueue } from "../integrations/mail";
import { enabled, requireAccess as check } from "./boundary";

export type Tx = Prisma.TransactionClient;
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
const random = () => randomBytes(32).toString("hex");
export const expires = (minutes: number) =>
  new Date(Date.now() + minutes * 60000);

// Limits are persisted outside the operation transaction, including failed attempts.
export async function limit(key: string, max = 6) {
  check(enabled());
  const [r] = await db.$queryRaw<
    { count: number }[]
  >`INSERT INTO "RateLimit"(id,key,count,"lastRequest")
 VALUES(${randomUUID()},${"workspace:" + digest(key)},1,${BigInt(Date.now())})
 ON CONFLICT (key) DO UPDATE SET
 count=CASE WHEN "RateLimit"."lastRequest"<excluded."lastRequest"-60000 THEN 1 ELSE "RateLimit".count+1 END,
 "lastRequest"=CASE WHEN "RateLimit"."lastRequest"<excluded."lastRequest"-60000 THEN excluded."lastRequest" ELSE "RateLimit"."lastRequest" END
 RETURNING count`;
  check(r.count <= max);
}
// Files are delivered to a local operator-owned test inbox outside the app.
// A real mail transport is intentionally unavailable in this environment.
export async function mail(email: string, kind: string, token: string) {
  check(enabled() && email.endsWith("@example.test"));
  const dir = process.env.QP_TEST_MAILBOX!;
  check(dir && isAbsolute(dir));
  const stat = await lstat(dir);
  const root = await realpath(dir);
  check(
    stat.isDirectory() &&
      (stat.mode & 0o077) === 0 &&
      stat.uid === process.getuid?.() &&
      root.startsWith((await realpath(tmpdir())) + "/") &&
      !root.startsWith(process.cwd() + "/") &&
      root !== process.cwd(),
  );
  await writeFile(
    join(root, randomUUID() + ".json"),
    JSON.stringify({ email, kind, token }),
    { flag: "wx", mode: 0o600 },
  );
}

async function lock(tx: Tx, id: string) {
  const row =
    await tx.$queryRaw`SELECT "userId" FROM "AccessIdentity" WHERE "userId"=${id} FOR UPDATE`;
  check(Array.isArray(row) && row.length === 1);
  const principal = await tx.accessIdentity.findUniqueOrThrow({
    where: { userId: id },
    include: {
      user: {
        select: { active: true, role: true, email: true, businessId: true },
      },
    },
  });
  check(
    principal.user.active &&
      ["ADMIN", "OWNER"].includes(principal.user.role) &&
      principal.user.businessId,
  );
  const [address] = await tx.$queryRaw<
    { unique: boolean }[]
  >`SELECT count(*)=1 AS "unique" FROM "User" WHERE lower(trim(email))=lower(trim(${principal.user.email}::text))`;
  check(address.unique);
  return principal;
}
type Subject = Awaited<ReturnType<typeof lock>>;
export async function securityLog(tx: Tx, p: Subject, action: string) {
  await tx.auditLog.create({
    data: {
      businessId: p.user.businessId!,
      actorId: p.userId,
      entityId: p.userId,
      action: "ACCESS_" + action,
      details: { source: "isolated" },
    },
  });
}
export async function signed(headers: Headers) {
  check(enabled());
  const current = await auth.api.getSession({ headers }).catch(() => null);
  check(current);
  const proof = headers
    .get("cookie")
    ?.match(/(?:^|;\s*)qp-factor=([a-f0-9]{64})(?:;|$)/)?.[1];
  return {
    sessionId: current.session.id,
    subject: current.user.id,
    proofDigest: proof ? digest(proof) : undefined,
  };
}
export type Login = Awaited<ReturnType<typeof signed>>;
export async function session(tx: Tx, key: Login) {
  const p = await lock(tx, key.subject);
  const rows = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM "Session" WHERE id=${key.sessionId}
 AND "userId"=${p.userId} AND "expiresAt">clock_timestamp() AT TIME ZONE 'UTC'
 AND "createdAt">(clock_timestamp() AT TIME ZONE 'UTC')-interval '12 hours' FOR UPDATE`;
  check(rows.length === 1);
  const login = await tx.accessLogin.findUnique({
    where: { sessionId: key.sessionId },
  });
  check(!login || login.proofDigest === key.proofDigest);
  return {
    p,
    login,
    verified: p.verifiedEmail === p.user.email && !!p.verifiedAt,
  };
}
export async function authenticated(tx: Tx, key: Login) {
  const { p, login, verified } = await session(tx, key);
  check(verified && p.confirmedAt && login);
  return { p, login };
}

async function challenge(tx: Tx, p: Subject, kind: "VERIFY" | "RESET") {
  const token = random();
  await tx.accessToken.updateMany({
    where: { userId: p.userId, kind, usedAt: null },
    data: { usedAt: new Date() },
  });
  await tx.accessToken.create({
    data: {
      digest: digest(token),
      kind,
      userId: p.userId,
      email: p.user.email,
      expiresAt: expires(15),
    },
  });
  if (mailEnabled() && p.user.businessId !== "quick-pass") {
    await enqueue(tx, {
      business: null,
      email: p.user.email,
      purpose: kind,
      kind,
      token,
    });
    return null;
  }
  return { token, email: p.user.email };
}
export async function sendChallenge(who: Login | string) {
  const kind = typeof who === "string" ? "RESET" : "VERIFY";
  await limit(kind + (typeof who === "string" ? who : who.subject), 3);
  const result = await db.$transaction(async (tx) => {
    if (typeof who === "string") {
      const identity = await tx.accessIdentity.findFirst({
        where: {
          verifiedEmail: who,
          user: {
            email: who,
            active: true,
            accounts: { some: { providerId: "credential" } },
          },
        },
      });
      if (!identity) return null;
      const p = await lock(tx, identity.userId);
      if (!p.confirmedAt || p.verifiedEmail !== who || p.user.email !== who)
        return null;
      return challenge(tx, p, "RESET");
    }
    const { p, verified } = await session(tx, who);
    check(!verified);
    return challenge(tx, p, "VERIFY");
  });
  if (result) await mail(result.email, kind, result.token);
}
async function consume(tx: Tx, p: Subject, kind: string, token: string) {
  const used = await tx.accessToken.updateMany({
    where: {
      digest: digest(token),
      kind,
      usedAt: null,
      userId: p.userId,
      email: p.user.email,
      expiresAt: { gt: new Date() },
    },
    data: { usedAt: new Date() },
  });
  check(used.count === 1);
}
export async function verifyAddress(key: Login, token: string) {
  await limit("verify:" + key.subject);
  return db.$transaction(async (tx) => {
    const { p } = await session(tx, key);
    await consume(tx, p, "VERIFY", token);
    await tx.accessIdentity.update({
      where: { userId: key.subject },
      data: { verifiedEmail: p.user.email, verifiedAt: new Date() },
    });
    await tx.user.update({
      where: { id: p.userId, email: p.user.email },
      data: { emailVerified: true },
    });
    await securityLog(tx, p, "EMAIL_VERIFIED");
  });
}
export async function passwordCheck(tx: Tx, userId: string, password: string) {
  const account = await tx.account.findFirstOrThrow({
    where: { userId, providerId: "credential" },
  });
  check(
    account.password &&
      (await verifyPassword({ password, hash: account.password })),
  );
}
export async function beginEnrollment(key: Login, password: string) {
  await limit("password:" + key.subject, 5);
  return db.$transaction(async (tx) => {
    const { p, verified } = await session(tx, key);
    check(verified && !p.confirmedAt);
    await passwordCheck(tx, key.subject, password);
    const secret = randomBytes(24).toString("base64url");
    const sealed = await symmetricEncrypt({
      key: process.env.QP_IDENTITY_KEY!,
      data: JSON.stringify([key.subject, secret]),
    });
    await tx.accessIdentity.update({
      where: { userId: key.subject },
      data: {
        pendingLogin: key.sessionId,
        pendingUntil: expires(10),
        secret: sealed,
      },
    });
    await securityLog(tx, p, "ENROLLMENT_STARTED");
    return createOTP(secret).url("Quick Pass OS", p.user.email);
  });
}

async function totp(tx: Tx, p: AccessIdentity, code: string) {
  check(p.secret && /^\d{6}$/.test(code));
  const [subject, secret] = JSON.parse(
    await symmetricDecrypt({
      key: process.env.QP_IDENTITY_KEY!,
      data: p.secret,
    }),
  );
  const step = Math.floor(Date.now() / 30000);
  check(
    subject === p.userId &&
      step > p.lastStep &&
      (await createOTP(secret).verify(code, { window: 0 })) &&
      Math.floor(Date.now() / 30000) === step,
  );
  await tx.accessIdentity.update({
    where: { userId: p.userId, lastStep: p.lastStep },
    data: { lastStep: step },
  });
}
export async function secondFactor(tx: Tx, p: Subject, code: string) {
  check(p.confirmedAt && p.verifiedEmail === p.user.email);
  if (/^[a-f0-9]{32}$/.test(code)) {
    const used = await tx.accessCode.updateMany({
      where: { userId: p.userId, digest: digest(code), usedAt: null },
      data: { usedAt: new Date() },
    });
    check(used.count === 1);
    await securityLog(tx, p, "RECOVERY_CODE_USED");
  } else await totp(tx, p, code);
}
async function replaceCodes(tx: Tx, p: Subject) {
  const codes = Array.from({ length: 10 }, () =>
    randomBytes(16).toString("hex"),
  );
  await tx.accessCode.updateMany({
    where: { userId: p.userId, usedAt: null },
    data: { usedAt: new Date() },
  });
  await tx.accessCode.createMany({
    data: codes.map((code) => ({ userId: p.userId, digest: digest(code) })),
  });
  await securityLog(tx, p, "CODES_REPLACED");
  return codes;
}
export async function verifyFactor(key: Login, code: string) {
  await limit("factor:" + key.subject);
  return db.$transaction(async (tx) => {
    const { p, verified, login } = await session(tx, key);
    check(verified && !login);
    let codes;
    if (!p.confirmedAt) {
      check(
        p.pendingLogin === key.sessionId &&
          p.pendingUntil &&
          p.pendingUntil > new Date(),
      );
      await totp(tx, p, code);
      await tx.accessIdentity.update({
        where: { userId: p.userId },
        data: {
          confirmedAt: new Date(),
          pendingLogin: null,
          pendingUntil: null,
        },
      });
      codes = await replaceCodes(tx, p);
    } else await secondFactor(tx, p, code);
    // Possession of the pre-MFA session cookie alone must never inherit this elevation.
    const proof = random();
    await tx.accessLogin.create({
      data: {
        sessionId: key.sessionId,
        proofDigest: digest(proof),
        verifiedAt: new Date(),
      },
    });
    await securityLog(tx, p, "MFA_VERIFIED");
    return { codes, proof };
  });
}
export async function resetPassword(
  token: string,
  password: string,
  code: string,
) {
  check(enabled() && password.length >= 12 && password.length <= 128);
  const row = await db.accessToken.findUnique({
    where: { digest: digest(token) },
  });
  check(
    row && row.kind === "RESET" && !row.usedAt && row.expiresAt > new Date(),
  );
  await limit("factor:" + row.userId);
  return db.$transaction(async (tx) => {
    const p = await lock(tx, row.userId);
    await consume(tx, p, "RESET", token);
    await secondFactor(tx, p, code);
    const updated = await tx.account.updateMany({
      where: { userId: p.userId, providerId: "credential" },
      data: { password: await hashPassword(password) },
    });
    check(updated.count === 1);
    await tx.session.deleteMany({ where: { userId: p.userId } });
    await tx.accessToken.updateMany({
      where: { userId: p.userId, usedAt: null },
      data: { usedAt: new Date() },
    });
    await securityLog(tx, p, "PASSWORD_RESET");
  });
}
export async function devices(key: Login, code: string, device?: string) {
  await limit("factor:" + key.subject);
  return db.$transaction(async (tx) => {
    const { p } = await authenticated(tx, key);
    await secondFactor(tx, p, code);
    if (!device) return replaceCodes(tx, p);
    const sessions = await tx.session.findMany({
      where: { userId: p.userId },
      select: { id: true },
    });
    const id = sessions.find((s) => digest(s.id) === device)?.id;
    check(id && id !== key.sessionId);
    await tx.session.delete({ where: { id, userId: p.userId } });
    await securityLog(tx, p, "SESSION_REVOKED");
  });
}
