-- Production reconciliation: 2026-12-27
-- HTTP 404 resolved: two subsequent HTTP 200 responses.
-- Private participant feedback.
-- Automatic boost intentionally excluded.

BEGIN;

CREATE TYPE public.activity_feedback_sentiment
AS ENUM ('positive', 'neutral', 'negative');

CREATE TABLE public.activity_participant_outcomes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    activity_proposal_id uuid NOT NULL
        REFERENCES public.activity_proposals(id)
        ON DELETE CASCADE,
    participant_id uuid NOT NULL
        REFERENCES auth.users(id)
        ON DELETE CASCADE,
    activity_done boolean NOT NULL DEFAULT true,
    sentiment public.activity_feedback_sentiment NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (activity_proposal_id, participant_id)
);

CREATE INDEX idx_activity_outcomes_proposal
ON public.activity_participant_outcomes
(activity_proposal_id);

ALTER TABLE public.activity_participant_outcomes
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.activity_participant_outcomes
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.activity_participant_outcomes
TO authenticated;

GRANT INSERT (
    activity_proposal_id,
    participant_id,
    activity_done,
    sentiment
)
ON public.activity_participant_outcomes
TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
ON public.activity_participant_outcomes
TO service_role;

CREATE POLICY activity_outcomes_select_self
ON public.activity_participant_outcomes
FOR SELECT TO authenticated
USING (participant_id = auth.uid());

CREATE POLICY activity_outcomes_insert_self
ON public.activity_participant_outcomes
FOR INSERT TO authenticated
WITH CHECK (
    participant_id = auth.uid()
    AND EXISTS (
        SELECT 1
        FROM public.activity_proposals ap
        JOIN public.matches m ON m.id = ap.match_id
        JOIN public.conversations c
          ON c.id = ap.conversation_id
         AND c.match_id = m.id
        WHERE ap.id = activity_proposal_id
        AND auth.uid() IN (m.user_a, m.user_b)
        AND ap.status = 'accepted'
        AND ap.scheduled_at <= now()
    )
);

COMMIT;
