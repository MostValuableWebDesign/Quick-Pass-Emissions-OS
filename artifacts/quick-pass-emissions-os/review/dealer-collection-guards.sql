-- Standalone candidate. Never run from startup, Publish or the Prisma chain.
-- Use a reviewed transaction with SET LOCAL app.review_storage_id on an isolated clone.
-- An absent pin, a changed guard function, a bad link or a malformed trigger aborts the batch.
DO $review$
DECLARE
  target record;
  relation regclass;
  parent regclass;
  invalid boolean;
  guard oid := 'public.enforce_business_scope()'::regprocedure;
BEGIN
  PERFORM set_config('search_path', 'pg_catalog, public, pg_temp', true);
  PERFORM set_config('lock_timeout', '2s', true);
  IF NOT EXISTS (
    SELECT FROM public."DataStore" WHERE id = 'business'
      AND "instanceId"::text = current_setting('app.review_storage_id', true)
  ) OR current_setting('app.tenancy_backfill', true) = 'on' THEN
    RAISE EXCEPTION 'Storage pin missing or incorrect, or ownership bypass active';
  END IF;
  IF NOT EXISTS (
    SELECT FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
    WHERE p.oid = guard AND l.lanname = 'plpgsql' AND NOT p.prosecdef
      AND p.proconfig IS NULL AND p.prorettype = 'trigger'::regtype
      AND encode(sha256(convert_to(btrim(p.prosrc, E' \t\n\r'), 'UTF8')), 'hex')
          = 'ae38e695d1b153847f5e13aa31a0bc219e0174c6a49c1fbe90d34fa38d8a4097'
  ) THEN
    RAISE EXCEPTION 'Unexpected ownership guard function';
  END IF;

  FOR target IN SELECT * FROM (VALUES
    ('DealerCollectionAccount', 'dealershipId', 'Dealership'),
    ('DealerCollectionEvent', 'dealershipId', 'Dealership'),
    ('DealerCollectionInvoicePause', 'invoiceId', 'DealerInvoice'),
    ('DealerCollectionMail', 'dealershipId', 'Dealership'),
    ('DealerCollectionPolicy', NULL, NULL)
  ) AS targets(name, link, owner_table)
  LOOP
    relation := format('public.%I', target.name)::regclass;
    EXECUTE format('LOCK TABLE %s IN SHARE ROW EXCLUSIVE MODE', relation);
    EXECUTE format('SELECT EXISTS (SELECT FROM %s c LEFT JOIN public."Business" b
      ON b.id = c."businessId" WHERE b.id IS NULL)', relation) INTO invalid;
    IF invalid THEN RAISE EXCEPTION 'Unknown business on %', relation; END IF;
    IF target.link IS NOT NULL THEN
      parent := format('public.%I', target.owner_table)::regclass;
      -- The existing trigger discovers business-scoped links from single-column FKs.
      IF NOT EXISTS (
        SELECT FROM pg_constraint f
        JOIN pg_attribute a ON a.attrelid=f.conrelid AND a.attnum=f.conkey[1]
        JOIN pg_attribute b ON b.attrelid=f.confrelid AND b.attnum=f.confkey[1]
        WHERE f.conrelid=relation AND f.confrelid=parent AND f.contype='f'
          AND f.convalidated AND cardinality(f.conkey)=1
          AND a.attname=target.link AND b.attname='id'
      ) THEN RAISE EXCEPTION 'Missing validated ownership link on %', relation; END IF;
      EXECUTE format('SELECT EXISTS (SELECT FROM %s c LEFT JOIN %s p ON p.id=c.%I
        WHERE p.id IS NULL OR p."businessId" IS DISTINCT FROM c."businessId")',
        relation, parent, target.link) INTO invalid;
      IF invalid THEN RAISE EXCEPTION 'Mismatched ownership on %', relation; END IF;
    END IF;
    IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid=relation AND tgname='business_scope_guard') THEN
      EXECUTE format('CREATE TRIGGER business_scope_guard BEFORE INSERT OR UPDATE ON %s
        FOR EACH ROW EXECUTE FUNCTION public.enforce_business_scope()', relation);
    END IF;
    IF NOT EXISTS (
      SELECT FROM pg_trigger WHERE tgrelid=relation AND tgname='business_scope_guard'
        AND tgfoid=guard AND tgtype=23 AND tgenabled IN ('O','A') AND NOT tgisinternal
        AND tgqual IS NULL AND tgattr=''::int2vector AND tgnargs=0
    ) THEN RAISE EXCEPTION 'Unexpected ownership trigger on %', relation; END IF;
  END LOOP;
END
$review$;
