-- Additive registers only. No enrollment, paid access or processor initialization.
BEGIN;
CREATE UNIQUE INDEX subscription_draft_business ON public."EnrollmentDraft"(id,business);
-- Positive authorization for the original business only. No payer.
CREATE TABLE "SubscriptionLegacy" (
 business text PRIMARY KEY REFERENCES public."Business"(id) CHECK(business='quick-pass'),
 entitlement text NOT NULL CHECK(entitlement='INTERNAL')
);


-- A zero stamp uses wall time. Only tests may freeze a per-account clock.
CREATE TABLE "SubscriptionAccount" (
 business text PRIMARY KEY REFERENCES public."Business"(id) CHECK(business LIKE 'trial-%'),
 draft uuid UNIQUE NOT NULL REFERENCES public."EnrollmentDraft"(id),
 customer text UNIQUE NOT NULL CHECK(customer LIKE 'cus_fixture_%'),
 original_trial bigint NOT NULL, stamp bigint NOT NULL, deadline bigint NOT NULL,
 promo int NOT NULL CHECK(promo BETWEEN 0 AND 90), catalog jsonb NOT NULL,
 projection jsonb NOT NULL, sub text UNIQUE, UNIQUE(business,customer), FOREIGN KEY(draft,business) REFERENCES public."EnrollmentDraft"(id,business)
);
CREATE TABLE "SubscriptionIntent" (
 id uuid PRIMARY KEY, created timestamptz NOT NULL DEFAULT clock_timestamp(), business text NOT NULL REFERENCES "SubscriptionAccount",
 actor text NOT NULL, revision integer NOT NULL,
 FOREIGN KEY(actor,business) REFERENCES public."AccessMember"(id,"businessId"),
 session_hash text NOT NULL, nonce text NOT NULL, request uuid NOT NULL, base int NOT NULL,
 action jsonb NOT NULL, quote jsonb NOT NULL, expires bigint NOT NULL,
 status text NOT NULL CHECK(status IN ('OPEN','COMPLETE','EXPIRED','DECLINED')),
 UNIQUE(business,request), UNIQUE(business,id)
);
CREATE UNIQUE INDEX subscription_one_open ON "SubscriptionIntent"(business) WHERE status='OPEN';
CREATE TABLE "SubscriptionPortal" (
 digest text PRIMARY KEY, business text NOT NULL REFERENCES "SubscriptionAccount",
 actor text NOT NULL, revision int NOT NULL, session_hash text NOT NULL,
 FOREIGN KEY(actor,business) REFERENCES public."AccessMember"(id,"businessId"),
 valid_until timestamptz NOT NULL, used timestamptz
);

-- Fake processor. Only provider fixtures write these tables. One current
-- subscription and one settlement per invoice, independently of event IDs.
CREATE TABLE "SubscriptionRemote" (
 customer text PRIMARY KEY REFERENCES "SubscriptionAccount"(customer),
 sub text UNIQUE, snapshot jsonb NOT NULL,
 method text NOT NULL DEFAULT 'ready' CHECK(method IN ('ready','decline'))
);
CREATE TABLE "SubscriptionResult" (
 customer text REFERENCES "SubscriptionRemote", operation text NOT NULL,
 amount int NOT NULL CHECK(amount>=0), snapshot jsonb NOT NULL, PRIMARY KEY(customer,operation)
);
CREATE UNIQUE INDEX one_provider_revision ON "SubscriptionResult"(customer,((snapshot->>'revision')::int));
CREATE TABLE "SubscriptionCharge" (
 invoice text PRIMARY KEY, customer text NOT NULL, operation text NOT NULL,
 amount int NOT NULL CHECK(amount>0), currency text NOT NULL CHECK(currency='usd'),
 UNIQUE(customer,operation), FOREIGN KEY(customer,operation) REFERENCES "SubscriptionResult"
);

