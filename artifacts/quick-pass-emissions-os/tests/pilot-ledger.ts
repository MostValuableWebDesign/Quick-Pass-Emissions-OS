import { execFile } from "node:child_process";
import { cp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { Client } from "pg";
import { expect } from "vitest";

// Only called with a fresh child database created by the preservation test.
// Reproduce a real P3018, never manufacture a successful ledger row by hand.
export async function rehearseInvoiceResolution(
  url: string,
  directory: string,
) {
  const target = new URL(url);
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.REPLIT_DEPLOYMENT ||
    target.hostname !== "127.0.0.1" ||
    !/^\/drill_[a-f0-9]{32}_test$/.test(target.pathname) ||
    target.search ||
    target.hash ||
    !target.port ||
    url === process.env.DATABASE_URL
  )
    throw Error("Expected a separate disposable database");
  const name = "202611250001_presend_payment_authorization";
  const copy = join(directory, "invoice-fixture", "prisma");
  const db = new Client({ connectionString: url });
  const prisma = (...args: string[]) =>
    promisify(execFile)(
      process.execPath,
      [
        require.resolve("prisma/build/index.js"),
        "migrate",
        ...args,
        "--schema",
        join(copy, "schema.prisma"),
      ],
      { env: { ...process.env, DATABASE_URL: url } },
    );
  const sql = (part: string) =>
    readFile(join("prisma/migrations", part, "migration.sql"), "utf8");
  const check = await readFile("review/invoice-resolution-check.sql", "utf8");
  const diagnosis = await readFile("review/invoice-ledger.sql", "utf8");
  await db.connect();
  try {
    const local = await db.query(
      `SELECT current_database()=$1 AND inet_server_addr()='127.0.0.1'::inet
       AND inet_server_port()=$2 AND NOT EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace) AS fresh`,
      [target.pathname.slice(1), Number(target.port)],
    );
    expect(local.rows).toEqual([{ fresh: true }]);
    await cp("prisma", copy, {
      recursive: true,
      filter: (path) =>
        !path.startsWith("prisma/migrations/") || path.split("/")[2] < name,
    });
    await prisma("deploy");
    const history = async () =>
      (
        await db.query(
          'SELECT to_jsonb(m)::text AS item FROM "_prisma_migrations" m WHERE migration_name<$1 ORDER BY migration_name',
          [name],
        )
      ).rows;
    const initial = await history();
    expect(initial).toHaveLength(41);
    // Model schema changes that arrived independently of the Prisma ledger.
    await db.query(await sql(name));
    await cp(join("prisma/migrations", name), join(copy, "migrations", name), {
      recursive: true,
    });
    await expect(prisma("deploy")).rejects.toMatchObject({
      stderr: expect.stringContaining("42701"),
    });
    await db.query(await sql("202611260001_sent_invoice_return_to_draft"));
    const inspect = async () => (await db.query(check)).rows[0];
    expect(await inspect()).toEqual({
      expected_ledger: true,
      expected_fields: false,
      current_rule: false,
    });
    await db.query(
      await sql("202611280001_auto_approve_future_invoice_issue_date"),
    );
    await db.query(`INSERT INTO "Dealership"(id,code,name,"billingAddress","updatedAt")
      VALUES ('dealer','D','Synthetic','Synthetic',now());
    INSERT INTO "DealerInvoice"(id,number,"dealershipId","issueDate","dueDate",state,
       "subtotalCents","taxBps","taxCents","totalCents",snapshot,notes,"createdBy","approvedAt","autoApproveOnIssueDate")
      VALUES ('scheduled','S1','dealer','2026-01-01','2026-01-31','APPROVED',
              1000,0,0,1000,'{}','','author',now(),true)`);
    const evidence = async () =>
      (await db.query('SELECT to_jsonb(i)::text FROM "DealerInvoice" i')).rows;
    const invoice = await evidence();
    expect(invoice).toHaveLength(1);
    await db.query("BEGIN");
    await db.query(`ALTER TABLE "DealerInvoice" DROP CONSTRAINT invoice_review_pair;
      ALTER TABLE "DealerInvoice" ADD CONSTRAINT invoice_review_pair CHECK (true)`);
    expect((await inspect()).current_rule).toBe(false);
    await db.query("ROLLBACK");
    const fingerprint = async () =>
      (
        await db.query(
          `SELECT (to_jsonb(m)-'rolled_back_at')::text AS evidence FROM "_prisma_migrations" m
      WHERE migration_name=$1 AND finished_at IS NULL`,
          [name],
        )
      ).rows;
    const failed = await fingerprint();
    expect(failed).toHaveLength(1);
    const before = await db.query(diagnosis);
    expect(before).toMatchObject([
      {
        rows: [
          {
            unfinished: "1",
            duplicate_column_failures: "1",
            expected_column: true,
          },
        ],
      },
      { rows: [{ missing_flag: "0", review_violations: "0" }] },
    ]);
    expect(await inspect()).toEqual({
      expected_ledger: true,
      expected_fields: true,
      current_rule: true,
    });
    await prisma("resolve", "--applied", name);
    expect(await history()).toEqual(initial);
    expect(await evidence()).toEqual(invoice);
    expect(await fingerprint()).toEqual(failed);
    const result = await db.query(
      `SELECT count(*)::int AS entries,
      count(*) FILTER(WHERE rolled_back_at IS NOT NULL AND finished_at IS NULL)::int AS retained,
      count(*) FILTER(WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL)::int AS completed,
      count(DISTINCT checksum)::int AS checksums FROM "_prisma_migrations" WHERE migration_name=$1`,
      [name],
    );
    expect(result.rows).toEqual([
      { entries: 2, retained: 1, completed: 1, checksums: 1 },
    ]);
    expect(await inspect()).toEqual({
      expected_ledger: false,
      expected_fields: true,
      current_rule: true,
    });
    await expect(prisma("resolve", "--applied", name)).rejects.toMatchObject({
      stderr: expect.stringContaining("P3008"),
    });
    expect(
      (await db.query('SELECT count(*) FROM "_prisma_migrations"')).rows[0]
        .count,
    ).toBe("43");
    console.info(
      "Verified failed migration, exact schema, ledger-only resolution and replay refusal.",
    );
  } finally {
    await db.end();
  }
}
