import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { vi } from "vitest";
import { BUSINESS_FEATURE_KEYS } from "@/modules/business-features/policy";
import { projectMemberships } from "@/modules/identity/backfill";
import { operationsEnabled } from "@/modules/identity/boundary";
import {
  beginEnrollment,
  digest,
  sendChallenge,
  signed,
  verifyAddress,
  verifyFactor,
} from "@/modules/identity/account";
import { accountView } from "@/modules/identity/membership";
import { installIdentityPolicies } from "../../review/identity-policies";
import { login, email, password, install } from "../identity-design/fixture";
import { check } from "../identity-design/principal";
import { workspace } from "../identity-design/operations";
import type { Company } from "./policy";

// Illustrations only, including every amount, date, shift and billing choice.
function merchant(
  id: string,
  theme: Company["theme"],
  price: number,
  n: number,
): Company {
  const open = "0" + (7 + n) + ":00";
  return {
    name: id + " Synthetic Emissions",
    logo: randomUUID(),
    theme,
    price,
    reorder: 20 + n * 15,
    hours: [
      ...Array.from({ length: 5 }, (): [string, string] => [open, "17:30"]),
      null,
      null,
    ],
    holidays: ["2026-02-0" + (n + 1)],
    contact: {
      address: n + " Example Way",
      email: id + "@example.test",
      phone: "202-555-010" + n,
    },
    pay: { daily: 12000 + n * 500, threshold: 10 + n, rate: 75 + n * 25 },
    billing: {
      prefix: n === 0 ? "QP" : "INV",
      net: 15 + n * 5,
      unit: 1500 + n * 100,
      taxBps: n * 50,
    },
    digest: { audience: n === 2 ? "off" : "owners", at: "18:0" + n },
    features: [
      "employeeManagement",
      "commissions",
      "payrollTracking",
      "dealershipBilling",
      "marketing",
    ],
  };
}
export const merchants = {
  "quick-pass": merchant("home", "harbor", 2000, 0),
  east: merchant("east", "forest", 2250, 1),
  west: merchant("west", "plum", 1875, 2),
};
let inbox = "";
export async function enroll(user: string, station: string, prior?: Headers) {
  const key = await signed(prior ?? (await login(user)));
  check((await accountView(key)).stage === "verify");
  await sendChallenge(key);
  for (const file of await readdir(inbox)) {
    const m = JSON.parse(await readFile(join(inbox, file), "utf8"));
    if (m.kind === "VERIFY" && m.email === email(user)) {
      await verifyAddress(key, m.token);
      break;
    }
  }
  const uri = await beginEnrollment(key, password);
  const secret = new URL(uri).searchParams.get("secret")!;
  const otp = await createOTP(
    new TextDecoder().decode(base32.decode(secret)),
  ).totp();
  const { proof, codes } = await verifyFactor(key, otp);
  key.proofDigest = digest(proof);
  check(codes);
  return { ...(await workspace(key, station)), code: () => codes.shift()! };
}
export async function start() {
  vi.stubEnv("RUN_IDENTITY_REHEARSAL", "1");
  vi.stubEnv("GCAF_SYNTHETIC_ONLY", "1");
  for (const key of ["GCAF_FIXTURE_KEY", "QP_IDENTITY_KEY"])
    vi.stubEnv(key, randomBytes(32).toString("hex"));
  check(operationsEnabled());
  inbox = await mkdtemp(join(tmpdir(), "config-mail-"));
  vi.stubEnv("QP_TEST_MAILBOX", inbox);
  const fixture = await install(async (admin, pin) => {
    await installIdentityPolicies(admin, pin);
    // Explicit saved false and a non-default weekday catch silent reconstruction from feature defaults.
    await admin.query(`INSERT INTO "BusinessSetting" (id,"businessId",features,"featureRevision","paydayWeekday","updatedAt")
    VALUES ('business','quick-pass','{"marketing":false,"payrollTracking":true}',9,4,clock_timestamp())`);
    await projectMemberships();
    await admin.query("SELECT set_config('qp.trial_pin',$1,false)", [pin]);
    await admin.query(await readFile("review/configuration-trial.sql", "utf8"));
    for (const [id, { logo }] of Object.entries(merchants)) {
      const plan = BUSINESS_FEATURE_KEYS.filter(
        (k) => id !== "west" || k !== "marketing",
      );
      await admin.query("INSERT INTO config_trial.plan VALUES ($1,$2,$3)", [
        id,
        logo,
        plan,
      ]);
    }
  });
  return {
    home: await enroll("original", "q1", fixture.preexisting),
    east: await enroll("eastOwner", "e1"),
    west: await enroll("westOwner", "w1"),
    manager: await enroll("delegate", "w1"),
    limited: await enroll("limited", "q2"),
  };
}
export async function stop() {
  if (inbox) await rm(inbox, { recursive: true });
  vi.unstubAllEnvs();
}
