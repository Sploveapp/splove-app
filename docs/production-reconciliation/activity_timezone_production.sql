-- Production reconciliation: 2026-12-27
-- Server timezone UTC.
-- One test proposal existed at deployment.
-- No other upcoming appointments.
-- Safari and iPhone verified at 18:00 Europe/Paris.
-- Historical record: do not replay automatically.

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
SET LOCAL TIME ZONE 'UTC';

LOCK TABLE public.activity_proposals
IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.activity_proposals
        WHERE id <> 'fe25730d-8afe-4aad-bebb-47259da55fe6'
    ) THEN
        RAISE EXCEPTION 'Autres propositions détectées';
    END IF;
END;
$$;

ALTER TABLE public.activity_proposals
ALTER COLUMN scheduled_at
TYPE timestamptz
USING scheduled_at AT TIME ZONE 'UTC';

COMMIT;
