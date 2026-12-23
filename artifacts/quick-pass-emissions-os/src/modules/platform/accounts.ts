import { randomBytes, randomUUID, createHash } from "node:crypto";
import { lstat, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool, type PoolClient as Client } from "pg";
import {
  generateRegistrationOptions,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type RegistrationResponseJSON,
  type AuthenticationResponseJSON,
} from "@simplewebauthn/server";
import { z } from "zod";
import {
  hashPassword,
  verifyPassword,
  symmetricEncrypt,
  symmetricDecrypt,
} from "better-auth/crypto";
import { createOTP } from "@better-auth/utils/otp";
import { requireAccess as check } from "@/modules/identity/boundary";
import { origin } from "./boundary";
import { rights, type Duty, type Page } from "./policy";

export const duty = z.enum([
  "Director",
  "Trust",
  "Revenue",
  "Operations",
  "Support",
  "Audit",
]);
export const address = z
  .email()
  .max(200)
  .toLowerCase()
  .endsWith("@operator.test");
const password = z.string().min(14).max(128);
const raw = () => randomBytes(32).toString("hex");
const digest = (s: string) =>
  createHash("sha256")
    .update("operator/" + s)
    .digest("hex");
const opaque = z.string().regex(/^[a-f0-9]{64}$/);
const roles: Record<Duty, string> = {
  Director: "director",
  Revenue: "revenue",
  Operations: "ops",
  Support: "support",
  Trust: "trust",
  Audit: "audit",
};
export type Operator = { id: string; duty: Duty; epoch: number; email: string };
type Identity = Operator & {
  secret: string;
  password: string;
  step: string;
  active: boolean;
};
let operators: Pool | undefined;
let database: string | undefined;
async function checkout() {
  const url = process.env.QP_OPERATOR_URL!;
  if (!operators || url !== database) {
    if (operators) await operators.end();
    database = url;
    operators = new Pool({
      connectionString: url,
      max: 4,
      connectionTimeoutMillis: 4000,
      idleTimeoutMillis: 10000,
      allowExitOnIdle: true,
    });
    operators.on("error", () => console.error("Operator connection discarded"));
  }
  return operators.connect();
}
export async function transaction<T>(
  work: (tx: Client) => Promise<T>,
  report = false,
) {
  check(origin());
  const tx = await checkout();
  let discard = false;
  try {
    await tx.query(report ? "BEGIN ISOLATION LEVEL REPEATABLE READ" : "BEGIN");
    await tx.query("SET LOCAL statement_timeout='8s'");
    await tx.query("SET LOCAL ROLE qp_operator_auth");
    const {
      rows: [r],
    } = await tx.query(
      `SELECT platform.pin()=$1 AND session_user='qp_console'
  AND inet_server_addr()='127.0.0.1'::inet AND inet_client_addr()='127.0.0.1'::inet
  AND current_database()=$2 AND inet_server_port()=$3 AS ok`,
      [
        process.env.QP_OPERATOR_PIN,
        new URL(process.env.QP_OPERATOR_URL!).pathname.slice(1),
        Number(new URL(process.env.QP_OPERATOR_URL!).port),
      ],
    );
    check(r?.ok);
    const result = await work(tx);
    await tx.query("COMMIT");
    return result;
  } catch (e) {
    try {
      await tx.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw e;
  } finally {
    tx.release(discard);
  }
}
export async function event(
  tx: Client,
  actor: string,
  action: string,
  target: string,
  reason: string,
) {
  await tx.query("SET LOCAL ROLE qp_operator_auth");
  await tx.query(
    "INSERT INTO platform.event(actor,action,target,reason) VALUES ($1,$2,$3,$4)",
    [actor, action, target, reason],
  );
}
// Always commit the rate counter, even when the credential transaction rolls back.
async function throttle(key: string, n = 8) {
  const count = await transaction(
    async (tx) =>
      (
        await tx.query(
          `INSERT INTO platform.attempt VALUES ($1,clock_timestamp(),1)
 ON CONFLICT(bucket) DO UPDATE SET n=CASE WHEN attempt.since<clock_timestamp()-interval '1 minute' THEN 1 ELSE attempt.n+1 END,
 since=CASE WHEN attempt.since<clock_timestamp()-interval '1 minute' THEN clock_timestamp() ELSE attempt.since END RETURNING n`,
          [digest(key)],
        )
      ).rows[0].n,
  );
  check(count <= n);
}
export async function denied(kind: "READ" | "POST", token: string) {
  await transaction(async (tx) => {
    const {
      rows: [o],
    } = await tx.query(
      `SELECT o.id FROM platform.operator o JOIN platform.session s ON s.subject=o.id
 WHERE s.digest=$1 AND s.expires>clock_timestamp() AND s.revoked IS NULL AND s.epoch=o.epoch AND o.active`,
      [digest(token)],
    );
    await event(tx, o?.id ?? "unknown", "DENIED", kind, "VALIDATION");
  });
}
async function deliver(email: string, kind: string, token: string) {
  const dir = process.env.QP_OPERATOR_MAILBOX;
  check(dir && dir !== process.env.QP_TEST_MAILBOX);
  const st = await lstat(dir);
  check(
    st.isDirectory() &&
      st.uid === process.getuid?.() &&
      (st.mode & 0o077) === 0 &&
      (await realpath(dir)).startsWith((await realpath(tmpdir())) + "/") &&
      !(await realpath(dir)).startsWith((await realpath(process.cwd())) + "/"),
  );
  await writeFile(
    join(dir, randomUUID() + ".json"),
    JSON.stringify({ email, kind, token }),
    { flag: "wx", mode: 0o600 },
  );
}
async function issue(
  tx: Client,
  id: string,
  email: string,
  kind: "RECOVER" | "INVITE",
) {
  const token = raw();
  await tx.query(
    "UPDATE platform.token SET used=clock_timestamp() WHERE subject=$1 AND kind IN ('RECOVER','INVITE') AND used IS NULL",
    [id],
  );
  await tx.query(
    "INSERT INTO platform.token(digest,subject,kind,expires) VALUES ($1,$2,$3,clock_timestamp()+interval '15 minutes')",
    [digest(token), id, kind],
  );
  await deliver(email, kind, token);
}
export async function invite(tx: Client, email: string, role: Duty) {
  await tx.query("SET LOCAL ROLE qp_operator_auth");
  const {
    rows: [o],
  } = await tx.query(
    `INSERT INTO platform.operator(email,duty) VALUES ($1,$2)
 ON CONFLICT(email) DO UPDATE SET epoch=operator.epoch+1 WHERE operator.duty=excluded.duty AND NOT operator.active AND operator.revoked IS NULL RETURNING id`,
    [address.parse(email), duty.parse(role)],
  );
  check(o);
  await issue(tx, o.id, email, "INVITE");
  return String(o.id);
}
// Command-line initialization only. Never called by an HTTP request.
export function bootstrap(first: string, second: string) {
  return transaction(async (tx) => {
    await tx.query("LOCK TABLE platform.operator IN EXCLUSIVE MODE");
    check(
      !(await tx.query("SELECT 1 FROM platform.operator LIMIT 1")).rowCount,
    );
    check(address.parse(first) !== address.parse(second));
    for (const email of [first, second]) {
      const id = await invite(tx, address.parse(email), "Director");
      await event(tx, "bootstrap", "INVITE", id, "Director");
    }
  });
}
export async function recovery(email: string) {
  const e = address.parse(email);
  await throttle("recovery:" + e, 3);
  await transaction(async (tx) => {
    const {
      rows: [o],
    } = await tx.query(
      "SELECT id FROM platform.operator WHERE active AND email=$1 FOR UPDATE",
      [e],
    );
    if (o) {
      await issue(tx, o.id, e, "RECOVER");
      await event(tx, o.id, "RECOVERY_REQUEST", "account", "MAILBOX");
    }
  });
}
async function backup(tx: Client, id: string, code: string) {
  check(/^[a-f0-9]{32}$/.test(code));
  check(
    (
      await tx.query(
        "UPDATE platform.token SET used=clock_timestamp() WHERE subject=$1 AND digest=$2 AND kind='BACKUP' AND used IS NULL AND expires>clock_timestamp()",
        [id, digest(code)],
      )
    ).rowCount === 1,
  );
}
export async function begin(token: string, pass: string, rescue?: string) {
  const id = digest(opaque.parse(token));
  password.parse(pass);
  await throttle("setup:" + id);
  return transaction(async (tx) => {
    const {
      rows: [o],
    } = await tx.query(
      `SELECT o.id,o.email,o.password,t.kind FROM platform.token t JOIN platform.operator o ON o.id=t.subject
   WHERE t.digest=$1 AND t.used IS NULL AND t.expires>clock_timestamp() AND o.revoked IS NULL
    AND ((t.kind='INVITE' AND NOT o.active) OR (t.kind='RECOVER' AND o.active)) FOR UPDATE OF o,t`,
      [id],
    );
    check(o);
    if (o.kind === "RECOVER") {
      await backup(tx, o.id, rescue ?? "");
      check(!(await verifyPassword({ password: pass, hash: o.password })));
      // The verified recovery ceremony fences the missing device immediately.
      // A mailbox request alone cannot evict an operator.
      await tx.query(
        "UPDATE platform.operator SET epoch=epoch+1,password=$2 WHERE id=$1",
        [o.id, await hashPassword(raw())],
      );
      await invalidate(tx, o.id, false);
    }
    const secret = randomBytes(24).toString("base64url");
    const stage = raw();
    const envelope = await symmetricEncrypt({
      key: process.env.QP_OPERATOR_KEY!,
      data: JSON.stringify([o.id, secret]),
    });
    await tx.query(
      "UPDATE platform.token SET used=clock_timestamp() WHERE digest=$1",
      [id],
    );
    await tx.query(
      "INSERT INTO platform.token(digest,subject,kind,expires,secret,password) VALUES ($1,$2,'SETUP',clock_timestamp()+interval '10 minutes',$3,$4)",
      [digest(stage), o.id, envelope, await hashPassword(pass)],
    );
    await event(tx, o.id, "BEGIN", o.kind, "MFA");
    return {
      stage,
      secret: new URL(
        createOTP(secret).url("Quick Pass Operators", o.email),
      ).searchParams.get("secret")!,
    };
  });
}
async function totp(id: string, envelope: string, code: string, last: number) {
  const [subject, secret] = JSON.parse(
    await symmetricDecrypt({
      key: process.env.QP_OPERATOR_KEY!,
      data: envelope,
    }),
  );
  const step = Math.floor(Date.now() / 30000);
  check(
    id === subject &&
      step > last &&
      /^\d{6}$/.test(code) &&
      (await createOTP(secret).verify(code, { window: 0 })) &&
      step === Math.floor(Date.now() / 30000),
  );
  return step;
}
async function session(tx: Client, id: string) {
  const token = raw();
  check(
    (
      await tx.query(
        "INSERT INTO platform.session SELECT $1,id,epoch,clock_timestamp()+interval '15 minutes',NULL FROM platform.operator WHERE id=$2 AND active",
        [digest(token), id],
      )
    ).rowCount === 1,
  );
  await event(tx, id, "LOGIN", "session", "MFA");
  return token;
}
async function invalidate(tx: Client, id: string, retire = true) {
  await tx.query(
    "UPDATE platform.challenge SET used=clock_timestamp() WHERE subject=$1 AND used IS NULL",
    [id],
  );
  if (retire)
    await tx.query(
      "UPDATE platform.passkey SET revoked=clock_timestamp() WHERE subject=$1 AND revoked IS NULL",
      [id],
    );
  await tx.query(
    "UPDATE platform.session SET revoked=clock_timestamp() WHERE subject=$1 AND revoked IS NULL",
    [id],
  );
  await tx.query(
    "UPDATE platform.token SET used=clock_timestamp() WHERE subject=$1 AND used IS NULL AND ($2 OR kind<>'BACKUP')",
    [id, retire],
  );
}
export async function finish(token: string, code: string) {
  const id = digest(opaque.parse(token));
  await throttle("finish:" + id);
  return transaction(async (tx) => {
    const {
      rows: [p],
    } = await tx.query(
      `SELECT t.subject,t.secret,t.password FROM platform.token t JOIN platform.operator o ON o.id=t.subject WHERE t.digest=$1 AND t.kind='SETUP'
   AND t.used IS NULL AND t.expires>clock_timestamp() AND o.revoked IS NULL FOR UPDATE OF t,o`,
      [id],
    );
    check(p);
    const step = await totp(p.subject, p.secret, code, -1);
    await invalidate(tx, p.subject);
    await tx.query(
      "UPDATE platform.operator SET active=true,epoch=epoch+1,password=$2,secret=$3,step=$4 WHERE id=$1",
      [p.subject, p.password, p.secret, step],
    );
    const codes = Array.from({ length: 10 }, () =>
      randomBytes(16).toString("hex"),
    );
    await tx.query(
      "INSERT INTO platform.token(digest,subject,kind,expires) SELECT x,$1,'BACKUP',clock_timestamp()+interval '365 days' FROM unnest($2::text[]) x",
      [p.subject, codes.map(digest)],
    );
    await event(tx, p.subject, "ENROLL", "MFA", "REVOKE_PRIOR");
    return { token: await session(tx, p.subject), codes };
  });
}
async function factor(tx: Client, o: Identity, code: string) {
  if (code.length === 32) {
    await backup(tx, o.id, code);
    await event(tx, o.id, "BACKUP_USED", "MFA", "ONE_USE");
  } else {
    const step = await totp(o.id, o.secret, code, Number(o.step));
    await tx.query("UPDATE platform.operator SET step=$2 WHERE id=$1", [
      o.id,
      step,
    ]);
  }
}
export async function login(email: string, pass: string, code: string) {
  const e = address.parse(email);
  password.parse(pass);
  await throttle("login:" + e);
  return transaction(async (tx) => {
    const {
      rows: [o],
    } = await tx.query<Identity>(
      "SELECT * FROM platform.operator WHERE email=$1 AND active FOR UPDATE",
      [e],
    );
    check(o && (await verifyPassword({ password: pass, hash: o.password })));
    check(
      !(
        await tx.query(
          "SELECT 1 FROM platform.passkey WHERE subject=$1 AND revoked IS NULL",
          [o.id],
        )
      ).rowCount,
    );
    await factor(tx, o, code);
    return session(tx, o.id);
  });
}
export async function run<T>(
  token: string,
  page: Page | undefined,
  proof: string | undefined,
  work: (tx: Client, o: Operator) => Promise<T>,
) {
  const hash = digest(opaque.parse(token));
  if (proof !== undefined) await throttle("factor:" + hash);
  return transaction(async (tx) => {
    const {
      rows: [o],
    } = await tx.query<Identity>(
      `SELECT o.* FROM platform.operator o JOIN platform.session s ON s.subject=o.id
   WHERE s.digest=$1 AND s.expires>clock_timestamp() AND s.revoked IS NULL AND s.epoch=o.epoch AND o.active FOR UPDATE OF o,s`,
      [hash],
    );
    check(o && (!page || (rights[o.duty] as readonly Page[]).includes(page)));
    if (proof !== undefined) await factor(tx, o, proof);
    await tx.query("SELECT set_config('qp.operator',$1,true)", [hash]);
    await tx.query("SET LOCAL ROLE qp_operator_" + roles[duty.parse(o.duty)]);
    const result = await work(tx, {
      id: o.id,
      duty: o.duty,
      epoch: o.epoch,
      email: o.email,
    });
    return result;
  }, proof === undefined);
}
export function logout(token: string) {
  return run(token, undefined, undefined, async (tx, o) => {
    await event(tx, o.id, "LOGOUT", "session", "OPERATOR");
    await tx.query(
      "UPDATE platform.session SET revoked=clock_timestamp() WHERE digest=$1",
      [digest(token)],
    );
  });
}
export function revoke(token: string, code: string, id: string) {
  return run(
    token,
    "Security & Audit",
    z.string().min(6).max(64).parse(code),
    async (tx, o) => {
      check(o.duty === "Director" && o.id !== z.uuid().parse(id));
      await event(tx, o.id, "REVOKE", id, "OPERATOR");
      await tx.query("SELECT pg_advisory_xact_lock(837012)");
      check(
        (
          await tx.query(
            "UPDATE platform.operator SET active=false,revoked=clock_timestamp(),epoch=epoch+1 WHERE id=$1 AND revoked IS NULL",
            [id],
          )
        ).rowCount === 1,
      );
      await invalidate(tx, id);
    },
  );
}

const rpID = "localhost";
const rpName = "Quick Pass OS Operators";
type KeyRecord = { id: string; public_key: Buffer; counter: string };
async function challenge(
  tx: Client,
  o: Operator,
  nonce: string,
  binding?: string,
) {
  const handle = raw(),
    purpose = binding ? "ENROLL" : "LOGIN";
  await tx.query(
    "UPDATE platform.challenge SET used=clock_timestamp() WHERE subject=$1 AND used IS NULL AND purpose=$2",
    [o.id, purpose],
  );
  await tx.query(
    `INSERT INTO platform.challenge(digest,subject,epoch,purpose,challenge,binding,origin,expires)
 VALUES ($1,$2,$3,$4,$5,$6,$7,clock_timestamp()+interval '2 minutes')`,
    [digest(handle), o.id, o.epoch, purpose, nonce, binding ?? null, origin()],
  );
  return handle;
}
export async function registerOptions(token: string, code: string) {
  return run(
    token,
    undefined,
    z.string().min(6).max(64).parse(code),
    async (tx, o) => {
      await event(tx, o.id, "PASSKEY_BEGIN", "enroll", "STEP_UP");
      check(
        !(
          await tx.query(
            "SELECT 1 FROM platform.passkey WHERE subject=$1 AND revoked IS NULL",
            [o.id],
          )
        ).rowCount,
      );
      const options = await generateRegistrationOptions({
        rpID,
        rpName,
        userID: new TextEncoder().encode(o.id),
        userName: o.email,
        attestationType: "none",
        authenticatorSelection: {
          userVerification: "required",
          residentKey: "preferred",
        },
        timeout: 90000,
      });
      return {
        options,
        handle: await challenge(tx, o, options.challenge, digest(token)),
      };
    },
  );
}
export async function authenticationOptions(email: string, pass: string) {
  const e = address.parse(email);
  password.parse(pass);
  await throttle("login:" + e);
  return transaction(async (tx) => {
    const {
      rows: [o],
    } = await tx.query<Identity>(
      "SELECT * FROM platform.operator WHERE email=$1 AND active AND revoked IS NULL FOR UPDATE",
      [e],
    );
    check(o && (await verifyPassword({ password: pass, hash: o.password })));
    const {
      rows: [key],
    } = await tx.query<KeyRecord>(
      "SELECT id FROM platform.passkey WHERE subject=$1 AND epoch=$2 AND revoked IS NULL",
      [o.id, o.epoch],
    );
    check(key);
    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: "required",
      allowCredentials: [{ id: key.id }],
      timeout: 90000,
    });
    return { options, handle: await challenge(tx, o, options.challenge) };
  });
}
export async function verifyKey(
  handle: string,
  serialized: string,
  token?: string,
) {
  const site = origin();
  check(site && serialized.length <= 14000);
  const digestId = digest(opaque.parse(handle));
  await throttle("passkey:" + digestId, 4);
  return transaction(async (tx) => {
    const {
      rows: [o],
    } = await tx.query<Operator & { challenge: string }>(
      `SELECT o.id,o.duty,o.epoch,o.email,c.challenge FROM platform.operator o JOIN platform.challenge c ON c.subject=o.id
 WHERE c.digest=$1 AND c.used IS NULL AND c.expires>clock_timestamp() AND c.origin=$2 AND c.epoch=o.epoch AND o.active AND o.revoked IS NULL AND c.purpose=$3
 AND (c.binding IS NULL OR (c.binding=$4 AND EXISTS(SELECT FROM platform.session s WHERE s.digest=c.binding AND s.subject=o.id AND s.epoch=o.epoch AND s.revoked IS NULL AND s.expires>clock_timestamp()))) FOR UPDATE OF o,c`,
      [
        digestId,
        site,
        token !== undefined ? "ENROLL" : "LOGIN",
        token === undefined ? null : digest(opaque.parse(token)),
      ],
    );
    check(o);
    const response = JSON.parse(serialized);
    const expected = {
      expectedOrigin: site,
      expectedRPID: rpID,
      expectedChallenge: o.challenge,
      requireUserVerification: true,
    };
    if (token !== undefined) {
      const verified = await verifyRegistrationResponse({
        ...expected,
        response: response as RegistrationResponseJSON,
      });
      check(verified.verified && verified.registrationInfo.userVerified);
      const k = verified.registrationInfo.credential;
      await tx.query(
        "INSERT INTO platform.passkey(id,subject,epoch,public_key,counter) VALUES($1,$2,$3,$4,$5)",
        [k.id, o.id, o.epoch, Buffer.from(k.publicKey), k.counter],
      );
      await tx.query(
        "UPDATE platform.session SET revoked=clock_timestamp() WHERE subject=$1 AND revoked IS NULL",
        [o.id],
      );
      await event(tx, o.id, "PASSKEY_ENROLLED", "operator", "VERIFY_USER");
    } else {
      const {
        rows: [key],
      } = await tx.query<KeyRecord>(
        "SELECT * FROM platform.passkey WHERE subject=$1 AND epoch=$2 AND revoked IS NULL AND id=$3 FOR UPDATE",
        [o.id, o.epoch, response.id],
      );
      check(key);
      const result = await verifyAuthenticationResponse({
        ...expected,
        response: response as AuthenticationResponseJSON,
        credential: {
          id: key.id,
          publicKey: new Uint8Array(key.public_key),
          counter: Number(key.counter),
        },
      });
      check(result.verified && result.authenticationInfo.userVerified);
      await tx.query("UPDATE platform.passkey SET counter=$1 WHERE id=$2", [
        result.authenticationInfo.newCounter,
        key.id,
      ]);
      await event(tx, o.id, "PASSKEY_LOGIN", "operator", "VERIFY_USER");
    }
    check(
      (
        await tx.query(
          "UPDATE platform.challenge SET used=clock_timestamp() WHERE digest=$1 AND used IS NULL AND expires>clock_timestamp()",
          [digestId],
        )
      ).rowCount === 1,
    );
    return session(tx, o.id);
  });
}
