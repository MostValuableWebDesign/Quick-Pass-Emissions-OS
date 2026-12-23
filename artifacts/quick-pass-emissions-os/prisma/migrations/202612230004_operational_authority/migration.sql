BEGIN;
-- Optional capability overlay. Existing memberships retain their exact home actor,
-- role, stations and revision. No operational privilege is inferred from legacy flags.
CREATE TABLE "AccessAuthority" (
  "memberId" text PRIMARY KEY,
  "businessId" text NOT NULL,
  "actorId" text UNIQUE REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  actions text[] NOT NULL DEFAULT '{}',
  "expiresAt" timestamp(3),
  UNIQUE ("memberId","businessId"),
  FOREIGN KEY ("memberId","businessId") REFERENCES "AccessMember"(id,"businessId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CHECK (actions <@ ARRAY['payroll.write','payroll.approve','billing.write','billing.approve','finance.write','finance.approve','staff.write','marketing']::text[])
);
CREATE INDEX "AccessAuthority_businessId_idx" ON "AccessAuthority" ("businessId");
ALTER TABLE "AccessAuthority" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "AccessAuthority" FROM PUBLIC;
CREATE TRIGGER business_scope_guard BEFORE INSERT OR UPDATE ON "AccessAuthority"
 FOR EACH ROW EXECUTE FUNCTION enforce_business_scope();

CREATE FUNCTION qp_authority_revision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE member_role text;
BEGIN
 IF TG_OP='DELETE' OR (TG_OP='UPDATE' AND
   (OLD."memberId" IS DISTINCT FROM NEW."memberId" OR OLD."actorId" IS DISTINCT FROM NEW."actorId"))
 THEN RAISE EXCEPTION 'Immutable operational attribution'; END IF;
 SELECT role INTO member_role FROM public."AccessMember" WHERE id=NEW."memberId" FOR UPDATE;
 IF member_role='OWNER' AND NEW."expiresAt" IS NOT NULL OR member_role<>'MANAGER' AND cardinality(NEW.actions)>0
 THEN RAISE EXCEPTION 'Invalid action grants'; END IF;
 IF NEW."actorId" IS NOT NULL AND NOT EXISTS(SELECT FROM public."User" u WHERE u.id=NEW."actorId"
  AND NOT u.active AND u.role='BOOKKEEPER' AND u."businessId"=NEW."businessId"
  AND u.email=NEW."memberId"||'@attribution.invalid')
 THEN RAISE EXCEPTION 'Invalid attribution link'; END IF;
 UPDATE public."AccessMember" SET revision=revision+1 WHERE id=NEW."memberId";
 RETURN NEW;
END $$;
CREATE TRIGGER qp_authority BEFORE INSERT OR UPDATE OR DELETE ON "AccessAuthority"
 FOR EACH ROW EXECUTE FUNCTION qp_authority_revision();
COMMIT;
