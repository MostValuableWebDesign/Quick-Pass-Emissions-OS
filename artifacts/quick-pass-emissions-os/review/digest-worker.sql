-- Isolated simulation only. The worker can advance the clock-based queue but
-- cannot choose a business, sender, recipient or execution time. No transport.
CREATE FUNCTION qp_digest_tick() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE local_now timestamp:=statement_timestamp() AT TIME ZONE 'America/New_York';
 day_key text:=to_char(local_now,'YYYY-MM-DD');
 affected integer;
BEGIN
 WITH latest AS (
   SELECT DISTINCT ON ("businessId","stationId",section) *
   FROM public."ConfigurationRevision"
   WHERE section IN ('digest','features') AND "effectiveDate"<=day_key
   ORDER BY "businessId","stationId",section,"effectiveDate" DESC,revision DESC
 ), decisions AS (
   SELECT DISTINCT ON ("businessId",kind,binding) "businessId",kind,binding,
    enabled AND ("expiresAt" IS NULL OR "expiresAt">statement_timestamp() AT TIME ZONE 'UTC') ok
   FROM public."ConfigurationGrant" ORDER BY "businessId",kind,binding,revision DESC
 ), due AS (
   SELECT s.id station,s."businessId" b,d.id,d.settings,d."memberId",d."memberRevision",
     coalesce((f.settings->>'dailyOwnerEmail')::boolean,(bs.features->>'dailyOwnerEmail')::boolean,s."businessId"='quick-pass') preference
   FROM public."Station" s JOIN public."Business" b ON b.id=s."businessId" AND b."ownershipVerifiedAt" IS NOT NULL
   LEFT JOIN public."BusinessSetting" bs ON bs."businessId"=s."businessId"
   LEFT JOIN latest f ON f."businessId"=s."businessId" AND f.section='features'
   JOIN LATERAL (
     SELECT * FROM latest x WHERE x."businessId"=s."businessId" AND x.section='digest'
     AND (x."stationId"=s.id OR x."stationId" IS NULL) AND NOT (x.settings ? 'inherit')
     ORDER BY x."stationId" NULLS LAST LIMIT 1
   ) d ON true
   WHERE public.qp_workspace_open(s."businessId") AND public.qp_subscription_access(s."businessId",s.id,'provider') AND s.active AND d.settings->>'enabled'='true'
   AND d.settings->>'at'<=to_char(local_now,'HH24:MI')
   AND (d.settings->'days') @> jsonb_build_array(extract(isodow FROM local_now)::int)
 )
 INSERT INTO public."ConfigurationRun" (id,"businessId","stationId","revisionId",day,outcome)
 SELECT gen_random_uuid()::text,q.b,q.station,q.id,day_key,
 CASE WHEN q.preference AND EXISTS(
    SELECT FROM public."AccessMember" m JOIN public."User" u ON u.id=m.subject
    JOIN public."AccessIdentity" i ON i."userId"=u.id
    LEFT JOIN public."AccessAuthority" h ON h."memberId"=m.id
    WHERE m.id=q."memberId" AND m."businessId"=q.b AND m.revision=q."memberRevision"
    AND (h."expiresAt" IS NULL OR h."expiresAt">statement_timestamp() AT TIME ZONE 'UTC')
    AND (u."businessId"=q.b OR h."actorId" IS NOT NULL)
    AND m.state='ACTIVE' AND m.role='OWNER' AND u.active AND u.role IN ('OWNER','ADMIN')
    AND i."verifiedEmail"=u.email AND i."confirmedAt" IS NOT NULL AND i."verifiedAt" IS NOT NULL AND NOT i.platform
 ) AND (NOT EXISTS(SELECT FROM decisions WHERE "businessId"=q.b AND kind='feature')
      OR EXISTS(SELECT FROM decisions WHERE "businessId"=q.b AND kind='feature' AND binding='dailyOwnerEmail' AND ok))
 AND EXISTS(SELECT FROM decisions WHERE "businessId"=q.b AND kind='sender' AND binding=q.settings->>'sender' AND ok)
 AND EXISTS(SELECT FROM decisions WHERE "businessId"=q.b AND kind='recipient' AND binding=q.settings->>'recipient' AND ok)
 THEN 'SIMULATED' ELSE 'BLOCKED' END
 FROM due q WHERE NOT EXISTS (SELECT FROM public."ConfigurationRun" r WHERE r."businessId"=q.b AND r."stationId"=q.station AND r.day=day_key)
 ORDER BY q.b,q.station LIMIT 100 ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS affected = ROW_COUNT;
 RETURN affected;
END $$;
REVOKE ALL ON FUNCTION qp_digest_tick() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION qp_digest_tick() TO qp_dispatch;
