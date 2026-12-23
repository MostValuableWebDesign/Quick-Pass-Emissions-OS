import { randomUUID, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { hashPassword } from "better-auth/crypto";
import { vi } from "vitest";
import { systemDb as db } from "@/lib/system-db";
import {
  beginEnrollment,
  digest,
  sendChallenge,
  signed,
  verifyAddress,
  verifyFactor,
} from "@/modules/identity/account";
import { register } from "@/modules/onboarding/access";
import { activate, activateLocation } from "@/modules/onboarding/provision";
import { attest, location, resume, save } from "@/modules/onboarding/wizard";
import {
  db as billing,
  preview,
  reserve,
  verifiedSites,
} from "@/modules/subscription/broker";
import { advance, renew, settle } from "@/modules/subscription/provider";
import { reconcile } from "@/modules/subscription/webhook";
import type { Action } from "@/modules/subscription/policy";
import { login, password, email } from "../identity-design/fixture";
import { check, requireTrial } from "../identity-design/principal";
import {
  setup,
  enroll,
  prepare,
  profile,
  message,
  otp,
  ready,
} from "../onboarding-design/fixtures";
import { initial, type Duty } from "./broker";
import type { Probe } from "./metrics";

async function staff(duty: Duty) {
  requireTrial();
  const id = randomUUID();
  await db.user.create({
    data: {
      id,
      businessId: "control",
      email: email(duty),
      name: duty,
      role: "ADMIN",
      emailVerified: false,
      active: true,
      allStations: false,
      businessWideAccess: false,
      accessIdentity: { create: { platform: true } },
      accounts: {
        create: {
          id: randomUUID(),
          providerId: "credential",
          accountId: id,
          password: await hashPassword(password),
        },
      },
    },
  });
  const key = await signed(await login(duty));
  await sendChallenge(key);
  await verifyAddress(key, await message(duty, "VERIFY"));
  const secret = new URL(await beginEnrollment(key, password)).searchParams.get(
    "secret",
  )!;
  const { codes, proof } = await verifyFactor(key, await otp(secret));
  key.proofDigest = digest(proof);
  await db.$executeRaw`INSERT INTO platform_trial.operator(subject,duty) VALUES(${id},${duty})`;
  return { key, code: () => codes!.shift()! };
}
export function sample(): Probe {
  return {
    at: Date.now(),
    app: true,
    db: true,
    mailFailures: 2,
    workerLagSeconds: 9,
    storageMiB: 647,
    priorMiB: 632,
    cpu: 32,
  };
}
async function install(file: "subscription" | "platform") {
  requireTrial();
  const client = new Client({
    connectionString: process.env.TEST_DATABASE_URL,
  });
  await client.connect();
  try {
    await client.query("SELECT set_config('qp.trial_pin',$1,false)", [
      process.env.QP_ENROLL_PIN,
    ]);
    // Compare every populated and empty public table around the review DDL.
    // Row bodies and hashes stay in the private drill session.
    if (file === "platform")
      await client.query(`
      CREATE FUNCTION pg_temp.contents() RETURNS TABLE(tab text,n bigint,hash bytea)
      LANGUAGE plpgsql AS $$
      DECLARE t text;
      BEGIN
        FOR t IN SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p')
        LOOP
          RETURN QUERY EXECUTE format(
            'SELECT %L::text,count(*),sha256(convert_to(coalesce(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text COLLATE "C")::text,''[]''),''UTF8'')) FROM public.%I r',t,t);
        END LOOP;
      END $$;
      CREATE TEMP TABLE baseline AS SELECT * FROM pg_temp.contents();`);
    await client.query(await readFile("review/" + file + "-trial.sql", "utf8"));
    if (file === "platform") {
      const {
        rows: [result],
      } = await client.query(`SELECT count(*)::int AS tables,
        count(*) FILTER(WHERE a.tab IS NULL OR b.tab IS NULL OR a.n<>b.n OR a.hash<>b.hash)::int AS differences
        FROM baseline a FULL JOIN pg_temp.contents() b USING(tab)`);
      check(result.tables > 0 && result.differences === 0);
      return result.tables as number;
    }
  } finally {
    await client.end();
  }
}

export async function businesses() {
  const actors = await setup();
  vi.stubEnv("QP_SUBSCRIPTION_KEY", randomBytes(32).toString("hex"));
  vi.stubEnv("QP_SUBSCRIPTIONS", "synthetic");
  vi.stubEnv("QP_BILLING_CLOCK", "fixed");
  await install("subscription");
  async function applicant(name: string, label: string, number: string) {
    await register({
      name,
      email: email(name),
      password,
      token: await actors.ticket(name, "INVITE"),
    });
    const u = await enroll(name);
    await save(u.key, {
      id: u.id,
      version: (await resume(u.key, u.id)).version,
      section: "profile",
      value: { ...profile, name: label },
    });
    const v = await prepare(u.key, u.id, number, true);
    return { ...u, claim: v.station!.id, number };
  }
  async function customer(
    name: string,
    label: string,
    number: string,
    extra?: string,
  ) {
    const u = await applicant(name, label, number);
    const { key, id } = u;
    await actors.decide(u.claim, number);
    const r = await resume(key, id);
    const b = await activate(key, {
      id,
      version: r.version,
      preview: r.preview,
      code: u.code(),
      confirm: true,
    });
    if (extra) {
      await location(key, {
        id,
        version: (await resume(key, id)).version,
        value: { number: extra, name: "East branch" },
        code: u.code(),
      });
      const c = (await resume(key, id)).locations[0];
      await actors.decide(c.id, extra);
      const v = await resume(key, id);
      await activateLocation(key, {
        id,
        version: v.version,
        preview: v.preview,
        slot: c.slot,
        code: u.code(),
        confirm: true,
      });
    }
    const sites = (await billing((tx) => verifiedSites(tx, b, id))).map(
      (x) => x.id,
    );
    const order = async (action: Action) => {
      const { id: member, revision } = await db.accessMember.findFirstOrThrow({
        where: { businessId: b, subject: key.subject },
      });
      const v = { member, revision, nonce: (await ready(key)).nonce, action };
      const intent = await reserve(key, {
        ...v,
        request: randomUUID(),
        code: u.code(),
        confirm: true,
        offer: await preview(key, v),
      });
      const result = await settle(intent);
      check(result);
      await reconcile(b);
      return result;
    };
    return { ...u, b, sites, order };
  }
  const a = await customer("Avery", "Peachtree Emissions", "GA881001");
  await a.order({
    kind: "choose",
    selection: { tier: "Essentials", interval: "monthly", sites: a.sites },
  });
  const b = await customer(
    "Jordan",
    "Summit Test Centers",
    "GA881002",
    "GA881003",
  );
  await b.order({
    kind: "choose",
    selection: { tier: "Professional", interval: "annual", sites: b.sites },
  });
  const c = await customer("Taylor", "Riverbend Station", "GA881004");
  const paid = await c.order({
    kind: "choose",
    selection: { tier: "Professional", interval: "monthly", sites: c.sites },
  });
  await advance(c.b, paid.end);
  await renew(c.b, paid.subscription, paid.end, false);
  await reconcile(c.b);
  const d = await customer("Casey", "Cedar Hill Auto", "GA881005");
  const pending = await applicant("Drew", "Northline Emissions", "GA881006");
  // Advance only this synthetic witness's rate window between fixture batches.
  await db.rateLimit.updateMany({
    where: {
      key: "workspace:" + digest("factor:" + actors.witness.key.subject),
    },
    data: { lastRequest: BigInt(Date.now() - 61000) },
  });
  const evidence = await attest(actors.witness.key, {
    claim: pending.claim,
    number: pending.number,
    entity: true,
    site: true,
    signer: true,
    document: digest(randomUUID()),
    code: actors.witness.code(),
  });
  return { actors, a, b, c, d, pending, evidence };
}
export async function fixtures() {
  const { actors, a, b, c, d, pending, evidence } = await businesses();
  const compared = await install("platform");
  await db.$executeRaw`INSERT INTO platform_trial.release VALUES(1,${initial.effective},${JSON.stringify(initial.terms)}::jsonb,14,0)`;
  await db.business.create({
    data: {
      id: "control",
      slug: "control",
      name: "Synthetic operators",
      environmentIntegrations: false,
      setupRequired: true,
    },
  });
  const director = await staff("Director");
  const trust = await staff("Trust");
  const revenue = await staff("Revenue");
  const support = await staff("Support");
  const audit = await staff("Audit");
  const operations = await staff("Operations");
  return {
    compared,
    actors,
    a,
    b,
    c,
    d,
    pending,
    evidence,
    director,
    trust,
    revenue,
    support,
    audit,
    operations,
  };
}
export type Group = Awaited<ReturnType<typeof fixtures>>;
