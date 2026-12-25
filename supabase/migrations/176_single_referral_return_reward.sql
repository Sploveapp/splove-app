-- SPLove: one lifetime referral Return credit per Auth account, on the first
-- eligible completed registration. Existing credits and subscriptions untouched.
-- This migration must be tested before deployment. Uses 076, 155 and 170.
-- The client must reserve the invite during registration, then complete it after
-- the server has approved the required photos and saved the completion flags.

DO $$
BEGIN
  IF to_regclass('public.referral_conversions') IS NULL
     OR to_regprocedure('public.profile_is_ready_for_completion_flags(public.profiles)') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_trigger
       WHERE tgrelid = 'public.profiles'::regclass
         AND tgname = 'trg_profiles_protect_premium_columns'
         AND tgenabled IN ('O', 'A')
     )
     OR NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'profiles'
         AND column_name = 'undo_swipe_credits'
     ) THEN
    RAISE EXCEPTION 'Missing referral, premium lock or profile readiness prerequisite';
  END IF;
END $$;

-- Auth identity, not a removable photo, conversion or credit balance, is the
-- lifetime boundary. A deleted friend cannot reset the sponsor's reward.
CREATE TABLE public.referral_return_rewards (
  referrer_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('first_conversion', 'legacy_conversion'))
);
ALTER TABLE public.referral_return_rewards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.referral_return_rewards FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.referral_return_rewards TO service_role;

-- Conservatively count a historical conversion as a reward already granted.
-- This never adds, subtracts or expires any acquired entitlement.
INSERT INTO public.referral_return_rewards (referrer_id, recorded_at, source)
SELECT c.referrer_id, min(c.created_at), 'legacy_conversion'
FROM public.referral_conversions c
JOIN auth.users u ON u.id = c.referrer_id
GROUP BY c.referrer_id
ON CONFLICT (referrer_id) DO NOTHING;

-- One immutable attribution before the first completion. A row with no
-- referrer and closed_at set means the registration is no longer eligible for
-- a new attribution. Retain the row for the life of the Auth account.
CREATE TABLE public.referral_registration_claims (
  referee_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  referrer_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  referral_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  completed_at timestamptz,
  CHECK (referrer_id IS DISTINCT FROM referee_id)
);
ALTER TABLE public.referral_registration_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.referral_registration_claims FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.referral_registration_claims TO service_role;

-- Only new accounts may enter the new program. Existing accounts can invite.
INSERT INTO public.referral_registration_claims (referee_id, closed_at)
SELECT id, now() FROM auth.users
ON CONFLICT (referee_id) DO NOTHING;

-- Clients can no longer invent or change a code. Preserve all existing codes;
-- generate a unique, server-issued code when missing. The existing unique
-- index (076) protects against collisions.
CREATE OR REPLACE FUNCTION public.ensure_profile_referral_code()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NULLIF(btrim(OLD.referral_code), '') IS NOT NULL THEN
      NEW.referral_code := OLD.referral_code;
      RETURN NEW;
    END IF;
  END IF;
  NEW.referral_code := 'SPLOVE' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_profile_referral_code() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_profiles_ensure_referral_code ON public.profiles;
CREATE TRIGGER trg_profiles_ensure_referral_code
BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.ensure_profile_referral_code();

CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_referral_code
  ON public.profiles (upper(referral_code))
  WHERE referral_code IS NOT NULL AND btrim(referral_code) <> '';

UPDATE public.profiles SET referral_code = NULL
WHERE referral_code IS NULL OR btrim(referral_code) = '';

-- No direct client writes to the historical conversion ledger.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
ON public.referral_conversions FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.referral_close_registration()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  IF NEW.profile_completed IS TRUE
     OR NEW.onboarding_completed IS TRUE
     OR NEW.onboarding_done IS TRUE THEN
    IF EXISTS (SELECT 1 FROM auth.users WHERE id = NEW.id) THEN
      INSERT INTO public.referral_registration_claims (referee_id, closed_at)
      VALUES (NEW.id, now())
      ON CONFLICT (referee_id) DO UPDATE SET closed_at = EXCLUDED.closed_at
      WHERE referral_registration_claims.closed_at IS NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.referral_close_registration() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_referral_close_registration ON public.profiles;
