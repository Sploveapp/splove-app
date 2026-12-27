-- Production: 2026-12-27
-- Existing data: zero membership anomalies.
-- Six authenticated policy predicate tests passed.
-- Membership protection only; not full migration 182.

BEGIN;

CREATE POLICY splove_messages_membership_guard
ON public.messages
AS RESTRICTIVE
FOR INSERT TO authenticated
WITH CHECK (
  sender_id = auth.uid()
  AND EXISTS (
    SELECT 1
    FROM public.conversations c
    JOIN public.matches m ON m.id = c.match_id
    WHERE c.id = messages.conversation_id
      AND auth.uid() IN (m.user_a, m.user_b)
  )
);

CREATE POLICY splove_activity_membership_guard
ON public.activity_proposals
AS RESTRICTIVE
FOR INSERT TO authenticated
WITH CHECK (
  proposer_id = auth.uid()
  AND EXISTS (
    SELECT 1
    FROM public.conversations c
    JOIN public.matches m ON m.id = c.match_id
    WHERE c.id = activity_proposals.conversation_id
      AND auth.uid() IN (m.user_a, m.user_b)
  )
);

COMMIT;
