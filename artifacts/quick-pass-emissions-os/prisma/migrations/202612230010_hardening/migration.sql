-- Additive control-plane state only. No accounts, privileges or customer rows are provisioned.
BEGIN;
CREATE TABLE platform.passkey (
 id text PRIMARY KEY, subject uuid NOT NULL REFERENCES platform.operator,
 epoch integer NOT NULL, public_key bytea NOT NULL, counter bigint NOT NULL CHECK(counter>=0),
 created timestamptz NOT NULL DEFAULT clock_timestamp(), revoked timestamptz
);
CREATE UNIQUE INDEX active_operator_key ON platform.passkey(subject) WHERE revoked IS NULL;
CREATE TABLE platform.challenge (
 digest text PRIMARY KEY, subject uuid NOT NULL REFERENCES platform.operator, epoch integer NOT NULL,
 purpose text NOT NULL CHECK(purpose IN ('ENROLL','LOGIN')), challenge text UNIQUE NOT NULL,
 binding text, origin text NOT NULL, expires timestamptz NOT NULL, used timestamptz,
 CHECK((purpose='ENROLL')=(binding IS NOT NULL))
);
CREATE INDEX challenge_subject ON platform.challenge(subject,expires) WHERE used IS NULL;
CREATE TABLE platform.alert (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), observed timestamptz NOT NULL DEFAULT clock_timestamp(),
 signal text NOT NULL, state text NOT NULL CHECK(state IN ('REVIEW','UNKNOWN','CLEAR')),
 UNIQUE(signal,observed)
);
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON platform.alert FOR EACH ROW EXECUTE FUNCTION public.subscription_immutable();
CREATE INDEX recent_security ON platform.event(at) WHERE action='DENIED';
CREATE VIEW platform.conditions WITH (security_barrier=true) AS
 WITH sample AS (SELECT * FROM platform.observation ORDER BY observed DESC LIMIT 1),
 status AS (SELECT s.*, o.app,o.db,o.lag,o.cpu,o.mail,o.storage,o.observed,
 (SELECT storage FROM platform.observation WHERE observed BETWEEN o.observed-interval '25 hours' AND o.observed-interval '24 hours' ORDER BY observed DESC LIMIT 1) prior,
 (SELECT count(*) FROM platform.event WHERE action='DENIED' AND at>now()-interval '5 minutes') denials,
 (SELECT count(*) FROM integration.signal WHERE problem IS NOT NULL) problems,
 (SELECT count(*) FROM integration.mail WHERE state IN ('WAITING','LEASED','RETRY','ACCEPTED') AND due<now()-interval '5 minutes') overdue
 FROM platform.signals s LEFT JOIN sample o ON true)
 SELECT signal, CASE WHEN bad THEN 'REVIEW' WHEN bad IS NULL THEN 'UNKNOWN' ELSE 'CLEAR' END AS state
 FROM status CROSS JOIN LATERAL (VALUES
 ('Collector',observed IS NULL OR observed<now()-interval '5 minutes'),
 ('Availability',NOT app OR NOT db),
 ('Worker delay',lag>60 OR overdue>0),
 ('Provider and imports',issues>0 OR uncertain>0 OR delayed>0 OR problems>0),
 ('Delivery',mail>0 OR failures>0 OR blocked>0),
 ('Reconciliation',drift>0 OR backlog>=50),
 ('Access denials',denials>=5),
 ('Storage growth',storage>prior*1.25),
 ('Processor load',cpu>=85)
 ) test(signal,bad);
-- Record transitions, never caller-provided customer identifiers or provider messages.
CREATE FUNCTION platform.sample_alerts() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(235810);
 INSERT INTO platform.alert(signal,state)
 SELECT c.signal,c.state FROM platform.conditions c
 WHERE c.state IS DISTINCT FROM (SELECT a.state FROM platform.alert a WHERE a.signal=c.signal ORDER BY observed DESC LIMIT 1);
END $$;
REVOKE ALL ON FUNCTION platform.sample_alerts() FROM PUBLIC;
REVOKE ALL ON platform.passkey,platform.challenge,platform.alert,platform.conditions FROM PUBLIC;
COMMIT;
