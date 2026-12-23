-- Independent control plane. No login, catalog, customer or operator is seeded.
BEGIN;
CREATE SCHEMA platform;
REVOKE ALL ON SCHEMA platform FROM PUBLIC;
CREATE TYPE platform.duty AS ENUM ('Director','Trust','Revenue','Operations','Support','Audit');
CREATE TABLE platform.operator (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text UNIQUE NOT NULL CHECK(email=lower(email) AND email ~ '^[^@[:space:]]+@operator[.]test$'),
 duty platform.duty NOT NULL, password text, secret text, step bigint NOT NULL DEFAULT -1,
 active boolean NOT NULL DEFAULT false, epoch int NOT NULL DEFAULT 1, revoked timestamptz,
 CHECK(NOT active OR (password IS NOT NULL AND secret IS NOT NULL AND revoked IS NULL))
);
CREATE TABLE platform.session (
 digest text PRIMARY KEY, subject uuid NOT NULL REFERENCES platform.operator, epoch int NOT NULL,
 expires timestamptz NOT NULL, revoked timestamptz
);
CREATE INDEX session_subject ON platform.session(subject);
CREATE TABLE platform.token (
 digest text PRIMARY KEY, subject uuid NOT NULL REFERENCES platform.operator, kind text NOT NULL CHECK(kind IN ('INVITE','RECOVER','BACKUP','SETUP')),
 expires timestamptz NOT NULL, used timestamptz, secret text, password text
);
CREATE INDEX open_token ON platform.token(subject,kind) WHERE used IS NULL;
CREATE TABLE platform.attempt (bucket text PRIMARY KEY, since timestamptz NOT NULL, n integer NOT NULL);
CREATE TABLE platform.event (
 seq uuid PRIMARY KEY DEFAULT gen_random_uuid(), at timestamptz NOT NULL DEFAULT clock_timestamp(),
 actor text NOT NULL, action text NOT NULL, target text NOT NULL, reason text NOT NULL
);
CREATE INDEX event_target ON platform.event(target,seq);
CREATE TABLE platform.proposal (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), author uuid NOT NULL REFERENCES platform.operator,
 kind text NOT NULL CHECK(kind IN ('INVITE','PRICE')), payload jsonb NOT NULL,
 expires timestamptz NOT NULL, decided timestamptz, approver uuid REFERENCES platform.operator,
 CHECK(approver IS DISTINCT FROM author)
);
CREATE TABLE platform.release (
 version integer PRIMARY KEY CHECK(version>0), effective timestamptz UNIQUE NOT NULL, terms jsonb NOT NULL,
 days integer NOT NULL CHECK(days BETWEEN 1 AND 90), promo integer NOT NULL CHECK(promo BETWEEN 0 AND 90),
 source uuid UNIQUE REFERENCES platform.proposal
);
CREATE TABLE platform.control (
 business text PRIMARY KEY REFERENCES public."SubscriptionAccount"(business),
 revision integer NOT NULL DEFAULT 0, suspended boolean NOT NULL DEFAULT false,
 pause_performance_until timestamptz
);
CREATE TABLE platform.trial_request (
 business text PRIMARY KEY REFERENCES public."SubscriptionAccount", member text NOT NULL, revision int NOT NULL,
 reason text NOT NULL CHECK(reason IN ('SETUP','VERIFICATION')), days int NOT NULL CHECK(days BETWEEN 1 AND 90),
 expected bigint NOT NULL, expires timestamptz NOT NULL,
 FOREIGN KEY(member,business) REFERENCES public."AccessMember"(id,"businessId")
);
CREATE TABLE platform.extension (
 business text PRIMARY KEY REFERENCES public."SubscriptionAccount", actor uuid REFERENCES platform.operator,
 previous bigint NOT NULL, deadline bigint NOT NULL CHECK(deadline>previous), recorded timestamptz DEFAULT clock_timestamp()
);
CREATE TABLE platform.decision (
 claim uuid PRIMARY KEY REFERENCES public."EnrollmentClaim", actor uuid NOT NULL REFERENCES platform.operator,
 evidence uuid UNIQUE NOT NULL REFERENCES public."EnrollmentProof", accepted boolean NOT NULL,
 at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE platform.ticket (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),business text NOT NULL REFERENCES public."SubscriptionAccount",
 agent uuid NOT NULL REFERENCES platform.operator, purpose text NOT NULL CHECK(purpose IN ('ACTIVATION','MISSING_FEATURE')),
 state text NOT NULL CHECK(state IN ('REQUESTED','APPROVED','REFUSED','CLOSED','REVOKED','EXPIRED')),
 site text, member text, revision integer, expires timestamptz NOT NULL, created timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(member,business) REFERENCES public."AccessMember"(id,"businessId"),
 FOREIGN KEY(site,business) REFERENCES public."Station"(id,"businessId"),
 CHECK(state<>'APPROVED' OR (site IS NOT NULL AND member IS NOT NULL AND revision IS NOT NULL))
);
CREATE INDEX ticket_lookup ON platform.ticket(business,agent,expires);
CREATE UNIQUE INDEX ticket_pending ON platform.ticket(business,agent) WHERE state IN ('REQUESTED','APPROVED');
CREATE TABLE platform.observation (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 observed timestamptz NOT NULL, recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
 app boolean, db boolean, cpu real CHECK(cpu BETWEEN 0 AND 100),
 storage integer CHECK(storage>=0), mail integer CHECK(mail>=0), lag integer CHECK(lag>=0),
 CHECK(observed<=recorded)
);
CREATE UNIQUE INDEX observation_time ON platform.observation(observed DESC);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['event','release','decision','extension','observation'] LOOP
  EXECUTE format('CREATE TRIGGER frozen BEFORE UPDATE OR DELETE ON platform.%I FOR EACH ROW EXECUTE FUNCTION public.subscription_immutable()',t);
 END LOOP;
