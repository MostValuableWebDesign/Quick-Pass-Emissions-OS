-- Private broker registers. Existing customers, credentials and projections are untouched.
BEGIN;
CREATE SCHEMA integration;
REVOKE ALL ON SCHEMA integration FROM PUBLIC;
CREATE TABLE integration.merchant (
 business text PRIMARY KEY REFERENCES public."SubscriptionAccount"(business),
 account text NOT NULL CHECK(account ~ '^acct_[[:alnum:]]+$'),
 customer text UNIQUE NOT NULL CHECK(customer ~ '^cus_[[:alnum:]]+$'),
 subscription text UNIQUE, schedule text,
 CHECK (business LIKE 'trial-%')
);
-- One in-flight provider mutation per business. Never discard an uncertain
-- operation merely because the browser timed out or the local quote expired.
CREATE TABLE integration.operation (
 business text PRIMARY KEY REFERENCES public."SubscriptionAccount"(business),
 intent uuid UNIQUE NOT NULL,
 session text UNIQUE,
 created timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY (business,intent) REFERENCES public."SubscriptionIntent"(business,id)
);
CREATE TABLE integration.mail (
 id uuid PRIMARY KEY, business text REFERENCES public."Business",
 purpose text NOT NULL CHECK(purpose IN ('VERIFY','RESET','INVITE','STAFF','ADMISSION','BILLING','DIGEST','CERTIFICATE','INVOICE','COLLECTION')),
 dedupe text NOT NULL UNIQUE, fingerprint text NOT NULL, envelope text NOT NULL,
 state text NOT NULL DEFAULT 'WAITING' CHECK(state IN ('WAITING','LEASED','RETRY','ACCEPTED','DELIVERED','BOUNCED','FAILED','BLOCKED')),
 attempts int NOT NULL DEFAULT 0, lease uuid, provider text UNIQUE,
 created timestamptz NOT NULL DEFAULT clock_timestamp(),
 due timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires timestamptz NOT NULL, updated timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (business IS DISTINCT FROM 'quick-pass'),
 CHECK (business IS NOT NULL OR purpose IN ('VERIFY','RESET','ADMISSION'))
);
CREATE INDEX mail_due ON integration.mail(due,id) WHERE state IN ('WAITING','RETRY','LEASED','ACCEPTED');
CREATE INDEX mail_business ON integration.mail(business,updated);
CREATE TABLE integration.attempt (
 id uuid PRIMARY KEY, message uuid NOT NULL REFERENCES integration.mail,
 outcome text NOT NULL, recorded timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE integration.signal (
 business text NOT NULL REFERENCES public."Business", channel text NOT NULL CHECK(channel IN ('STRIPE','EMAIL')),
 success timestamptz, observed timestamptz NOT NULL DEFAULT clock_timestamp(),
 problem text CHECK(problem IN ('RETRY','REVIEW','BLOCKED','FAILED','BOUNCED')),
 PRIMARY KEY(business,channel), CHECK(business <> 'quick-pass')
);
-- Broker connects under the migration owner in the isolated rehearsal.
-- No grant, even to platform personnel, on any underlying relation.
ALTER TABLE integration.merchant ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.operation ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.mail ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.attempt ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration.signal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA integration FROM PUBLIC;
CREATE VIEW integration.summary WITH (security_barrier=true) AS
 SELECT channel, count(*)::int AS connections, count(*) FILTER (WHERE problem IS NOT NULL)::int AS issues,
 count(*) FILTER (WHERE observed < now()-interval '24 hours')::int AS stale,
 max(success) AS latest FROM integration.signal GROUP BY channel;
COMMIT;
