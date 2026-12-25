-- SPLove: one lifetime Return credit as a sponsor (176) AND one as a referee.
-- Preserve the installed sponsor ledger, all entitlements and existing credits.
-- Run in a single transaction. No historic grant for pre-176 registrations.
DO $$
BEGIN
  IF to_regclass('public.referral_return_rewards') IS NULL
     OR to_regclass('public.referral_registration_claims') IS NULL
     OR to_regprocedure('public.complete_referral(uuid,text)') IS NULL
     OR to_regprocedure('public.referral_profile_eligible(public.profiles)') IS NULL THEN
    RAISE EXCEPTION 'Missing migration 176 prerequisite';
  END IF;
END $$;

-- Serialize conversion completion and the backfill while installing the trigger.
-- Plain profile reads remain possible; writes wait until this transaction ends.
LOCK TABLE public.profiles IN EXCLUSIVE MODE;

CREATE TABLE public.referral_referee_return_rewards (
  referee_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('qualified_conversion', 'migration_176_conversion'))
);
ALTER TABLE public.referral_referee_return_rewards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.referral_referee_return_rewards FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.referral_referee_return_rewards TO service_role;

-- 176 recorded completion only AFTER the server had validated both profiles,
-- inserted the conversion and linked the referee. The client cannot write this
-- ledger. An AFTER transition trigger adds the welcome credit atomically in
-- the same transaction, without changing the existing sponsor award logic.
CREATE OR REPLACE FUNCTION public.referral_award_referee_return()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  IF NEW.closed_at IS NULL OR NEW.referrer_id IS NULL OR NEW.referral_code IS NULL
    OR NEW.referrer_id = NEW.referee_id
    OR NOT EXISTS (
      SELECT 1
      FROM public.referral_conversions c
      JOIN public.profiles p ON p.id = c.referee_id
      JOIN public.profiles s ON s.id = c.referrer_id
      WHERE c.referee_id = NEW.referee_id AND c.referrer_id = NEW.referrer_id
        AND c.referral_code = NEW.referral_code
        AND p.referred_by_user_id = NEW.referrer_id
        AND public.referral_profile_eligible(p) IS TRUE
        AND public.referral_profile_eligible(s) IS TRUE
    ) THEN
    RAISE EXCEPTION 'Referee reward requires a qualified completed reservation';
  END IF;

  INSERT INTO public.referral_referee_return_rewards (referee_id, source)
  VALUES (NEW.referee_id, 'qualified_conversion')
  ON CONFLICT (referee_id) DO NOTHING;
  IF FOUND THEN
    UPDATE public.profiles SET undo_swipe_credits = COALESCE(undo_swipe_credits, 0) + 1
    WHERE id = NEW.referee_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Referee reward profile missing'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.referral_award_referee_return() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_referral_award_referee_return
AFTER UPDATE OF completed_at ON public.referral_registration_claims
FOR EACH ROW
WHEN (OLD.completed_at IS NULL AND NEW.completed_at IS NOT NULL)
EXECUTE FUNCTION public.referral_award_referee_return();

-- Only already-qualified 176 conversions have this completed reservation.
-- Credit those referees once (including any local test already completed).
-- Pre-176 historical conversions have no completed reservation and are excluded.
-- Do not revoke an earned reward because a profile is subsequently edited.
WITH granted AS (
  INSERT INTO public.referral_referee_return_rewards (referee_id, source)
  SELECT q.referee_id, 'migration_176_conversion'
  FROM public.referral_registration_claims q
  JOIN public.referral_conversions c ON c.referee_id = q.referee_id AND c.referrer_id = q.referrer_id
    AND c.referral_code = q.referral_code
  JOIN public.profiles p ON p.id = q.referee_id AND p.referred_by_user_id = q.referrer_id
  JOIN auth.users u ON u.id = q.referee_id
  WHERE q.closed_at IS NOT NULL AND q.completed_at IS NOT NULL
    AND q.referrer_id IS NOT NULL AND q.referrer_id <> q.referee_id
  ON CONFLICT (referee_id) DO NOTHING
  RETURNING referee_id
)
UPDATE public.profiles p
SET undo_swipe_credits = COALESCE(p.undo_swipe_credits, 0) + 1
FROM granted g WHERE p.id = g.referee_id;

-- Keep reward_received as the sponsor status for compatibility with 176 clients.
-- Add an independent lifetime flag for the welcome reward (even after spending it).
CREATE OR REPLACE FUNCTION public.get_my_referral_status()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'auth_required');
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'profile_missing');
  END IF;
  RETURN jsonb_build_object(
    'ok', true,
    'code', CASE WHEN public.referral_profile_eligible(v_profile) IS TRUE
                 THEN v_profile.referral_code ELSE NULL END,
    'successful_referrals', (SELECT count(*) FROM public.referral_conversions WHERE referrer_id = v_uid),
    'reward_received', EXISTS (SELECT 1 FROM public.referral_return_rewards WHERE referrer_id = v_uid),
    'referee_reward_received', EXISTS (SELECT 1 FROM public.referral_referee_return_rewards WHERE referee_id = v_uid)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_my_referral_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_referral_status() TO authenticated;

COMMENT ON FUNCTION public.complete_referral(uuid, text) IS
  'Qualified conversion: one lifetime Return as sponsor (176) and one lifetime Return as referee via the completion trigger (177).';
COMMENT ON TABLE public.referral_referee_return_rewards IS
  'Independent, lifetime welcome reward ledger. Deleting a sponsor or spending credits cannot reset a referee reward.';
