// Validates the exact prefix at every interruption. Contains no database writes.
import assert from "node:assert/strict";
import type { Client } from "pg";

export type Receipt = { name: string; checksum: string };
export type Entry = Receipt & {
  id: string;
  succeeded: boolean;
  retired: boolean;
  steps: number;
  collision: boolean;
  fingerprint: string;
};

export async function ledger(db: Client): Promise<Entry[]> {
  return (
    await db.query<Entry>(`
    SELECT id, migration_name AS name, checksum, finished_at IS NOT NULL AS succeeded,
      rolled_back_at IS NOT NULL AS retired, applied_steps_count AS steps,
      coalesce(position('42701' IN logs)>0 AND position('paymentAuthorizedBeforeSend' IN logs)>0,false) AS collision,
      encode(sha256(convert_to((to_jsonb(m)-'rolled_back_at')::text,'UTF8')),'hex') AS fingerprint
    FROM public._prisma_migrations m ORDER BY migration_name COLLATE "C", finished_at NULLS FIRST
  `)
  ).rows;
}

// Prisma keeps the original failed row and appends a completed row on resolve.
// Require the identical failure, never count it as evidence of SQL execution.
export function verifiedPrefix(
  rows: Entry[],
  receipts: Receipt[],
  original: Entry[],
) {
  const failed = rows.filter((row) => !row.succeeded);
  const success = rows.filter((row) => row.succeeded);
  assert.equal(original.length, 42);
  assert.equal(failed.length, 1);
  const attempt = failed[0];
  assert(attempt.collision && attempt.steps === 0);
  assert.equal(attempt.name, receipts[41].name);
  assert.equal(attempt.checksum, receipts[41].checksum);
  assert.deepEqual(attempt, { ...original[41], retired: success.length >= 42 });
  assert.deepEqual(success.slice(0, 41), original.slice(0, 41));
  assert(success.length >= 41 && success.length <= receipts.length);
  success.forEach(({ name, checksum, retired }, i) => {
    assert(!retired);
    assert.deepEqual(
      { name, checksum },
      receipts[i],
      "Unexpected migration receipt at " + (i + 1),
    );
  });
  return success.length;
}
