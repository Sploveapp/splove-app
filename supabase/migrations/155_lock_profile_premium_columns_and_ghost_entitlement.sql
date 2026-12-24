-- Verrou des champs SPLove+ / parrainage et droit requis pour activer le Mode discret.
-- N'efface aucun profil, abonnement, crédit, entitlement ni activation.
-- Ne remplace pas user_has_feature, le fil Move, Destination, Retour, Play ni Coup franc.
--
-- Un UPDATE direct (rôle authenticated ou anon) ne peut pas changer ces champs.
-- Une fonction SECURITY DEFINER (parrainage, crédits, SQL postgres / service_role)
-- s'exécute sous un autre current_user et reste autorisée.
-- Les colonnes absentes du schéma sont ignorées.

CREATE OR REPLACE FUNCTION public.protect_profile_premium_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb;
  v_key text;
  v_locked text[] := ARRAY[
    'beta_splove_plus_unlocked',
    'referral_plus_until',
    'referred_by_user_id',
    'boost_credits',
    'rewind_credits',
    'undo_swipe_credits',
    'second_chance_credits'
  ];
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_old := to_jsonb(OLD);
    FOREACH v_key IN ARRAY v_locked LOOP
      IF v_old ? v_key THEN
        v_new := jsonb_set(v_new, ARRAY[v_key], COALESCE(v_old -> v_key, 'null'::jsonb), true);
      END IF;
    END LOOP;
    RETURN jsonb_populate_record(NEW, v_new);
  END IF;

  FOREACH v_key IN ARRAY v_locked LOOP
    IF v_new ? v_key THEN
      v_new := jsonb_set(
        v_new,
        ARRAY[v_key],
        CASE v_key
          WHEN 'beta_splove_plus_unlocked' THEN 'false'::jsonb
          WHEN 'referral_plus_until' THEN 'null'::jsonb
          WHEN 'referred_by_user_id' THEN 'null'::jsonb
          ELSE '0'::jsonb
        END,
        true
      );
    END IF;
  END LOOP;

  RETURN jsonb_populate_record(NEW, v_new);
END;
$$;

COMMENT ON FUNCTION public.protect_profile_premium_columns() IS
  'Bloque l''écriture client des champs SPLove+, parrainage et crédits de profil. Le serveur (current_user hors authenticated/anon) reste libre.';

REVOKE ALL ON FUNCTION public.protect_profile_premium_columns() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.protect_profile_premium_columns() FROM anon;
REVOKE ALL ON FUNCTION public.protect_profile_premium_columns() FROM authenticated;

DROP TRIGGER IF EXISTS trg_profiles_protect_premium_columns ON public.profiles;
CREATE TRIGGER trg_profiles_protect_premium_columns
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profile_premium_columns();

-- Mode discret : activation seulement avec SPLove+ (abonnement, bêta ou parrainage),
-- entitlement ou crédit ghost_mode. La désactivation reste ouverte.
CREATE OR REPLACE FUNCTION public.viewer_may_activate_ghost_mode(p_uid uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_uid IS NULL THEN
    RETURN false;
  END IF;

  IF auth.uid() IS DISTINCT FROM p_uid
     AND COALESCE(auth.role(), '') IS DISTINCT FROM 'service_role' THEN
    RETURN false;
  END IF;

  IF public.discover_user_has_splove_plus(p_uid) THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.user_entitlements e
    WHERE e.user_id = p_uid
      AND e.feature_key IN ('ghost_mode', 'ghost')
      AND (e.expires_at IS NULL OR e.expires_at > now())
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.viewer_may_activate_ghost_mode(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.viewer_may_activate_ghost_mode(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.viewer_may_activate_ghost_mode(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.viewer_may_activate_ghost_mode(uuid) TO service_role;

COMMENT ON FUNCTION public.viewer_may_activate_ghost_mode(uuid) IS
  'true pour un SPLove+, une bêta, un parrainage ouvert ou un entitlement. Un crédit ghost_mode est débité à part, une fois par activation.';

CREATE OR REPLACE FUNCTION public.splove_set_ghost_mode(
  p_active boolean,
  p_duration_minutes int DEFAULT 1440
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_exp timestamptz;
  v_minutes int;
  v_credit_qty integer;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;

  IF COALESCE(p_active, false) IS NOT TRUE THEN
    UPDATE public.feature_activations
    SET
      ends_at = now(),
      status = 'expired'
    WHERE user_id = v_uid
      AND feature_type = 'ghost_mode'
      AND ends_at > now()
      AND COALESCE(status, 'active') = 'active';

    RETURN jsonb_build_object('ok', true, 'active', false, 'ends_at', null);
  END IF;

  IF NOT public.viewer_may_activate_ghost_mode(v_uid) THEN
    -- Verrouille la ligne de crédit avant de décider. La seconde transaction
    -- attend la fin de la première, puis voit la fenêtre déjà ouverte.
    SELECT c.quantity
    INTO v_credit_qty
    FROM public.user_credits c
    WHERE c.user_id = v_uid
      AND c.credit_type = 'ghost_mode'
    FOR UPDATE;

    IF EXISTS (
      SELECT 1
      FROM public.feature_activations fa
      WHERE fa.user_id = v_uid
        AND fa.feature_type = 'ghost_mode'
        AND COALESCE(fa.ends_at, fa.expires_at) > now()
        AND COALESCE(fa.status, 'active') = 'active'
    ) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ghost_already_active');
    END IF;

    IF COALESCE(v_credit_qty, 0) < 1 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ghost_not_entitled');
    END IF;

    UPDATE public.user_credits
    SET quantity = quantity - 1
    WHERE user_id = v_uid
      AND credit_type = 'ghost_mode'
      AND quantity >= 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ghost_not_entitled');
    END IF;
  END IF;

  v_minutes := COALESCE(p_duration_minutes, 1440);
  IF v_minutes <= 0 OR v_minutes > 2880 THEN
    v_minutes := 1440;
  END IF;

  v_exp := now() + (v_minutes * interval '1 minute');

  INSERT INTO public.feature_activations (user_id, feature_type, starts_at, ends_at, status)
  VALUES (
    v_uid,
    'ghost_mode',
    now(),
    v_exp,
    'active'
  );

  UPDATE public.profiles
  SET ghost_move_visible = false
  WHERE id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'active', true,
    'ends_at', v_exp,
    'ghost_move_visible', false
  );
END;
$$;

COMMENT ON FUNCTION public.splove_set_ghost_mode(boolean, int) IS
  'Active le Mode discret seulement avec SPLove+, bêta, parrainage, entitlement ou crédit. La désactivation reste libre.';

REVOKE ALL ON FUNCTION public.splove_set_ghost_mode(boolean, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_set_ghost_mode(boolean, int) FROM anon;
GRANT EXECUTE ON FUNCTION public.splove_set_ghost_mode(boolean, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_set_ghost_mode(boolean, int) TO service_role;
