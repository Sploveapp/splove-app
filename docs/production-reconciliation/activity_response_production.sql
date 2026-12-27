-- Production reconciliation: 2026-12-27
-- Acceptance verified on Safari, iPhone and database.
-- Legacy direct updates only.
-- Counter-proposals and legacy RPC hardening remain separate.

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';

REVOKE UPDATE ON TABLE public.activity_proposals
FROM PUBLIC, anon, authenticated;

REVOKE UPDATE (
    id, conversation_id, proposer_id, sport,
    time_slot, location, note, created_at,
    scheduled_at, outcome, status, responded_by,
    responded_at, match_id, expires_at,
    reminder_6h_sent, reminder_18h_sent,
    expired_notified, updated_at,
    meetup_confirmation, place, counter_of,
    supersedes_proposal_id
)
ON TABLE public.activity_proposals
FROM PUBLIC, anon, authenticated;

GRANT UPDATE (status, responded_at)
ON TABLE public.activity_proposals
TO authenticated;

CREATE FUNCTION public.splove_legacy_activity_response_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
    IF current_user = 'authenticated' THEN
        NEW.responded_by := auth.uid();
        NEW.responded_at := now();
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER splove_legacy_activity_response_guard
BEFORE UPDATE ON public.activity_proposals
FOR EACH ROW
EXECUTE FUNCTION public.splove_legacy_activity_response_guard();

CREATE POLICY splove_legacy_activity_response
ON public.activity_proposals
FOR UPDATE TO authenticated
USING (
    status IN ('pending', 'proposed')
    AND expires_at > now()
    AND EXISTS (
        SELECT 1
        FROM public.conversations c
        JOIN public.matches m ON m.id = c.match_id
        WHERE c.id = activity_proposals.conversation_id
        AND m.id = activity_proposals.match_id
        AND auth.uid() IN (m.user_a, m.user_b)
        AND activity_proposals.proposer_id
            IN (m.user_a, m.user_b)
        AND public.is_blocked_with(
            CASE WHEN m.user_a = auth.uid()
                 THEN m.user_b ELSE m.user_a END
        ) IS FALSE
    )
)
WITH CHECK (
    responded_by = auth.uid()
    AND (
        (proposer_id <> auth.uid()
         AND status IN ('accepted', 'declined'))
        OR
        (proposer_id = auth.uid()
         AND status = 'cancelled')
    )
);

COMMIT;
