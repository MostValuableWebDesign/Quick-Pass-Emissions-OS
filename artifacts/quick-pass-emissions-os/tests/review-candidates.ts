import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { expect } from "vitest";
import { inspectOwnership } from "../scripts/preservation/integrity";

// Called only on the preservation drill's newly created synthetic database.
export async function exerciseCandidates(url: string, pin: string) {
  const target = new URL(url);
  if (
    target.hostname !== "127.0.0.1" ||
    !/^\/drill_[a-f0-9]{32}_test$/.test(target.pathname) ||
    target.search ||
    process.env.NODE_ENV !== "test" ||
    process.env.REPLIT_DEPLOYMENT
  )
    throw Error("Expected an isolated preservation fixture");
  const guard = await readFile("review/dealer-collection-guards.sql", "utf8");
  const retirement = await readFile("review/wash-retirement.sql", "utf8");
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    const ledger = await readFile("review/invoice-ledger.sql", "utf8");
    const result = await db.query(ledger);
    expect(result).toMatchObject([
      {
        rows: [
          {
            unfinished: "0",
            expected_column: true,
            validated_review_rule: expect.stringContaining("DRAFT"),
          },
        ],
      },
      { rows: [{ missing_flag: "0", review_violations: "0" }] },
    ]);
    await db.query(retirement);
    // This source is a disposable drill database. Prove history stops the review.
    await db.query("BEGIN");
    await db.query(
      "INSERT INTO \"CarwashBay\" (id, slot, identifier, type) VALUES ('fixture-bay', 1, 'Fixture', 'SELF_SERVICE')",
    );
    // Reuse the exact preflight body inside the fixture transaction.
    const check = retirement.slice(
      retirement.indexOf("DO $review$"),
      retirement.indexOf("ROLLBACK;"),
    );
    await expect(db.query(check)).rejects.toThrow(
      "Retired data or shared references",
    );
    await db.query("ROLLBACK");
    await db.query("BEGIN");
    const tables = [
      "DealerCollectionAccount",
      "DealerCollectionEvent",
      "DealerCollectionInvoicePause",
      "DealerCollectionMail",
      "DealerCollectionPolicy",
    ];
    for (const name of tables)
      await db.query(
        'DROP TRIGGER business_scope_guard ON public."' + name + '"',
      );
    const gaps: Record<string, number> = {};
    await inspectOwnership(db, gaps);
    expect(Object.keys(gaps).sort()).toEqual(
      tables.map((name) => name + ".guard"),
    );

    await db.query("SAVEPOINT missing_pin");
    await expect(db.query(guard)).rejects.toThrow("Storage pin");
    await db.query("ROLLBACK TO missing_pin");
    await db.query("SELECT set_config('app.review_storage_id', $1, true)", [
      pin,
    ]);
    await db.query(
      "INSERT INTO \"Business\" (id, name, slug, \"updatedAt\") VALUES ('other', 'Other', 'other', now())",
    );
    const insert =
      'INSERT INTO "DealerCollectionAccount" ("businessId", "dealershipId", "updatedAt") SELECT $1, id, now() FROM "Dealership"';
    await db.query("SAVEPOINT mismatch");
    await db.query(insert, ["other"]);
    await expect(db.query(guard)).rejects.toThrow("Mismatched ownership");
    await db.query("ROLLBACK TO mismatch");

    await db.query(insert, ["quick-pass"]);
    const rows = 'SELECT * FROM "DealerCollectionAccount"';
    const before = (await db.query(rows)).rows;
    expect(before).toHaveLength(1);
    await db.query(guard);
    await db.query(guard);
    const repaired: Record<string, number> = {};
    await inspectOwnership(db, repaired);
    expect(repaired).toEqual({});
    expect((await db.query(rows)).rows).toEqual(before);
    await db.query("SAVEPOINT malformed");
    await db.query(
      'ALTER TABLE "DealerCollectionMail" DISABLE TRIGGER business_scope_guard',
    );
    await expect(db.query(guard)).rejects.toThrow(
      "Unexpected ownership trigger",
    );
    await db.query("ROLLBACK TO malformed");
    await db.query("SAVEPOINT transferred");
    await expect(
      db.query('UPDATE "DealerCollectionAccount" SET "businessId" = \'other\''),
    ).rejects.toThrow("cannot move");
    await db.query("ROLLBACK TO transferred");
    await db.query('DELETE FROM "DealerCollectionAccount"');
    await expect(db.query(insert, ["other"])).rejects.toThrow(
      "Cross-business reference",
    );
  } finally {
    await db.query("ROLLBACK");
    await db.end();
  }
}
