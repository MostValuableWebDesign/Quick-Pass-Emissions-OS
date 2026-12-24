// Used exclusively by scripts/rollout-rehearsal.ts on its own fresh localhost database.
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { cp, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "pg";
import { totals } from "../scripts/preservation/snapshot";

import { ledger, verifiedPrefix, type Receipt } from "./replit-ledger";

const jobs = [
  "WorkspaceJobSchedule",
  "GeorgiaBriefCollectionSchedule",
  "SummarySchedule",
  "PersonalSummarySchedule",
  "OwnerEmailSetting",
  "CertificateAlertSchedule",
  "AutomationJob",
  "OwnerSummaryEmail",
  "CertificateAlertEmail",
  "PayrollWeeklyReportDelivery",
  "GoogleBusinessSync",
  "DoorLock",
  "DealerInvoice",
];
const collections = [
  "DealerCollectionAccount",
  "DealerCollectionEvent",
  "DealerCollectionInvoicePause",
  "DealerCollectionMail",
  "DealerCollectionPolicy",
];
const read = (name: string) => readFile("review/" + name + ".sql", "utf8");
const sql = (name: string) =>
  readFile("prisma/migrations/" + name + "/migration.sql", "utf8");
const completed = "202611240003_personal_work_summaries";
const failed = "202611250001_presend_payment_authorization";
const development = "202612210001_retire_recurring_work";

async function fresh(db: Client, url: URL) {
  assert.equal(url.hostname, "127.0.0.1");
  assert.match(url.pathname, /^\/quick_pass_verify_[a-f0-9]{32}_test$/);
  assert(
    !url.search &&
      !url.hash &&
      url.port &&
      !process.env.REPLIT_DEPLOYMENT &&
      !process.env.EXPECTED_DATABASE_ID,
  );
  const { rows } = await db.query(
    `SELECT current_database()=$1 AND inet_server_addr()='127.0.0.1'::inet
    AND inet_client_addr()='127.0.0.1'::inet AND inet_server_port()=$2
    AND current_setting('server_version_num')::int/10000=16
    AND NOT EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace) AS ok`,
    [url.pathname.slice(1), Number(url.port)],
  );
  assert(rows[0].ok, "Empty loopback PostgreSQL 16 fixture required");
}
const profile = async (db: Client) =>
  (await db.query(await read("replit-profile"))).rows[0];
const observed = {
  tables: 151,
  names: "8b5ae23c0a3f3be00eb7ba3172d008af",
  columns: "1748:7c788349918ab6683a0e23cb5aafe5ae",
  defaults: "7ed3ec5f845b8d785e917858b1ceb316",
  constraints: "607:aef621df4ba8878a2afa8f125f7149b5",
  indexes: "498:eea9f1a3961ee2a95b5f282ad01e659a",
  enums: "e4f6c15caa50e3e61d84fbb399741136",
  rls: 0,
  policies: 0,
  triggers: 135,
  definitions: "7afd2762b0000e9285740abb64d1e00f",
  notifications: 0,
  creation: 1,
  collections: 0,
  unfinished: 1,
  ledger: "509d276db4ece53522d512e331f50206abafb98b9f796b7ad6f354a880347a5d",
};
const restored = {
  triggers: 153,
  definitions: "509dbd347411cd2544caab02909e0cec",
  notifications: 13,
  collections: 5,
};
const materialized = {
  ...observed,
  ...restored,
  defaults: "c5485c123ca8045276b4ae38a72b808e",
  constraints: "607:fce6c51871ba54a442947af2ba28a874",
};

// The hosted CHECK expressions flatten the first BETWEEN pair within an AND.
// Preserve OR groupings, operands and casts. Rebuild only these 16 on the
// empty synthetic fixture and pin the entire rendered definition inventory.
async function publishedExpressions(db: Client) {
  const bounds = [
    "certificate_settings_bounds",
    "chemical_movement_bounds",
    "commission_bounds",
    "emission_bounds",
    "invoice_amount_bounds",
    "invoice_line_bounds",
    "dealer_payment_sign",
    "service_amount_bounds",
    "google_sync_attempts",
    "InspectionHistoryJob_bounds",
    "InspectionHistoryRow_bounds",
    "marketing_amount_bounds",
    "draft_money_bounds",
    "payroll_minutes_bounds",
    "StationSetting_check1",
    "supply_purchase_bounds",
  ];
  const { rows } = await db.query(
    `SELECT conrelid::regclass::text AS relation,quote_ident(conname) AS name,
     pg_get_constraintdef(oid) AS definition FROM pg_constraint
     WHERE contype='c' AND connamespace='public'::regnamespace AND conname=ANY($1)`,
    [bounds],
  );
  assert.equal(rows.length, 16);
  for (const r of rows) {
    // Reparse PostgreSQL's own deparsed expression, never edit operators.
    const expression = r.definition;
    await db.query(
      `ALTER TABLE ${r.relation} DROP CONSTRAINT ${r.name}, ADD CONSTRAINT ${r.name} ${expression}`,
    );
  }
  for (const name of ["Closure", "SupportPreference"])
    await db.query(
      `ALTER TABLE "${name}" ALTER COLUMN id SET DEFAULT gen_random_uuid()`,
    );
}

async function dataset(db: Client, tables?: string[]) {
  const values = new Map<string, string>();
  const names: string[] =
    tables ??
    (
      await db.query(
        "SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' ORDER BY relname",
      )
    ).rows.map((x) => x.relname);
  for (const name of names) {
    assert.match(name, /^[a-zA-Z_0-9]+$/);
    const result = await db.query(
      `SELECT to_jsonb(t)::text AS item FROM public."${name}" t ORDER BY to_jsonb(t)::text COLLATE "C"`,
    );
    values.set(
      name,
      createHash("sha256").update(JSON.stringify(result.rows)).digest("hex"),
    );
  }
  return values;
}
type Deploy = (schema: string) => Promise<{ code: number; output: string }>;
export async function replitFixture(
  url: URL,
  work: string,
  deploy: Deploy,
  resolve: (name: string) => Promise<{ code: number }>,
) {
  const db = new Client({ connectionString: url.href });
  await db.connect();
  try {
    await fresh(db, url);
    const names = (await readdir("prisma/migrations", { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    assert(
      names.length === 86 &&
        names[40] === completed &&
        names[41] === failed &&
        names[74] === development,
    );
    const history = await Promise.all(
      names.slice(0, 75).map(
        async (name) =>
          name +
          createHash("sha256")
            .update(await sql(name))
            .digest("hex"),
      ),
    );
    assert.equal(
      createHash("sha256").update(history.join(",")).digest("hex"),
      "74f14a6755ad4b3b249d20552bae4062aae2c5b752b230fd38d418cc2eb847b6",
    );
    const root = join(work, "prisma");
    await cp("prisma", root, {
      recursive: true,
      filter: (s) =>
        !s.startsWith("prisma/migrations/") || s.split("/")[2] <= completed,
    });
    const schema = join(root, "schema.prisma");
    assert.equal((await deploy(schema)).code, 0, "41-entry deployment");
    // The invoice column exists independently of Prisma. Reproduce the
    // original failure with Prisma itself, never manufacture a ledger entry.
    await db.query(await sql(failed));
    await cp("prisma/migrations/" + failed, join(root, "migrations", failed), {
      recursive: true,
    });
    const attempted = await deploy(schema);
    assert(
      attempted.code !== 0 && attempted.output.includes("42701"),
      "Expected invoice column collision",
    );
    // Materialize the development-era physical structure ONLY on an empty
    // fixture. No suffix migration is inferred to be safe to replay on a copy.
    // Only this freshly created database has in-process evidence for the
    // unpublished ledger suffix. Never adopt from catalog similarity alone.
    const receipts: Receipt[] = history
      .slice(0, 42)
      .map((entry, i) => ({ name: names[i], checksum: entry.slice(-64) }));
    for (const name of names.slice(42, 75)) {
      const body = await sql(name);
      await db.query(body);
      receipts.push({
        name,
        checksum: createHash("sha256").update(body).digest("hex"),
      });
    }
    assert.deepEqual(
      receipts.map((r) => r.name + r.checksum),
      history,
    );
    assert.deepEqual(await profile(db), materialized);
    await publishedExpressions(db);
    for (const name of collections)
      await db.query(`DROP TRIGGER business_scope_guard ON "${name}"`);
    for (const name of jobs)
      await db.query(`DROP TRIGGER emissions_schedule_changed ON "${name}"`);
    await db.query("DROP FUNCTION public.notify_emissions_schedule()");
    assert.deepEqual(await profile(db), observed);
    assert.deepEqual(
      (await db.query(await read("invoice-resolution-check"))).rows[0],
      { expected_ledger: true, expected_fields: true, current_rule: true },
    );
    const pin = (
      await db.query(`SELECT "instanceId" FROM "DataStore" WHERE id='business'`)
    ).rows[0].instanceId;
    const original = await ledger(db);
    const resume = async (limit: number) => {
      const current = await ledger(db);
      const start = verifiedPrefix(current, receipts, original);
      assert.deepEqual(await profile(db), {
        ...observed,
        ...restored,
        unfinished: start === 41 ? 1 : 0,
        ledger: createHash("sha256")
          .update(history.slice(0, start).join(","))
          .digest("hex"),
      });
      if (start === 41) {
        assert.deepEqual(
          (await db.query(await read("invoice-resolution-check"))).rows[0],
          { expected_ledger: true, expected_fields: true, current_rule: true },
        );
        const checks = await db.query(await read("invoice-ledger"));
        assert(Array.isArray(checks) && checks.length === 2);
        assert.deepEqual(checks[1].rows[0], {
          missing_flag: "0",
          review_violations: "0",
        });
      }
      for (const { name, checksum } of receipts.slice(start, limit)) {
        assert.equal(
          createHash("sha256")
            .update(await sql(name))
            .digest("hex"),
          checksum,
        );
        assert.equal(
          (await resolve(name)).code,
          0,
          "Fixture resolve failed for " + name,
        );
      }
      assert.equal(verifiedPrefix(await ledger(db), receipts, original), limit);
      return limit - start;
    };
    // Keep resolution private to this invocation and its guarded child DB.
    const adopt = async () => {
      assert.equal(await resume(42), 1);
      assert.equal(await resume(48), 6);
      assert.equal(await resume(75), 27);
      assert.equal(await resume(75), 0);
      const beforeDeploy = await ledger(db);
      const main = join("prisma", "schema.prisma");
      assert.equal((await deploy(main)).code, 0, "Deploy 76–86");
      const final = await ledger(db);
      assert.deepEqual(final.slice(0, beforeDeploy.length), beforeDeploy);
      assert.equal(final.length, 87);
      assert.equal((await deploy(main)).code, 0, "Retry deploy");
      assert.deepEqual(await ledger(db), final);
    };
    return { pin, db, adopt };
  } catch (error) {
    await db.end();
    throw error;
  }
}

export async function correctFixture({
  db,
  pin,
  adopt,
}: Awaited<ReturnType<typeof replitFixture>>) {
  const schedule = await read("schedule-notifications"),
    dealer = await read("dealer-collection-guards");
  const baseline = await dataset(db);
  const businessTotals = await totals(db);
  const begin = async () => {
    await db.query("BEGIN");
    await db.query("SELECT set_config('app.review_storage_id',$1,true)", [pin]);
  };
  await assert.rejects(db.query(schedule), /Storage pin/);
  await begin();
  await db.query(dealer);
  await assert.rejects(db.query("SELECT 1/0"), /division by zero/);
  await db.query("ROLLBACK");
  assert.deepEqual(await profile(db), observed);
  await begin();
  await db.query(dealer);
  await db.query(schedule);
  await db.query("ROLLBACK");
  assert.deepEqual(await profile(db), observed);
  await begin();
  await db.query(
    "CREATE FUNCTION public.notify_emissions_schedule() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END;'",
  );
  await assert.rejects(
    db.query(schedule),
    /Unexpected schedule notification function/,
  );
  await db.query("ROLLBACK");
  for (let i = 0; i < 2; i++) {
    await begin();
    await db.query(dealer);
    await db.query(schedule);
    await db.query("COMMIT");
    assert.deepEqual(await profile(db), { ...observed, ...restored });
    assert.deepEqual(await dataset(db), baseline);
    assert.deepEqual(await totals(db), businessTotals);
  }
  await begin();
  await db.query(
    'ALTER TABLE "DealerInvoice" DISABLE TRIGGER emissions_schedule_changed',
  );
  await assert.rejects(db.query(schedule), /Unexpected schedule trigger/);
  await db.query("ROLLBACK");
  // Empty statements are enough for statement triggers. A single transaction
  // per table must signal only at commit and never contain customer content.
  const messages: string[] = [];
  await db.query("LISTEN emissions_schedule_changed");
  db.on("notification", (m) => messages.push(m.payload ?? "unexpected"));
  for (const name of jobs) {
    await db.query(`BEGIN; DELETE FROM public."${name}" WHERE false; ROLLBACK`);
    assert.equal(messages.length, 0);
    await db.query(`DELETE FROM public."${name}" WHERE false`);
    await db.query("SELECT 1");
    assert.deepEqual(messages.splice(0), [""]);
  }
  await db.query("UNLISTEN *");
  // An unauthorized transfer must fail on each of the five populated relations.
  for (const name of collections) {
    await assert.rejects(
      db.query(`UPDATE public."${name}" SET "businessId"='foreign'`),
      /cannot move between businesses/,
    );
  }
  assert.deepEqual(await dataset(db), baseline);
  console.log(
    "PASS · 151 table contents unchanged, 13 commit/rollback notifications and 5 transfer denials",
  );
  // The ledger has its own stricter, append-only comparison above.
  assert(baseline.delete("_prisma_migrations"));
  await adopt();
  assert.deepEqual(await dataset(db, [...baseline.keys()]), baseline);
  assert.deepEqual(await totals(db), businessTotals);
  const after = await profile(db);
  assert.equal(
    after.ledger,
    "fa49b3d31c0240968ac56a471f6cf1882b268088a52d8bb7e1d4c0b3bdfd78b6",
  );
  assert.equal(after.unfinished, 0);
  assert(
    after.rls > 0 && after.notifications === 13 && after.collections === 5,
  );
  console.log(
    "PASS · synthetic adoption resumed at 42 and 48, 86 complete plus original retired failure, identical redeploy and original business rows",
  );
}
