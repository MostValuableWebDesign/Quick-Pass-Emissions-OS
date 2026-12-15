import type { PrismaClient } from "@prisma/client";

/**
 * Database guard for business isolation (defense in depth behind the application scope).
 *
 * - Rows must name a business. While exactly one business exists (Quick Pass before any other
 *   workspace is created), a row written without one is assigned to it, so an earlier app
 *   version can still save records after a rollback. Once a second business exists, such rows
 *   are refused.
 * - Rows cannot move between businesses.
 * - Single-column foreign keys into another business-owned table must stay in the same business.
 * - A new business cannot be created until every existing business has verified ownership of
 *   its records (`Business.ownershipVerifiedAt`, set by the workspace backfill).
 *
 * Replit Publish applies table changes but not functions or triggers, so the same SQL is
 * installed by the workspace backfill (`installBusinessGuard`) and by the development
 * migration. A test keeps the two identical.
 */
export const GUARD_FUNCTION_SQL = `CREATE OR REPLACE FUNCTION enforce_business_scope() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  fk record;
  new_row jsonb;
  old_row jsonb;
  child_business text;
  only_business text;
  ref_value text;
  ref_business text;
BEGIN
  IF current_setting('app.tenancy_backfill', true) = 'on' THEN
    RETURN NEW;
  END IF;
  new_row := to_jsonb(NEW);
  child_business := new_row->>'businessId';
  IF child_business IS NULL AND TG_OP = 'INSERT' THEN
    SELECT CASE WHEN count(*) = 1 THEN min(id) END INTO only_business FROM "Business";
    IF only_business IS NOT NULL THEN
      NEW := jsonb_populate_record(NEW, jsonb_build_object('businessId', only_business));
      new_row := to_jsonb(NEW);
      child_business := only_business;
    END IF;
  END IF;
  IF child_business IS NULL THEN
    RAISE EXCEPTION 'Business ownership is required for %', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    old_row := to_jsonb(OLD);
    IF old_row->>'businessId' IS DISTINCT FROM child_business THEN
      RAISE EXCEPTION 'Records cannot move between businesses (%)', TG_TABLE_NAME USING ERRCODE = '23514';
    END IF;
  END IF;
  FOR fk IN
    SELECT a.attname AS col, c.confrelid::regclass::text AS ref_table, fa.attname AS ref_col
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    JOIN pg_attribute fa ON fa.attrelid = c.confrelid AND fa.attnum = c.confkey[1]
    WHERE c.conrelid = TG_RELID AND c.contype = 'f' AND cardinality(c.conkey) = 1
      AND a.attname <> 'businessId'
      AND EXISTS (
        SELECT 1 FROM pg_attribute b
        WHERE b.attrelid = c.confrelid AND b.attname = 'businessId' AND NOT b.attisdropped
      )
  LOOP
    ref_value := new_row->>fk.col;
    CONTINUE WHEN ref_value IS NULL;
    CONTINUE WHEN TG_OP = 'UPDATE' AND ref_value IS NOT DISTINCT FROM old_row->>fk.col;
    EXECUTE format('SELECT "businessId" FROM %s WHERE %I = $1', fk.ref_table, fk.ref_col)
      INTO ref_business USING ref_value;
    IF ref_business IS DISTINCT FROM child_business THEN
      RAISE EXCEPTION 'Cross-business reference refused on %.%', TG_TABLE_NAME, fk.col
        USING ERRCODE = '23503';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;`;

/** Attach the guard to every business-owned table that does not have it yet. */
export const GUARD_TRIGGERS_SQL = `DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT c.table_name FROM information_schema.columns c
    WHERE c.table_schema = current_schema() AND c.column_name = 'businessId' AND c.table_name <> 'Business'
      AND NOT EXISTS (
        SELECT 1 FROM pg_trigger g
        WHERE g.tgname = 'business_scope_guard' AND g.tgrelid = format('%I', c.table_name)::regclass
      )
  LOOP
    EXECUTE format(
      'CREATE TRIGGER business_scope_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION enforce_business_scope()',
      t.table_name
    );
  END LOOP;
END
$$;`;

/**
 * Refuse a new business while any existing business has unverified record ownership. A brand-new
 * business owns no records yet, so it starts verified; the backfill re-checks every business.
 */
export const BUSINESS_CREATION_GUARD_SQL = `CREATE OR REPLACE FUNCTION enforce_verified_ownership() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Business" WHERE "ownershipVerifiedAt" IS NULL) THEN
    RAISE EXCEPTION 'Verify record ownership of existing businesses before adding another business'
      USING ERRCODE = '23514';
  END IF;
  NEW."ownershipVerifiedAt" := COALESCE(NEW."ownershipVerifiedAt", now());
  RETURN NEW;
END
$$;`;

export const BUSINESS_CREATION_TRIGGER_SQL = `DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'business_ownership_gate' AND tgrelid = '"Business"'::regclass
  ) THEN
    CREATE TRIGGER business_ownership_gate BEFORE INSERT ON "Business"
      FOR EACH ROW EXECUTE FUNCTION enforce_verified_ownership();
  END IF;
END
$$;`;

/** Install or refresh the guard. Idempotent. */
export async function installBusinessGuard(client: PrismaClient) {
  await client.$executeRawUnsafe(GUARD_FUNCTION_SQL);
  await client.$executeRawUnsafe(GUARD_TRIGGERS_SQL);
  await client.$executeRawUnsafe(BUSINESS_CREATION_GUARD_SQL);
  await client.$executeRawUnsafe(BUSINESS_CREATION_TRIGGER_SQL);
  return guardStatus(client);
}

export type GuardStatus = {
  tables: number;
  guarded: number;
  functionInstalled: boolean;
  creationGate: boolean;
};

/** Tables with a business column, and how many of them have the guard attached. */
export async function guardStatus(client: PrismaClient): Promise<GuardStatus> {
  const [row] = await client.$queryRaw<
    { tables: number; guarded: number; fn: boolean; gate: boolean }[]
  >`
    SELECT
      (SELECT count(*)::int FROM information_schema.columns
        WHERE table_schema = current_schema() AND column_name = 'businessId' AND table_name <> 'Business') AS tables,
      (SELECT count(*)::int FROM pg_trigger WHERE tgname = 'business_scope_guard') AS guarded,
      EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'enforce_business_scope') AS fn,
      EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'business_ownership_gate') AS gate`;
  return {
    tables: row.tables,
    guarded: row.guarded,
    functionInstalled: row.fn,
    creationGate: row.gate,
  };
}