END $$;

-- Restrictive predicates preserve existing workspace expiry and paid-seat checks.
CREATE OR REPLACE FUNCTION public.qp_workspace_open(b text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT NOT EXISTS(SELECT FROM public."EnrollmentDraft" d WHERE d.business=b
   AND (state<>'ACTIVE' OR expires<=clock_timestamp()))
 AND NOT EXISTS(SELECT FROM platform.control WHERE business=b AND suspended)
$$;
CREATE OR REPLACE FUNCTION public.qp_subscription_access(b text,s text,area text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT public.qp_workspace_open(b) AND public.qp_subscription_seat(b,s,area<>'provider')
 AND NOT EXISTS(SELECT FROM platform.control WHERE business=b AND area='performance'
   AND pause_performance_until>clock_timestamp())
 AND NOT EXISTS(SELECT FROM public."SubscriptionAccount" a WHERE a.business=b
 AND CASE area
 WHEN 'performance' THEN NOT coalesce((a.catalog->'plans'->(a.projection->'current'->>'tier')->>'advanced')::boolean,false)
 WHEN 'rollup' THEN NOT coalesce((a.catalog->'plans'->(a.projection->'current'->>'tier')->>'consolidated')::boolean,false)
 WHEN 'seat' THEN false WHEN 'provider' THEN false
 ELSE NOT (a.catalog->'plans'->(a.projection->'current'->>'tier')->'features' ? area) END)
$$;
-- A separate, independently signed operator confirmation complements the
-- existing Phase 6 witness and reviewer. Never manufacture a tenant identity.
CREATE FUNCTION platform.actor(roles platform.duty[]) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE who uuid;
BEGIN
 SELECT o.id INTO STRICT who FROM platform.operator o JOIN platform.session s
 ON s.subject=o.id AND s.epoch=o.epoch WHERE s.digest=current_setting('qp.operator',true)
 AND o.active AND o.duty=ANY(roles) AND s.expires>clock_timestamp() AND s.revoked IS NULL FOR SHARE;
 RETURN who;
END $$;
CREATE FUNCTION platform.review(target uuid,proof uuid,station text,approve boolean) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE who uuid:=platform.actor('{Director,Trust}'); d uuid;
BEGIN
 SELECT r.id INTO STRICT d FROM public."EnrollmentDraft" r
 JOIN public."EnrollmentClaim" c ON c.draft=r.id
 JOIN public."EnrollmentProof" p ON p.id=c.evidence AND p.fingerprint=c.fingerprint AND p.claim=c.id
 JOIN public."AccessIdentity" i ON i."userId"=p.witness JOIN public."User" u ON u.id=p.witness
 WHERE c.id=target AND p.id=proof AND c.state='VERIFIED' AND r.mode='TRIAL'
 AND (r.state='SETUP' OR (c.slot>0 AND public.qp_workspace_open(r.business)))
 AND c.fingerprint=public.qp_station_key(station) AND c.expires>clock_timestamp()
 AND p.valid_until>clock_timestamp() AND p.witness<>c.reviewer AND p.witness<>r.subject AND c.reviewer<>r.subject
 AND i.platform AND u.active AND i."confirmedAt" IS NOT NULL AND i."verifiedEmail"=u.email
 FOR UPDATE OF r,c;
 INSERT INTO platform.decision(claim,actor,evidence,accepted) VALUES(target,who,proof,approve);
 IF NOT approve THEN UPDATE public."EnrollmentClaim" SET state='REJECTED' WHERE id=target; END IF;
 UPDATE public."EnrollmentDraft" SET version=version+1 WHERE id=d;
 INSERT INTO platform.event(actor,action,target,reason) VALUES(who,CASE WHEN approve THEN 'APPROVE' ELSE 'REJECT' END,target,'STATION');
END $$;

CREATE FUNCTION platform.change(b text,expected integer,op text,why text,minutes integer) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE who uuid:=platform.actor('{Director,Trust}'); h platform.control; a public."SubscriptionAccount";
BEGIN
 SELECT * INTO STRICT a FROM public."SubscriptionAccount" WHERE business=b FOR UPDATE;
 PERFORM FROM public."EnrollmentDraft" WHERE business=b AND mode='TRIAL' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ineligible'; END IF;
 PERFORM FROM public."Business" WHERE id=b FOR UPDATE;
 INSERT INTO platform.control(business) VALUES(b) ON CONFLICT DO NOTHING;
 SELECT * INTO STRICT h FROM platform.control WHERE business=b FOR UPDATE;
 IF h.revision<>expected OR b='quick-pass' THEN RAISE EXCEPTION 'Stale'; END IF;
 IF op='LIMIT_PERFORMANCE' AND NOT h.suspended AND why='INCIDENT' AND minutes BETWEEN 1 AND 1440
    AND (a.catalog->'plans'->(a.projection->'current'->>'tier')->>'advanced')::boolean
    AND coalesce(h.pause_performance_until,'-infinity')<=clock_timestamp() THEN
  UPDATE platform.control SET revision=revision+1,pause_performance_until=clock_timestamp()+make_interval(mins=>minutes) WHERE business=b;
 ELSIF (op='SUSPEND' AND NOT h.suspended AND why IN ('INCIDENT','OWNER_REQUEST'))
    OR (op='REINSTATE' AND h.suspended AND why='RESOLVED') THEN
  UPDATE platform.control SET revision=revision+1,suspended=(op='SUSPEND') WHERE business=b;
  UPDATE public."AccessLogin" l SET nonce=gen_random_uuid()::text,"readPermit"=NULL,"memberId"=NULL,"stationId"=NULL,revision=NULL
   FROM public."AccessMember" m WHERE m.id=l."memberId" AND m."businessId"=b;
  IF op='SUSPEND' THEN
   -- Fence old workers even if an owner is reinstated before lease expiry.
   UPDATE public."GcafWork" SET epoch=epoch+1,"leaseUntil"=clock_timestamp() AT TIME ZONE 'UTC'
    WHERE "businessId"=b AND state='RUNNING';
   WITH ended AS (UPDATE platform.ticket SET state='REVOKED' WHERE business=b AND state IN ('REQUESTED','APPROVED') RETURNING id)
   INSERT INTO platform.event(actor,action,target,reason) SELECT who,'REVOKE',id,'SUSPENSION' FROM ended;
  END IF;
 ELSE RAISE EXCEPTION 'Invalid control'; END IF;
 INSERT INTO platform.event(actor,action,target,reason) VALUES(who,op,b,why);
END $$;

-- Extend a synchronized, unpaid, unexpired trial once. Leave original_trial,
-- paid agreements, initial history, site membership and employee rows alone.
CREATE FUNCTION platform.extend_trial(b text,expected bigint,days int) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE who uuid:=platform.actor('{Director,Revenue}'); a public."SubscriptionAccount"; until bigint; expiry timestamptz;
BEGIN
 SELECT * INTO STRICT a FROM public."SubscriptionAccount" WHERE business=b FOR UPDATE;
 SELECT expires INTO STRICT expiry FROM public."EnrollmentDraft" WHERE business=b AND mode='TRIAL'
  AND state='ACTIVE' AND expires>clock_timestamp() FOR UPDATE;
 PERFORM FROM public."Business" WHERE id=b FOR UPDATE;
 PERFORM FROM platform.trial_request r JOIN public."AccessMember" m ON m.id=r.member
  JOIN public."AccessIdentity" i ON i."userId"=m.subject JOIN public."User" u ON u.id=m.subject
  WHERE r.business=b AND r.expected=extend_trial.expected AND r.days>=extend_trial.days AND r.expires>clock_timestamp()
  AND m.state='ACTIVE' AND m.revision=r.revision AND m.role='OWNER' AND u.active AND NOT i.platform
  AND i."verifiedEmail"=u.email AND i."confirmedAt" IS NOT NULL AND i."verifiedAt" IS NOT NULL
  AND NOT EXISTS(SELECT FROM public."AccessAuthority" h WHERE h."memberId"=m.id AND h."expiresAt"<=clock_timestamp() AT TIME ZONE 'UTC')
  FOR SHARE;
 IF NOT FOUND OR NOT public.qp_workspace_open(b) OR a.sub IS NOT NULL OR a.projection->>'status'<>'trial'
 OR a.deadline<>expected OR days NOT BETWEEN 1 AND 90 OR a.deadline<=coalesce(nullif(a.stamp,0),floor(extract(epoch FROM clock_timestamp())*1000)::bigint)
 OR EXISTS(SELECT FROM public."SubscriptionIntent" WHERE business=b AND status='OPEN') THEN RAISE EXCEPTION 'Ineligible'; END IF;
 until:=a.deadline+days::bigint*86400000;
 expiry:=expiry+make_interval(hours=>days*24);
 INSERT INTO platform.extension(business,actor,previous,deadline) VALUES(b,who,a.deadline,until);
 UPDATE public."SubscriptionRemote" SET snapshot=jsonb_set(snapshot,'{end}',to_jsonb(until))
 WHERE customer=a.customer AND snapshot=a.projection AND sub IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Pending reconciliation'; END IF;
 UPDATE public."SubscriptionAccount" SET deadline=until,projection=jsonb_set(projection,'{end}',to_jsonb(until)) WHERE business=b;
 UPDATE public."EnrollmentDraft" SET expires=expiry,version=version+1 WHERE business=b;
 INSERT INTO public."ConfigurationGrant"(id,"businessId",kind,binding,enabled,evidence,revision,"expiresAt")
 SELECT gen_random_uuid()::text,b,kind,binding,enabled,evidence,revision+1,expiry AT TIME ZONE 'UTC'
 FROM (SELECT DISTINCT ON (binding) * FROM public."ConfigurationGrant" WHERE "businessId"=b AND kind='feature'
 ORDER BY binding,revision DESC) g WHERE g.evidence=a.draft::text AND g."expiresAt">clock_timestamp() AT TIME ZONE 'UTC';
 INSERT INTO platform.event(actor,action,target,reason) VALUES(who,'TRIAL_EXTENSION',b,days::text);
END $$;
CREATE VIEW platform.contracts WITH (security_barrier=true) AS
 SELECT a.business,d.activated,a.deadline,
  (SELECT jsonb_build_object('reason',r.reason,'days',r.days) FROM platform.trial_request r
   WHERE r.business=a.business AND r.expected=a.deadline AND r.expires>statement_timestamp()) AS request,
  (SELECT count(*)::int FROM public."EnrollmentClaim" c WHERE c.draft=d.id AND c.state='BOUND') AS locations,
  a.projection->>'status' AS status, a.projection->'current'->>'tier' AS tier,
  a.projection->'current'->>'interval' AS cadence,
  jsonb_array_length(a.projection->'current'->'sites') AS seats,
  a.catalog AS book, coalesce((a.projection->>'free')::boolean,false) AS free,
  (CASE WHEN a.stamp=0 THEN floor(extract(epoch FROM statement_timestamp())*1000)::bigint ELSE a.stamp END)
   >=(a.projection->>'start')::bigint AND
  (CASE WHEN a.stamp=0 THEN floor(extract(epoch FROM statement_timestamp())*1000)::bigint ELSE a.stamp END)
   <(a.projection->>'end')::bigint AS current,
  EXISTS(SELECT FROM public."SubscriptionCharge" c WHERE c.customer=a.customer AND c.currency='usd') AS converted,
  EXISTS(SELECT FROM public."SubscriptionRemote" r WHERE r.customer=a.customer AND r.snapshot=a.projection) AS matched
 FROM public."SubscriptionAccount" a JOIN public."EnrollmentDraft" d ON (a.draft,a.business)=(d.id,d.business)
 WHERE d.mode='TRIAL' AND d.activated IS NOT NULL AND d.state IN ('ACTIVE','EXPIRED');
CREATE VIEW platform.directory WITH (security_barrier=true) AS
 SELECT b.id,b.name,d.state,d.expires,coalesce(h.suspended,false) AS held,
 coalesce(h.revision,0) AS revision,h.pause_performance_until AS limited,
 ARRAY(SELECT u.name FROM public."AccessMember" m JOIN public."User" u ON m.subject=u.id
   WHERE m."businessId"=b.id AND m.state='ACTIVE' AND u.active AND m.role='OWNER' ORDER BY u.name) AS owners
 FROM public."EnrollmentDraft" d JOIN public."Business" b ON b.id=d.business
 LEFT JOIN platform.control h ON h.business=b.id WHERE d.mode='TRIAL' AND d.activated IS NOT NULL;
CREATE VIEW platform.claims WITH (security_barrier=true) AS
 SELECT c.id,d.answers->'profile'->>'name' AS name,c.label,CASE WHEN x.accepted THEN 'APPROVED' ELSE c.state END AS state,d.state AS stage,c.expires,
 EXISTS(SELECT FROM public."EnrollmentProof" p WHERE p.claim=c.id AND p.valid_until>statement_timestamp()) AS attested
 FROM public."EnrollmentClaim" c JOIN public."EnrollmentDraft" d ON d.id=c.draft LEFT JOIN platform.decision x ON x.claim=c.id
 WHERE d.mode='TRIAL' AND c.state IN ('PENDING','VERIFIED','REJECTED');
-- Block publication of partial cohort metrics if the Phase 7 activation
-- invariant is broken. A reference is enough to start reconciliation.
CREATE VIEW platform.unlinked WITH (security_barrier=true) AS
 SELECT d.business FROM public."EnrollmentDraft" d
 WHERE d.mode='TRIAL' AND d.activated IS NOT NULL AND d.state IN ('ACTIVE','EXPIRED')
 AND NOT EXISTS(SELECT FROM platform.contracts a WHERE a.business=d.business);
CREATE VIEW platform.signals AS SELECT
 (SELECT count(*)::int FROM public."SubscriptionInbox" WHERE handled IS NULL) AS backlog,
 (SELECT count(*)::int FROM public."GcafConnection") AS connections,
 (SELECT count(*)::int FROM public."GcafConnection" WHERE status<>'ACTIVE') AS uncertain,
 (SELECT count(*)::int FROM public."GcafWork" WHERE state IN ('RETRY','STOPPED','PARTIAL','REVIEW')) AS issues,
 (SELECT count(*)::int FROM public."GcafWork" WHERE state='RUNNING') AS running,
 (SELECT count(*)::int FROM public."GcafWork" WHERE state='READY') AS waiting,
 (SELECT coalesce(sum(cursor),0)::int FROM public."GcafWork") AS steps,
 (SELECT coalesce(sum(steps),0)::int FROM public."GcafWork") AS total,
 (SELECT count(*)::int FROM public."WorkspaceJobRun" WHERE status IN ('FAILED','MISSED')
   AND "startedAt">=(statement_timestamp() AT TIME ZONE 'UTC')-interval '24 hours') AS failures,
 (SELECT count(*)::int FROM public."AutomationJob" WHERE status='FAILED') AS blocked,
 (SELECT count(*)::int FROM public."GcafSchedule" WHERE status IN ('SUSPENDED','DEFERRED')) AS delayed,
 (SELECT count(*)::int FROM public."EnrollmentDraft" WHERE mode='TRIAL' AND state='SETUP') AS setup,
 (SELECT count(*)::int FROM platform.claims WHERE state IN ('PENDING','VERIFIED') AND expires>statement_timestamp()) AS pending,
 (SELECT count(*)::int FROM platform.unlinked)+(SELECT count(*)::int FROM platform.contracts WHERE NOT matched OR
    (status='paid' AND (NOT converted OR NOT current OR free))) AS drift;
CREATE VIEW platform.enrollment AS
 SELECT d.id,d.state,d.mode,d.created,d.answers->'profile'->>'name' AS name,
   (SELECT count(*)::int FROM jsonb_object_keys(d.answers)) AS completed
 FROM public."EnrollmentDraft" d WHERE d.state='SETUP';
CREATE VIEW platform.roster AS SELECT id,email,duty,active,revoked FROM platform.operator;
CREATE VIEW platform.activity AS SELECT seq,at,actor,action,target,reason FROM platform.event WHERE action NOT IN ('OPEN','LOGIN','DENIED');
CREATE VIEW platform.assigned AS SELECT id,purpose,expires,state,created FROM platform.ticket WHERE agent=platform.actor('{Director,Support}');
CREATE FUNCTION platform.expire_cases() RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH finished AS (UPDATE platform.ticket SET state='EXPIRED' WHERE state IN ('REQUESTED','APPROVED')
    AND expires<=clock_timestamp() RETURNING id)
 INSERT INTO platform.event(actor,action,target,reason) SELECT 'system','EXPIRED',id,'SUPPORT' FROM finished
$$;
CREATE FUNCTION platform.support(op text,reference text,why text) RETURNS text[]
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE who uuid:=platform.actor('{Director,Support}'); t platform.ticket; missing text[];
BEGIN
 PERFORM platform.expire_cases();
 IF op='REQUEST' AND why IN ('ACTIVATION','MISSING_FEATURE') THEN
   PERFORM FROM public."Business" WHERE id=reference FOR SHARE;
   IF NOT public.qp_workspace_open(reference) THEN RAISE EXCEPTION 'Unavailable'; END IF;
   INSERT INTO platform.ticket(business,agent,purpose,state,expires) VALUES(reference,who,why,'REQUESTED',clock_timestamp()+interval '24 hours') RETURNING * INTO t;
 ELSIF op IN ('CHECK','CLOSE') THEN
   SELECT * INTO STRICT t FROM platform.ticket WHERE id=reference::uuid AND agent=who
     AND state IN ('REQUESTED','APPROVED') AND expires>clock_timestamp() FOR UPDATE;
   IF op='CLOSE' THEN UPDATE platform.ticket SET state='CLOSED' WHERE id=t.id;
   ELSE
    PERFORM FROM public."AccessMember" m JOIN public."AccessIdentity" i ON i."userId"=m.subject
     JOIN public."User" u ON u.id=i."userId" JOIN public."Business" b ON b.id=m."businessId"
     JOIN public."Station" s ON s."businessId"=b.id AND s.id=t.site
     JOIN public."EnrollmentDraft" d ON d.business=b.id AND d.state='ACTIVE'
     JOIN public."EnrollmentClaim" c ON c.draft=d.id AND c.fingerprint=s."stationHash" AND c.state='BOUND'
     WHERE t.state='APPROVED' AND s.active AND s."registeredNumber" AND public.qp_subscription_seat(t.business,t.site,true)
       AND m.id=t.member AND m."businessId"=t.business AND m.revision=t.revision
       AND m.state='ACTIVE' AND m.role='OWNER' AND NOT i.platform AND u.active AND u.role IN ('ADMIN','OWNER')
       AND i."confirmedAt" IS NOT NULL AND i."verifiedEmail"=u.email AND i."verifiedAt" IS NOT NULL
       AND b."ownershipVerifiedAt" IS NOT NULL AND NOT EXISTS(SELECT FROM public."AccessAuthority" x
        WHERE x."memberId"=m.id AND x."expiresAt"<=clock_timestamp() AT TIME ZONE 'UTC') FOR SHARE;
    IF NOT FOUND OR NOT public.qp_workspace_open(t.business) OR t.expires<=clock_timestamp() THEN RAISE EXCEPTION 'Unavailable'; END IF;
    SELECT ARRAY(SELECT area FROM unnest(ARRAY['staff','payroll','billing','certificates']) area
     WHERE NOT public.qp_setup_ready(t.business,area)) INTO missing;
   END IF;
 ELSE RAISE EXCEPTION 'Unsupported'; END IF;
 INSERT INTO platform.event(actor,action,target,reason) VALUES(who,op,t.id,t.purpose);
 RETURN missing;
END $$;
CREATE FUNCTION platform.end_assignment() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 WITH ended AS (UPDATE platform.ticket SET state='REVOKED' WHERE agent=NEW.id AND state IN ('REQUESTED','APPROVED') RETURNING id)
 INSERT INTO platform.event(actor,action,target,reason) SELECT 'system','REVOKED',id,'OPERATOR_REVOKED' FROM ended;
 RETURN NEW;
END $$;
CREATE TRIGGER revoke_cases AFTER UPDATE OF active ON platform.operator
 FOR EACH ROW WHEN (OLD.active AND NOT NEW.active) EXECUTE FUNCTION platform.end_assignment();

CREATE FUNCTION platform.pin() RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 RETURN (SELECT "instanceId"::text FROM public."DataStore" WHERE id='business' AND EXISTS(
  SELECT FROM public."SubscriptionLegacy" WHERE business='quick-pass' AND entitlement='INTERNAL'));
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform FROM PUBLIC;
COMMIT;