CREATE TABLE "SubscriptionInbox" (
 event text PRIMARY KEY, digest text NOT NULL, customer text NOT NULL REFERENCES "SubscriptionAccount"(customer),
 received timestamptz NOT NULL DEFAULT clock_timestamp(), handled timestamptz
);
CREATE TABLE "SubscriptionHistory" (
 business text REFERENCES "SubscriptionAccount", revision integer NOT NULL,
 recorded timestamptz NOT NULL DEFAULT clock_timestamp(),
 state jsonb NOT NULL, PRIMARY KEY(business,revision)
);
-- This register records precisely which stations the real Phase 6 expiry
-- sweep pauses. Never revive a manually disabled station from quantity alone.
CREATE TABLE "SubscriptionPause" (
 business text REFERENCES "SubscriptionAccount", site text NOT NULL, PRIMARY KEY (business,site),
 FOREIGN KEY(site,business) REFERENCES public."Station"(id,"businessId")
);
-- Record actual transitions at commit only when the Phase 6 service also
-- wrote its EXPIRED audit event in the same transaction. A clock advance
-- alone must never mark a station as safe to reactivate.
CREATE FUNCTION subscription_capture_sweep() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO public."SubscriptionPause"(business,site)
 SELECT a.business,NEW.id FROM public."SubscriptionAccount" a
 WHERE a.business=NEW."businessId" AND EXISTS (
    SELECT FROM public."EnrollmentEvent" e WHERE e.draft=a.draft
      AND e.action='EXPIRED' AND e.xmin=pg_current_xact_id()::xid
 ) ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER billing_capture_sweep AFTER UPDATE ON public."Station"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.active AND NOT NEW.active)
 EXECUTE FUNCTION public.subscription_capture_sweep();
CREATE FUNCTION subscription_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Append only'; END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['SubscriptionLegacy','SubscriptionAccount','SubscriptionIntent','SubscriptionRemote','SubscriptionCharge','SubscriptionResult','SubscriptionInbox','SubscriptionPortal','SubscriptionHistory','SubscriptionPause'] LOOP
   EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['SubscriptionLegacy','SubscriptionResult','SubscriptionCharge','SubscriptionHistory'] LOOP
   EXECUTE format('CREATE TRIGGER frozen BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.subscription_immutable()',t);
 END LOOP;
END $$;
CREATE INDEX subscription_due ON "SubscriptionAccount"(deadline);
CREATE INDEX subscription_inbox_pending ON "SubscriptionInbox"(received) WHERE handled IS NULL;
CREATE INDEX subscription_history_lookup ON "SubscriptionHistory"(business, recorded);
CREATE FUNCTION public.qp_subscription_seat(b text,s text,manual boolean) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM public."SubscriptionLegacy" WHERE business=b)
 OR (NOT EXISTS(SELECT FROM public."SubscriptionAccount" a WHERE a.business=b)
   AND NOT (EXISTS(SELECT FROM public."EnrollmentDraft" d WHERE d.business=b AND d.mode='TRIAL')
     AND EXISTS(SELECT FROM pg_policies WHERE schemaname='public' AND tablename='Station' AND policyname='subscription_station')))
 OR EXISTS(SELECT FROM public."SubscriptionAccount" a WHERE a.business=b AND (CASE WHEN a.stamp=0 THEN floor(extract(epoch FROM clock_timestamp())*1000)::bigint ELSE a.stamp END)<a.deadline
    AND a.projection->'current'->'sites' ? s
    AND (manual OR a.projection->>'status' IN ('paid','ending') AND NOT coalesce((a.projection->>'free')::boolean,false)
    AND (a.catalog->'plans'->(a.projection->'current'->>'tier')->>'advanced')::boolean))
$$;
REVOKE ALL ON FUNCTION public.qp_subscription_seat(text,text,boolean) FROM PUBLIC;
-- Narrow capability probe for the existing non-login operation roles.
CREATE FUNCTION public.qp_subscription_access(b text,s text,area text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT public.qp_subscription_seat(b,s,area<>'provider')
 AND NOT EXISTS(SELECT FROM public."SubscriptionAccount" a WHERE a.business=b
 AND CASE area
 WHEN 'performance' THEN NOT coalesce((a.catalog->'plans'->(a.projection->'current'->>'tier')->>'advanced')::boolean,false)
 WHEN 'rollup' THEN NOT coalesce((a.catalog->'plans'->(a.projection->'current'->>'tier')->>'consolidated')::boolean,false)
 WHEN 'seat' THEN false WHEN 'provider' THEN false
 ELSE NOT (a.catalog->'plans'->(a.projection->'current'->>'tier')->'features' ? area) END)
$$;
REVOKE ALL ON FUNCTION public.qp_subscription_access(text,text,text) FROM PUBLIC;
COMMIT;
