import { randomUUID } from "node:crypto";
import { readFile, readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "pg";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { vi, expect } from "vitest";
import { systemDb as db } from "@/lib/system-db";
import {
  beginEnrollment,
  digest,
  sendChallenge,
  signed,
  verifyAddress,
  verifyFactor,
  type Login,
} from "@/modules/identity/account";
import { accountView } from "@/modules/identity/membership";
import { start, enroll as existing } from "../configuration-design/fixtures";
import { login, password, email } from "../identity-design/fixture";
import { adjudicate, attest, resume, save } from "@/modules/onboarding/wizard";
import { mine, issue, isolated } from "@/modules/onboarding/access";
import { order } from "@/modules/onboarding/contract";

export async function setup() {
  const actors = await start();
  vi.stubEnv("QP_ONBOARDING", "isolated");
  const pin = (await db.dataStore.findFirstOrThrow()).instanceId;
  vi.stubEnv("QP_ENROLL_PIN", pin);
  isolated();
  const client = new Client({
    connectionString: process.env.TEST_DATABASE_URL,
  });
  await client.connect();
  try {
    await client.query("SELECT set_config('qp.trial_pin',$1,false)", [pin]);
    await client.query(await readFile("review/onboarding-trial.sql", "utf8"));
  } finally {
    await client.end();
  }
  const admissions = await existing("removeMe", "w1");
  const witness = await existing("newManager", "w1");
  // Re-purpose three synthetic test identities for completely separate operator sessions.
  for (const { key } of [actors.manager, actors.west, witness, admissions])
    await db.accessIdentity.update({
      where: { userId: key.subject },
      data: { platform: true },
    });
  const ticket = async (
    name: string,
    purpose: "REGISTER" | "INVITE" = "REGISTER",
    mode: "TRIAL" | "DEMO" = "TRIAL",
  ) => {
    await issue(admissions.key, {
      code: admissions.code(),
      email: email(name),
      mode,
      purpose,
    });
    return message(name, purpose);
  };
  const decide = async (claim: string, number: string, approve = true) => {
    const evidence = await attest(witness.key, {
      claim,
      number,
      entity: true,
      site: true,
      signer: true,
      document: digest(randomUUID()),
      code: witness.code(),
    });
    return adjudicate(actors.west.key, {
      claim,
      number,
      approve,
      code: actors.west.code(),
      evidence,
    });
  };
  return { ...actors, witness, ticket, decide };
}
export async function message(name: string, kind: string) {
  const dir = process.env.QP_TEST_MAILBOX!;
  for (const f of await readdir(dir)) {
    const path = join(dir, f);
    const m = JSON.parse(await readFile(path, "utf8"));
    if (m.email === email(name) && m.kind === kind) {
      await unlink(path);
      return String(m.token);
    }
  }
  throw Error("No test message");
}
export async function otp(secret: string) {
  if (Date.now() % 30000 > 28000) await new Promise((r) => setTimeout(r, 2100));
  return createOTP(new TextDecoder().decode(base32.decode(secret))).totp();
}
export async function ready(key: Login) {
  const v = await accountView(key);
  if (v.stage !== "ready") throw Error("Expected completed MFA");
  return v;
}
export async function enroll(name: string) {
  const key = await signed(await login(name));
  await expect(mine(key)).rejects.toThrow();
  await sendChallenge(key);
  const token = await message(name, "VERIFY");
  await verifyAddress(key, token);
  await expect(verifyAddress(key, token)).rejects.toThrow();
  await expect(mine(key)).rejects.toThrow();
  const secret = new URL(await beginEnrollment(key, password)).searchParams.get(
    "secret",
  )!;
  const { codes, proof } = await verifyFactor(key, await otp(secret));
  key.proofDigest = digest(proof);
  expect((await ready(key)).choices).toEqual([]);
  return { key, code: () => codes!.shift()!, id: (await mine(key))[0].id };
}
export const profile = {
  name: "Sample Motors",
  address: "1 Test Lane",
  email: "owner@example.test",
  phone: "202-555-0100",
  theme: "forest",
};
export async function prepare(
  key: Login,
  id: string,
  number: string,
  all = false,
) {
  const answers = {
    profile,
    station: { name: "New location", number },
    hours: {
      week: Array(7).fill(["09:00", "17:00"]),
      holidays: ["2027-01-01"],
    },
    pricing: { priceCents: 2250 },
    team: {
      inspector: "Example inspector",
      contact: email("inspector"),
      manager: email("eastOwner"),
    },
    pay: {
      kind: "DAILY",
      amountCents: 17000,
      eligible: true,
      threshold: 11,
      rateCents: 100,
      volumeThreshold: null,
      volumeIncreaseCents: null,
      scheduledDaysPerWeek: null,
      scheduledMinutesPerDay: null,
    },
    billing: { prefix: "MOT", unitCents: 1600, termsDays: 12, taxBps: 0 },
    stock: {
      minimumOrder: 500,
      reorderPoint: 25,
      leadDays: 3,
      windowDays: 15,
      observed: 80,
    },
    history: "MANUAL",
    gcaf: "OFFLINE",
  };
  for (const section of order) {
    const current = await resume(key, id);
    if (Object.hasOwn(current.answers, section)) continue;
    await save(key, {
      id,
      version: current.version,
      section,
      value:
        all || ["station", "profile"].includes(section)
          ? answers[section]
          : null,
    });
  }
  return resume(key, id);
}
