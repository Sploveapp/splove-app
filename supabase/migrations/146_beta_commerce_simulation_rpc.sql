-- Bêta publique : persistance Supabase des activations simulées (hors StoreKit).
-- Coup franc, Boost, Priorité et pack SPLove+ écrivent la même source de vérité
-- que la prod (profiles, feature_activations, discover_user_has_splove_plus).
--
-- Production App Store : remplacer splove_beta_commerce_enabled() par « SELECT false »
-- ou révoquer EXECUTE sur ces RPC (cf. migration 130).

-- ---------------------------------------------------------------------------
-- 1. Garde-fou serveur (true en bêta ; false en prod App Store)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_beta_commerce_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT true;
$$;

COMMENT ON FUNCTION public.splove_beta_commerce_enabled() IS
  'true = simulations d''achat autorisées côté serveur. Mettre false avant release App Store payante.';

-- ---------------------------------------------------------------------------
-- 2. Activation unitaire simulée (Coup franc, Boost, Priorité, Mode discret)
--    Retour (undo_swipe) : non géré ici — flux local Discover inchangé.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_beta_simulate_feature_activation(
  p_feature_type text,
  p_duration_minutes int DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_exp timestamptz;
  v_bal int;
  v_expected_minutes int;
  v_second_chance int;
BEGIN
  IF NOT public.splove_beta_commerce_enabled() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'production_blocked');
  END IF;

  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'auth');
  END IF;

  IF p_feature_type IS NULL OR p_feature_type NOT IN (
    'boost_visibility', 'ghost_mode', 'priority_meet', 'second_chance'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unknown_feature');
  END IF;

  v_expected_minutes := CASE p_feature_type
    WHEN 'boost_visibility' THEN 30
    WHEN 'ghost_mode' THEN 24 * 60
    WHEN 'priority_meet' THEN 24 * 60
    ELSE NULL
  END;

  IF v_expected_minutes IS NOT NULL THEN
    IF p_duration_minutes IS NOT NULL AND p_duration_minutes != v_expected_minutes THEN
      RETURN jsonb_build_object('ok', false, 'error', 'bad_duration');
    END IF;
  ELSIF p_duration_minutes IS NOT NULL AND p_duration_minutes != 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'bad_duration');
  END IF;

  SELECT COALESCE(quantity, 0) INTO v_bal
  FROM public.user_credits
  WHERE user_id = v_uid AND credit_type = p_feature_type;

  INSERT INTO public.credit_ledger (
    user_id, credit_type, quantity_delta, balance_after, reason, purchase_id, metadata
  ) VALUES (
    v_uid,
    p_feature_type,
    0,
    COALESCE(v_bal, 0),
    'beta_activation',
    NULL,
    jsonb_build_object('feature_type', p_feature_type, 'simulated', true)
  );

  CASE p_feature_type
    WHEN 'boost_visibility', 'priority_meet' THEN
      v_exp := now() + (v_expected_minutes * interval '1 minute');
      INSERT INTO public.feature_activations (user_id, feature_type, starts_at, ends_at, status)
      VALUES (v_uid, p_feature_type, now(), v_exp, 'active');

    WHEN 'ghost_mode' THEN
      RETURN public.splove_set_ghost_mode(true, COALESCE(p_duration_minutes, v_expected_minutes));

    WHEN 'second_chance' THEN
      UPDATE public.profiles
      SET second_chance_credits = COALESCE(second_chance_credits, 0) + 1
      WHERE id = v_uid
      RETURNING second_chance_credits INTO v_second_chance;

      RETURN jsonb_build_object(
        'ok', true,
        'feature_type', p_feature_type,
        'second_chance_credits', COALESCE(v_second_chance, 0)
      );

    ELSE
      RETURN jsonb_build_object('ok', false, 'error', 'unsupported');
  END CASE;

  RETURN jsonb_build_object(
    'ok', true,
    'feature_type', p_feature_type,
    'expires_at', v_exp
  );
END;
$$;

COMMENT ON FUNCTION public.splove_beta_simulate_feature_activation(text, int) IS
  'Bêta : simulation persistante (feature_activations / second_chance_credits). Bloqué si splove_beta_commerce_enabled=false.';

REVOKE ALL ON FUNCTION public.splove_beta_simulate_feature_activation(text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.splove_beta_simulate_feature_activation(text, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_beta_simulate_feature_activation(text, int) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Pack SPLove+ simulé — même signal que parrainage (discover_user_has_splove_plus)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_beta_simulate_splove_plus_pack()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NOT public.splove_beta_commerce_enabled() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'production_blocked');
  END IF;

  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'auth');
  END IF;

  UPDATE public.profiles
  SET beta_splove_plus_unlocked = true
  WHERE id = v_uid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'profile_not_found');
  END IF;

  RETURN jsonb_build_object('ok', true, 'splove_plus', true);
END;
$$;

COMMENT ON FUNCTION public.splove_beta_simulate_splove_plus_pack() IS
  'Bêta : active SPLove+ via profiles.beta_splove_plus_unlocked (user_has_feature / get_coup_franc_access).';

REVOKE ALL ON FUNCTION public.splove_beta_simulate_splove_plus_pack() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.splove_beta_simulate_splove_plus_pack() TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_beta_simulate_splove_plus_pack() TO service_role;