CREATE TRIGGER trg_referral_close_registration
AFTER INSERT OR UPDATE OF profile_completed, onboarding_completed, onboarding_done
ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.referral_close_registration();

CREATE OR REPLACE FUNCTION public.referral_profile_eligible(p_row public.profiles)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, public, auth
AS $$
 SELECT p_row.profile_completed IS TRUE
    AND p_row.onboarding_completed IS TRUE
    AND p_row.onboarding_done IS TRUE
    AND p_row.accepted_terms_at IS NOT NULL
    AND p_row.accepted_privacy_at IS NOT NULL
    AND COALESCE(p_row.is_active, true)
    AND NOT COALESCE(p_row.is_banned, false)
    AND public.profile_is_ready_for_completion_flags(p_row)
    AND EXISTS (
      SELECT 1 FROM auth.users u WHERE u.id = p_row.id
        AND u.confirmed_at IS NOT NULL AND NOT COALESCE((to_jsonb(u)->>'is_anonymous')::boolean, false)
        AND (u.banned_until IS NULL OR u.banned_until <= now())
    )
$$;
REVOKE ALL ON FUNCTION public.referral_profile_eligible(public.profiles) FROM PUBLIC, anon, authenticated;

-- Former reward-granting RPC is now only the reservation step. Neither it nor
-- the completion RPC may grant any legacy Boost, Plus, rewind or second chance.
CREATE OR REPLACE FUNCTION public.claim_referral_invite(p_code text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_code text := upper(btrim(COALESCE(p_code, '')));
  v_own public.profiles%ROWTYPE;
  v_sponsor public.profiles%ROWTYPE;
  v_claim public.referral_registration_claims%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'auth_required');
  END IF;
  IF v_code !~ '^[A-Z0-9]{4,64}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_code');
  END IF;
  -- Same row lock as the registration UPDATE, so reservation cannot race past
  -- a completed registration. No writes on the sponsor at this stage.
  SELECT * INTO v_own FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'profile_missing');
  END IF;
  IF NOT EXISTS (
     SELECT 1 FROM auth.users u WHERE u.id = v_uid AND u.confirmed_at IS NOT NULL
       AND NOT COALESCE((to_jsonb(u)->>'is_anonymous')::boolean, false)
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'account_unconfirmed');
  END IF;
  SELECT * INTO v_claim FROM public.referral_registration_claims WHERE referee_id = v_uid;
  IF FOUND THEN
    IF v_claim.referrer_id IS NOT NULL AND v_claim.referral_code = v_code THEN
      RETURN jsonb_build_object('ok', true, 'already_reserved', true);
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'registration_closed');
  END IF;
  IF v_own.profile_completed IS TRUE OR v_own.onboarding_completed IS TRUE
     OR v_own.onboarding_done IS TRUE OR v_own.referred_by_user_id IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.referral_conversions WHERE referee_id = v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'registration_closed');
  END IF;
  SELECT * INTO v_sponsor FROM public.profiles WHERE upper(referral_code) = v_code;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF v_sponsor.id = v_uid THEN
    RETURN jsonb_build_object('ok', false, 'error', 'self_referral');
  END IF;
  IF public.referral_profile_eligible(v_sponsor) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'referrer_ineligible');
  END IF;
  INSERT INTO public.referral_registration_claims (referee_id, referrer_id, referral_code)
  VALUES (v_uid, v_sponsor.id, v_code);
  RETURN jsonb_build_object('ok', true, 'reserved', true);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_referral_invite(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_referral_invite(text) TO authenticated;

-- Complete only a pre-existing claim, after a real validated registration.
-- The legacy code argument is retained for compatibility; it cannot change the
-- sponsor. A NULL argument resumes a persisted reservation on another device.
CREATE OR REPLACE FUNCTION public.complete_referral(p_user_id uuid, p_referral_code text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_claim public.referral_registration_claims%ROWTYPE;
  v_own public.profiles%ROWTYPE;
  v_sponsor public.profiles%ROWTYPE;
  v_conv_id uuid;
  v_rewarded boolean := false;
BEGIN
  IF v_uid IS NULL OR p_user_id IS DISTINCT FROM v_uid THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO v_claim FROM public.referral_registration_claims WHERE referee_id = v_uid;
  IF NOT FOUND OR v_claim.referrer_id IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'no_referral', true);
  END IF;
  IF NULLIF(btrim(COALESCE(p_referral_code, '')), '') IS NOT NULL
     AND upper(btrim(p_referral_code)) IS DISTINCT FROM v_claim.referral_code THEN
    RETURN jsonb_build_object('ok', false, 'error', 'code_mismatch');
  END IF;
  IF v_claim.referrer_id = v_uid THEN
    RETURN jsonb_build_object('ok', false, 'error', 'self_referral');
  END IF;

  -- Lock profiles in deterministic order for concurrent referrals/credit use.
  PERFORM 1 FROM public.profiles
    WHERE id IN (v_uid, v_claim.referrer_id) ORDER BY id FOR UPDATE;
  SELECT * INTO v_claim FROM public.referral_registration_claims
    WHERE referee_id = v_uid FOR UPDATE;
  IF NOT FOUND OR v_claim.referrer_id IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'no_referral', true);
  END IF;
  IF v_claim.completed_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'already_completed', true);
  END IF;
  SELECT * INTO v_own FROM public.profiles WHERE id = v_uid;
  SELECT * INTO v_sponsor FROM public.profiles WHERE id = v_claim.referrer_id;
  IF v_claim.closed_at IS NULL OR public.referral_profile_eligible(v_own) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'profile_not_ready');
  END IF;
  IF public.referral_profile_eligible(v_sponsor) IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'referrer_ineligible');
  END IF;
  IF v_own.referred_by_user_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_referred');
  END IF;

  INSERT INTO public.referral_conversions (referrer_id, referee_id, referral_code)
  VALUES (v_sponsor.id, v_uid, v_claim.referral_code)
  ON CONFLICT (referee_id) DO NOTHING RETURNING id INTO v_conv_id;
  IF v_conv_id IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'already_completed', true);
  END IF;

  UPDATE public.profiles SET referred_by_user_id = v_sponsor.id WHERE id = v_uid;
  UPDATE public.referral_registration_claims SET completed_at = now() WHERE referee_id = v_uid;

  INSERT INTO public.referral_return_rewards (referrer_id, source)
  VALUES (v_sponsor.id, 'first_conversion')
  ON CONFLICT (referrer_id) DO NOTHING;
  v_rewarded := FOUND;
  IF v_rewarded THEN
    UPDATE public.profiles SET undo_swipe_credits = COALESCE(undo_swipe_credits, 0) + 1
    WHERE id = v_sponsor.id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'reward_granted', v_rewarded);
END;
$$;

REVOKE ALL ON FUNCTION public.complete_referral(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_referral(uuid, text) TO authenticated;

-- The client needs no other users' rows, and no phantom referral_codes or
-- referrals tables. This returns the lifetime reward state even after use.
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
    'reward_received', EXISTS (SELECT 1 FROM public.referral_return_rewards WHERE referrer_id = v_uid)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_my_referral_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_referral_status() TO authenticated;

COMMENT ON FUNCTION public.claim_referral_invite(text) IS
  'Reserve a new registration before completion; no monetary or premium reward.';
COMMENT ON FUNCTION public.complete_referral(uuid, text) IS
  'First qualified conversion: exactly one lifetime Return credit for the sponsor. No Plus, Boost or referee reward.';
