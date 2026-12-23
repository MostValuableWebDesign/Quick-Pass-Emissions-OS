-- Read-only precondition for the specific failed 42nd migration.
-- PG 16, search_path = pg_catalog, public. Hash inputs are committed SQL
-- checksums and a constraint rendered on a clean reference database.
-- A matching shape permits isolated investigation only.
WITH ledger AS (
  SELECT count(*) = 42
     AND count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) = 41
     AND encode(sha256(convert_to(string_agg(migration_name || checksum, ',' ORDER BY migration_name COLLATE "C")
           FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL), 'UTF8')), 'hex')
       = '509d276db4ece53522d512e331f50206abafb98b9f796b7ad6f354a880347a5d'
     AND count(*) FILTER (WHERE migration_name='202611250001_presend_payment_authorization'
       AND finished_at IS NULL AND rolled_back_at IS NULL AND applied_steps_count=0
       AND checksum='aa2519460edce2886b5693eaf621f30b109ea48ec3e50261b6c3a0d82bd51a65'
       AND position('42701' IN logs)>0 AND position('paymentAuthorizedBeforeSend' IN logs)>0) = 1 AS exact
  FROM public."_prisma_migrations"
)
SELECT coalesce(ledger.exact,false) AS expected_ledger,
  (SELECT count(*)=2 FROM information_schema.columns
   WHERE table_schema='public' AND table_name='DealerInvoice'
     AND column_name IN ('paymentAuthorizedBeforeSend','autoApproveOnIssueDate')
     AND data_type='boolean' AND is_nullable='NO' AND column_default='false'
     AND is_generated='NEVER') AS expected_fields,
  EXISTS (SELECT FROM pg_constraint WHERE conrelid='public."DealerInvoice"'::regclass
     AND conname='invoice_review_pair' AND convalidated AND contype='c'
     AND encode(sha256(convert_to(pg_get_constraintdef(oid),'UTF8')),'hex')
       = 'd8d30c3e3d6df921c860529139a450730bd6e38a166d7da6b1ca985eac2a1223') AS current_rule
FROM ledger;
