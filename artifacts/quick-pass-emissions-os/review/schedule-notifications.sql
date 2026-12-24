-- Standalone additive repair for migration 57. Run only on an approved
-- writable rehearsal clone in the pinned transaction described in README.
DO $repair$
DECLARE
  target text;
  relation regclass;
  handler oid;
BEGIN
  PERFORM set_config('search_path', 'pg_catalog, public, pg_temp', true);
  PERFORM set_config('lock_timeout', '2s', true);
  IF NOT EXISTS (SELECT FROM public."DataStore" WHERE id='business'
    AND "instanceId"::text=current_setting('app.review_storage_id',true))
    OR current_setting('app.tenancy_backfill',true)='on' THEN
    RAISE EXCEPTION 'Storage pin missing or incorrect, or ownership bypass active';
  END IF;
  IF NOT pg_try_advisory_xact_lock(148922,57) THEN
    RAISE EXCEPTION 'Concurrent schedule repair';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace
                 AND proname='notify_emissions_schedule') THEN
    CREATE FUNCTION public.notify_emissions_schedule() RETURNS trigger
      LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $body$
BEGIN
  PERFORM pg_notify('emissions_schedule_changed', '');
  RETURN NULL;
END;
$body$;
  END IF;
  handler := to_regprocedure('public.notify_emissions_schedule()');
  IF NOT EXISTS (
    SELECT FROM pg_proc p JOIN pg_language l ON p.prolang=l.oid
    WHERE p.oid=handler AND p.prokind='f' AND p.prorettype='trigger'::regtype
      AND NOT p.prosecdef AND NOT p.proretset AND p.provolatile='v'
      AND l.lanname='plpgsql' AND (p.proconfig IS NULL OR p.proconfig=ARRAY['search_path=pg_catalog'])
      AND encode(sha256(convert_to(btrim(p.prosrc,E' \t\n\r'),'UTF8')),'hex')
        ='dec8b572b2535711d94e2737c7ef726aaaa8541cfbac95188f8241895d1e2d84'
  ) OR (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace
        AND proname='notify_emissions_schedule')<>1 THEN
    RAISE EXCEPTION 'Unexpected schedule notification function';
  END IF;
  FOREACH target IN ARRAY ARRAY[
    'WorkspaceJobSchedule',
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
    'DealerInvoice'
  ] LOOP
    relation := format('public.%I',target)::regclass;
    EXECUTE format('LOCK TABLE %s IN SHARE ROW EXCLUSIVE MODE',relation);
    IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid=relation AND tgname='emissions_schedule_changed') THEN
      EXECUTE format('CREATE TRIGGER emissions_schedule_changed AFTER INSERT OR UPDATE OR DELETE ON %s
        FOR EACH STATEMENT EXECUTE FUNCTION public.notify_emissions_schedule()', relation);
    END IF;
    IF NOT EXISTS (
      SELECT FROM pg_trigger WHERE tgrelid=relation AND tgname='emissions_schedule_changed'
       AND tgfoid=handler AND tgtype=28 AND tgenabled='O' AND NOT tgisinternal
       AND tgconstraint=0 AND tgqual IS NULL AND tgattr=''::int2vector AND tgnargs=0
       AND tgoldtable IS NULL AND tgnewtable IS NULL
    ) THEN RAISE EXCEPTION 'Unexpected schedule trigger on %',relation; END IF;
  END LOOP;
END
$repair$;
