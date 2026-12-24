// Child of the local rollout rehearsal only. No published app imports this file.
// Run the service overlay against a copy of the *adopted* historical profile.
// Never commit cluster memberships, even when every check succeeds.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { operationsEnabled } from "../src/modules/identity/boundary";
import { migrateIsolatedClone } from "./tenant-boundaries";
import { installGcafPolicies } from "./gcaf-role";
import { installIdentityPolicies } from "./identity-policies";
import { inspectReplitShape } from "./replit-models";

const order = [
  [
    "onboarding-trial",
    "46c4855a9443af89472001c442046cbbc13ccad7eca1c140925309d0770f832b",
  ],
  [
    "subscription-trial",
    "bd14402a0f74684ed0d81dfec2ca735dab8a4a369f1c1055cfa4f4555c1a68b6",
  ],
  [
    "platform-runtime",
    "cc3f9941abeadff85b1dfa6c7799e9ef8b0a23a5018e5b4f3b46a1df1da74625",
  ],
  [
    "service-grants",
    "a71f1c67f8f3233570fd8e4830a2e9e01bbf81729672c8f2cf2cc081bf1b490d",
  ],
] as const;

const source = (file: string) => readFile("review/" + file + ".sql", "utf8");

async function verify() {
  const url = process.env.TEST_DATABASE_URL;
  const pin = process.env.QP_REHEARSAL_PIN;
  assert(url && pin && operationsEnabled() && process.env.NODE_ENV === "test");
  const steps = await Promise.all(
    order.map(async ([name, hash]) => {
      const file = await source(name);
      // Only these byte-pinned single-transaction scripts may share the outer
      // rollback. Reject an added statement or changed transaction boundary.
      assert.equal(createHash("sha256").update(file).digest("hex"), hash, name);
      const body = file.match(/^(?:--[^\n]*\n)+BEGIN;\n([\s\S]+)\nCOMMIT;\s*$/);
      assert(body && !/^(BEGIN|COMMIT|ROLLBACK);/m.test(body[1]));
      return body[1];
    }),
  );
  const db = new Client({ connectionString: url });
  await db.connect();
  let stage = "baseline";
  try {
    const before = await inspectReplitShape(db, "migrated");
    const manifest = await source("replit-host");
    const profile = await source("replit-profile");
    const gate = await source("replit-security-gate");
    const checks = async () => (await db.query(gate)).rows[0];
    const expected = {
      ordinary_enforcement: true,
      adopted_ledger: true,
      active_policies: true,
      policy_definitions: true,
      owner_guards: true,
      limited_roles: true,
      role_graph: true,
      no_operator_data_grants: true,
    };
    assert.equal((await checks()).active_policies, false);
    const internal = async () =>
      (await db.query('SELECT * FROM public."SubscriptionLegacy"')).rows;
    const initial = await internal();
    assert.equal(initial.length, 0);
    let previous;
    for (const run of ["interrupt", "install", "retry"]) {
      stage = run + " preconditions";
      await db.query("BEGIN");
      try {
        await db.query(
          "SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='15s'",
        );
        assert(
          (await db.query("SELECT pg_try_advisory_xact_lock(148922,86) AS ok"))
            .rows[0].ok,
        );
        await db.query("SELECT set_config('qp.trial_pin',$1,true)", [pin]);
        stage = run + " tenancy";
        await migrateIsolatedClone(db, pin, true);
        stage = run + " provider";
        await installGcafPolicies(db, url);
        stage = run + " identity and operations";
        await installIdentityPolicies(db, pin, true);
        for (const [i, body] of steps.entries()) {
          stage = run + " " + order[i][0];
          await db.query(body);
        }
        if (run === "interrupt") {
          await assert.rejects(db.query("SELECT 1/0"), { code: "22012" });
        } else {
          stage = run + " verify";
          await db.query("SET LOCAL search_path=pg_catalog,public");
          const { rows } = await db.query(manifest);
          assert.deepEqual(
            Object.fromEntries(rows.map((r) => [r.category, r.objects])),
            {
              check: 381,
              "column grants": 227,
              membership: 18,
              policy: 1235,
              role: 29,
              routine: 34,
              schema: 3,
              table: 212,
              trigger: 377,
            },
          );
          if (previous) assert.deepEqual(rows, previous);
          previous = rows;
          const [shape] = (await db.query(profile)).rows;
          assert.deepEqual(
            [
              shape.rls,
              shape.policies,
              shape.triggers,
              shape.notifications,
              shape.collections,
              shape.creation,
              shape.unfinished,
            ],
            [184, 1227, 370, 13, 5, 1, 0],
          );
          assert.equal(
            (
              await db.query(`SELECT count(*)::int n FROM pg_policy p JOIN pg_class t ON t.oid=p.polrelid
              WHERE NOT t.relrowsecurity AND t.relnamespace IN ('public'::regnamespace,'platform'::regnamespace,'integration'::regnamespace)`)
            ).rows[0].n,
            0,
          );
          assert.equal(
            (
              await db.query(
                `SELECT count(*)::int n FROM public."SubscriptionLegacy" WHERE business='quick-pass' AND entitlement='INTERNAL'`,
              )
            ).rows[0].n,
            1,
          );
          assert.equal(
            (
              await db.query(
                'SELECT count(*)::int n FROM public."SubscriptionAccount"',
              )
            ).rows[0].n,
            0,
          );
          const actual = await checks();
          for (const key of Object.keys(expected)) {
            stage = run + " " + key.replaceAll("_", " ");
            assert.equal(actual[key], true);
          }
          assert.deepEqual(actual, expected);
          // Same counts. Wrong semantics, an extra grant and disabled RLS
          // must all be visible, even to an aggregate-only host check.
          stage = run + " drift";
          await db.query(`SAVEPOINT drift;
            ALTER POLICY qp_scope ON public."Station" USING (false);
            ALTER TABLE public."Station" DISABLE ROW LEVEL SECURITY;
            GRANT SELECT ("id") ON public."DealerInvoice" TO qp_operator_support;
            REVOKE qp_tenant FROM qp_request;
            ALTER TABLE public."DealerCollectionPolicy" DISABLE TRIGGER business_scope_guard`);
          assert.deepEqual(await checks(), {
            ...expected,
            active_policies: false,
            policy_definitions: false,
            owner_guards: false,
            role_graph: false,
            no_operator_data_grants: false,
          });
          await db.query(
            "ROLLBACK TO SAVEPOINT drift; RELEASE SAVEPOINT drift",
          );
          assert.deepEqual(await checks(), expected);
          stage = run + " denial";
          await db.query("SET LOCAL ROLE qp_tenant");
          assert.equal(
            (await db.query('SELECT id FROM public."Station"')).rowCount,
            0,
          );
          await db.query("RESET ROLE");
          for (const role of [
            "qp_operator_director",
            "qp_operator_support",
            "qp_provider",
            "qp_delivery",
            "qp_login",
          ]) {
            await db.query("SAVEPOINT denial");
            await db.query("SET LOCAL ROLE " + role);
            await assert.rejects(
              db.query('SELECT * FROM public."PayrollInput" LIMIT 1'),
              { code: "42501" },
            );
            await db.query(
              "ROLLBACK TO SAVEPOINT denial; RELEASE SAVEPOINT denial",
            );
          }
        }
      } finally {
        await db.query("ROLLBACK");
      }
      stage = run + " rollback";
      assert.deepEqual(await internal(), initial);
      assert.deepEqual(await inspectReplitShape(db, "migrated"), before);
    }
    console.log("QP_SECURITY_REHEARSAL_OK");
  } catch (e) {
    // Only controlled stage names and SQLSTATE escape this isolated process.
    const code = (e as { code?: string }).code;
    console.error(
      "Stopped at " +
        stage +
        " " +
        (code && /^[0-9A-Z]{5}$/.test(code) ? code : "invariant"),
    );
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}
verify().catch(() => {
  console.error("Refused security rehearsal");
  process.exitCode = 1;
});
