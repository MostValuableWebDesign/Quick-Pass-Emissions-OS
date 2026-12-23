BEGIN;
SET LOCAL lock_timeout = '3s';
-- CreateTable
CREATE TABLE "AccessIdentity" (
    "userId" TEXT NOT NULL,
    "verifiedEmail" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "platform" BOOLEAN NOT NULL DEFAULT false,
    "secret" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "pendingLogin" TEXT,
    "pendingUntil" TIMESTAMP(3),
    "lastStep" INTEGER NOT NULL DEFAULT -1,

    CONSTRAINT "AccessIdentity_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "AccessToken" (
    "digest" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "AccessToken_pkey" PRIMARY KEY ("digest")
);

-- CreateTable
CREATE TABLE "AccessCode" (
    "digest" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "AccessCode_pkey" PRIMARY KEY ("digest")
);

-- CreateTable
CREATE TABLE "AccessLogin" (
    "proofDigest" TEXT NOT NULL,
    "readPermit" TEXT,
    "sessionId" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3) NOT NULL,
    "nonce" TEXT NOT NULL,
    "memberId" TEXT,
    "revision" INTEGER,
    "stationId" TEXT,

    CONSTRAINT "AccessLogin_pkey" PRIMARY KEY ("sessionId")
);

-- CreateTable
CREATE TABLE "AccessMember" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'ACTIVE',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "rights" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "legacyAll" BOOLEAN,
    "legacyWide" BOOLEAN,

    CONSTRAINT "AccessMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessStation" (
    "businessId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,

    CONSTRAINT "AccessStation_pkey" PRIMARY KEY ("businessId","memberId","stationId")
);

-- CreateTable
CREATE TABLE "AccessInvite" (
    "digest" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "issuerId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "recipient" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "AccessInvite_pkey" PRIMARY KEY ("digest")
);

-- CreateTable
CREATE TABLE "AccessEvent" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "resource" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccessEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessBinding" (
    "businessId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,

    CONSTRAINT "AccessBinding_pkey" PRIMARY KEY ("businessId","stationId","key")
);

-- CreateIndex
CREATE INDEX "AccessToken_userId_kind_idx" ON "AccessToken"("userId", "kind");

-- CreateIndex
CREATE INDEX "AccessCode_userId_idx" ON "AccessCode"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "AccessLogin_nonce_key" ON "AccessLogin"("nonce");

-- CreateIndex
CREATE INDEX "AccessMember_subject_state_idx" ON "AccessMember"("subject", "state");

-- CreateIndex
CREATE UNIQUE INDEX "AccessMember_businessId_subject_key" ON "AccessMember"("businessId", "subject");

-- CreateIndex
CREATE UNIQUE INDEX "AccessMember_id_businessId_key" ON "AccessMember"("id", "businessId");

-- CreateIndex
CREATE INDEX "AccessInvite_businessId_recipient_idx" ON "AccessInvite"("businessId", "recipient");

-- CreateIndex
CREATE INDEX "AccessEvent_businessId_createdAt_idx" ON "AccessEvent"("businessId", "createdAt");

-- AddForeignKey
ALTER TABLE "AccessIdentity" ADD CONSTRAINT "AccessIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AccessToken" ADD CONSTRAINT "AccessToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AccessIdentity"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessCode" ADD CONSTRAINT "AccessCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AccessIdentity"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessLogin" ADD CONSTRAINT "AccessLogin_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessLogin" ADD CONSTRAINT "AccessLogin_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "AccessMember"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessMember" ADD CONSTRAINT "AccessMember_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AccessMember" ADD CONSTRAINT "AccessMember_subject_fkey" FOREIGN KEY ("subject") REFERENCES "AccessIdentity"("userId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AccessStation" ADD CONSTRAINT "AccessStation_memberId_businessId_fkey" FOREIGN KEY ("memberId", "businessId") REFERENCES "AccessMember"("id", "businessId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AccessStation" ADD CONSTRAINT "AccessStation_stationId_businessId_fkey" FOREIGN KEY ("stationId", "businessId") REFERENCES "Station"("id", "businessId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AccessInvite" ADD CONSTRAINT "AccessInvite_issuerId_businessId_fkey" FOREIGN KEY ("issuerId", "businessId") REFERENCES "AccessMember"("id", "businessId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AccessInvite" ADD CONSTRAINT "AccessInvite_stationId_businessId_fkey" FOREIGN KEY ("stationId", "businessId") REFERENCES "Station"("id", "businessId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AccessEvent" ADD CONSTRAINT "AccessEvent_actorId_businessId_fkey" FOREIGN KEY ("actorId", "businessId") REFERENCES "AccessMember"("id", "businessId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AccessBinding" ADD CONSTRAINT "AccessBinding_stationId_businessId_fkey" FOREIGN KEY ("stationId", "businessId") REFERENCES "Station"("id", "businessId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AccessBinding" ADD CONSTRAINT "AccessBinding_memberId_businessId_fkey" FOREIGN KEY ("memberId", "businessId") REFERENCES "AccessMember"("id", "businessId") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "AccessMember" ADD CHECK (
  role IN ('OWNER','MANAGER','STATION') AND state IN ('ACTIVE','SUSPENDED','REMOVED')
  AND revision>0 AND (role='MANAGER' OR cardinality(rights)=0)
  AND rights <@ ARRAY['finance','payroll','billing','staff','export']::text[]
  AND ("legacyAll" IS NULL)=("legacyWide" IS NULL));
ALTER TABLE "AccessInvite" ADD CHECK (role IN ('STATION','MANAGER','OWNER'));
ALTER TABLE "AccessLogin" ADD CHECK (
  ("memberId" IS NULL AND revision IS NULL AND "stationId" IS NULL)
  OR ("memberId" IS NOT NULL AND revision IS NOT NULL AND "stationId" IS NOT NULL));
ALTER TABLE "AccessToken" ADD CHECK (kind IN ('VERIFY','RESET'));

CREATE FUNCTION qp_member_revision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.state='REMOVED' OR (OLD.id,OLD.subject,OLD."businessId") IS DISTINCT FROM
    (NEW.id,NEW.subject,NEW."businessId") THEN RAISE EXCEPTION 'Immutable membership'; END IF;
 NEW.revision:=OLD.revision+1;
 RETURN NEW;
END $$;
CREATE TRIGGER qp_revision BEFORE UPDATE ON "AccessMember" FOR EACH ROW EXECUTE FUNCTION qp_member_revision();
CREATE FUNCTION qp_grant_revision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Replace station grants explicitly'; END IF;
 UPDATE public."AccessMember" SET revision=revision+1
    WHERE id=coalesce(NEW."memberId",OLD."memberId");
 RETURN NULL;
END $$;
CREATE TRIGGER qp_grant_revision AFTER INSERT OR UPDATE OR DELETE ON "AccessStation"
 FOR EACH ROW EXECUTE FUNCTION qp_grant_revision();

-- Auth and the identity broker are the only writers. Default deny includes qp_tenant and qp_gcaf.
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['AccessIdentity','AccessLogin','AccessToken','AccessCode','AccessMember','AccessStation','AccessInvite','AccessEvent','AccessBinding'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('REVOKE ALL ON %I FROM PUBLIC',t);
   IF t NOT IN ('AccessIdentity','AccessLogin','AccessToken','AccessCode') THEN
     EXECUTE format('CREATE TRIGGER business_scope_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION enforce_business_scope()',t);
   END IF;
 END LOOP;
END $$;
COMMIT;
