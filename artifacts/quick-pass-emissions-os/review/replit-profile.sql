-- Read-only PG16 catalogue summary. Use the default public search path.
-- MD5 here is a compact catalog comparison only, never a security credential.
WITH relations AS (
  SELECT oid,relname,relrowsecurity FROM pg_class
  WHERE relnamespace='public'::regnamespace AND relkind='r'
), attached AS (
  SELECT t.*,r.relname FROM pg_trigger t JOIN relations r ON r.oid=t.tgrelid
  WHERE NOT t.tgisinternal
), handlers AS (
  SELECT p.*,encode(sha256(convert_to(btrim(p.prosrc,E' \t\n\r'),'UTF8')),'hex') AS body
  FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
  WHERE p.pronamespace='public'::regnamespace AND p.prokind='f' AND p.prorettype='trigger'::regtype
    AND p.pronargs=0 AND l.lanname='plpgsql' AND NOT p.prosecdef AND p.provolatile='v'
    AND (p.proconfig IS NULL OR p.proconfig=ARRAY['search_path=pg_catalog'])
), columns AS (
  SELECT table_name,column_name,udt_name,is_nullable,column_default
  FROM information_schema.columns WHERE table_schema='public'
)
SELECT
 (SELECT count(*)::int FROM relations) AS tables,
 (SELECT md5(string_agg(relname,',' ORDER BY relname COLLATE "C")) FROM relations) AS names,
 (SELECT count(*)||':'||md5(string_agg(table_name||'.'||column_name||'.'||udt_name||is_nullable,','
    ORDER BY table_name COLLATE "C",column_name COLLATE "C")) FROM columns) AS columns,
 (SELECT md5(string_agg(table_name||'.'||column_name||'.'||coalesce(column_default,''),','
    ORDER BY table_name COLLATE "C",column_name COLLATE "C")) FROM columns) AS defaults,
 (SELECT count(*)||':'||md5(string_agg(conname||':'||pg_get_constraintdef(oid)||convalidated,','
    ORDER BY conname COLLATE "C",pg_get_constraintdef(oid) COLLATE "C"))
    FROM pg_constraint WHERE connamespace='public'::regnamespace) AS constraints,
 (SELECT count(*)||':'||md5(string_agg(indexdef,',' ORDER BY indexname COLLATE "C"))
    FROM pg_indexes WHERE schemaname='public') AS indexes,
 (SELECT md5(string_agg(typname||':'||enumlabel,',' ORDER BY typname COLLATE "C",enumsortorder))
    FROM pg_enum JOIN pg_type ON enumtypid=pg_type.oid WHERE typnamespace='public'::regnamespace) AS enums,
 (SELECT count(*)::int FROM relations WHERE relrowsecurity) AS rls,
 (SELECT count(*)::int FROM pg_policies WHERE schemaname='public') AS policies,
 (SELECT count(*)::int FROM attached) AS triggers,
 (SELECT md5(string_agg(tgenabled::text||pg_get_triggerdef(oid),','
     ORDER BY pg_get_triggerdef(oid) COLLATE "C")) FROM attached) AS definitions,
 (SELECT count(*)::int FROM attached t JOIN handlers p ON t.tgfoid=p.oid
    WHERE p.proname='notify_emissions_schedule'
      AND p.body='dec8b572b2535711d94e2737c7ef726aaaa8541cfbac95188f8241895d1e2d84'
      AND t.tgname='emissions_schedule_changed' AND t.tgtype=28 AND t.tgenabled='O'
      AND t.tgattr=''::int2vector AND t.tgqual IS NULL AND t.tgnargs=0
      AND t.tgconstraint=0 AND t.tgoldtable IS NULL AND t.tgnewtable IS NULL
      AND t.relname IN ('WorkspaceJobSchedule',
        'GeorgiaBriefCollectionSchedule',
        'SummarySchedule',
        'PersonalSummarySchedule',
        'OwnerEmailSetting',
        'CertificateAlertSchedule',
        'AutomationJob',
        'OwnerSummaryEmail',
        'CertificateAlertEmail',
        'PayrollWeeklyReportDelivery',
        'GoogleBusinessSync',
        'DoorLock',
        'DealerInvoice')) AS notifications,
 (SELECT count(*)::int FROM attached t JOIN handlers p ON t.tgfoid=p.oid
    WHERE p.proname='enforce_business_scope'
      AND p.body='ae38e695d1b153847f5e13aa31a0bc219e0174c6a49c1fbe90d34fa38d8a4097'
      AND t.tgname='business_scope_guard' AND t.tgtype=23 AND t.tgenabled='O'
      AND t.tgattr=''::int2vector AND t.tgqual IS NULL AND t.tgnargs=0
      AND t.relname IN ('DealerCollectionAccount',
        'DealerCollectionEvent',
        'DealerCollectionInvoicePause',
        'DealerCollectionMail',
        'DealerCollectionPolicy')) AS collections,
 (SELECT count(*)::int FROM attached t JOIN handlers p ON t.tgfoid=p.oid
    WHERE p.proname='enforce_verified_ownership'
      AND p.body='ebc1762bfa7d73cabd393ff8e332a65ad23e9da66ef942e5c727451578eb786e'
      AND t.relname='Business' AND t.tgname='business_ownership_gate'
      AND t.tgtype=7 AND t.tgenabled='O' AND t.tgqual IS NULL AND t.tgnargs=0) AS creation,
 (SELECT count(*)::int FROM public."_prisma_migrations" WHERE finished_at IS NULL
      AND rolled_back_at IS NULL) AS unfinished,
 (SELECT encode(sha256(convert_to(string_agg(migration_name||checksum,','
     ORDER BY migration_name COLLATE "C"),'UTF8')),'hex')
    FROM public."_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS ledger;
