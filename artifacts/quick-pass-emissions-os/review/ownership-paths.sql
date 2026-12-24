-- List only schema metadata. Follow the owner column through validated
-- composite foreign keys, preserving key position all the way to Business.id.
WITH RECURSIVE links AS (
 SELECT c.conrelid AS child, c.confrelid AS parent, a.attname AS source, b.attname AS target,
        'businessId' = ANY(ARRAY(SELECT attname FROM pg_attribute
          WHERE attrelid=c.conrelid AND attnum=ANY(c.conkey))) AS includes_owner
 FROM pg_constraint c CROSS JOIN LATERAL generate_subscripts(c.conkey,1) k
 JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[k]
 JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attnum=c.confkey[k]
 WHERE c.contype='f' AND c.convalidated AND c.connamespace='public'::regnamespace
), paths(relation,field) AS (
 SELECT 'public."Business"'::regclass::oid,'id'::name
 UNION
 SELECT l.child,l.source FROM links l JOIN paths p ON p.relation=l.parent AND p.field=l.target
 WHERE l.source IN ('businessId','business')
)
SELECT c.relname AS name, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
 (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid=c.oid) AS policies,
 EXISTS(SELECT FROM pg_constraint k WHERE k.conrelid=c.oid AND k.convalidated AND k.contype='c'
   AND k.conname='qp_owner' AND pg_get_expr(k.conbin,k.conrelid)='("businessId" IS NOT NULL)') AS checked,
 EXISTS(SELECT FROM paths p WHERE p.relation=c.oid AND p.field='businessId') AS linked,
 a.attnotnull AS required,
 ARRAY(SELECT t.tgname::text FROM pg_trigger t WHERE t.tgrelid=c.oid AND t.tgenabled='O' AND NOT t.tgisinternal) AS triggers,
 ARRAY(SELECT DISTINCT l.parent::regclass::text||CASE WHEN includes_owner THEN ' + owner' ELSE '' END
 FROM links l WHERE l.child=c.oid AND l.source IN ('stationId','stationHash') ORDER BY 1) AS station_links,
 has_any_column_privilege('qp_tenant',c.oid,'SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege('qp_tenant',c.oid,'DELETE,TRUNCATE') AS tenant
FROM pg_class c LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='businessId' AND NOT a.attisdropped
WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p') AND c.relname<>'_prisma_migrations' ORDER BY c.relname COLLATE "C";
