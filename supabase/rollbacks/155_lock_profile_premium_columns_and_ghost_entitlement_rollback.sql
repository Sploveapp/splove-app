-- Retour arrière de la migration 155.
-- Ce fichier n'est pas dans supabase/migrations : un db push ne le lance pas.
-- Il ne supprime aucun profil, abonnement, crédit ni activation.
-- Il rouvre l'écriture client des champs premium et l'activation du Mode discret
-- sans contrôle de droit. Ne l'exécuter que si 155 empêche un enregistrement
-- de profil ou un Mode discret légitime.
-- Il ne rend pas l'exécution de splove_beta_simulate_feature_activation
-- ni de splove_beta_simulate_splove_plus_pack.

DROP TRIGGER IF EXISTS trg_profiles_protect_premium_columns ON public.profiles;
DROP FUNCTION IF EXISTS public.protect_profile_premium_columns();
DROP FUNCTION IF EXISTS public.viewer_may_activate_ghost_mode(uuid);

-- splove_set_ghost_mode — définition de la migration 144, avant le contrôle de droit.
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

REVOKE ALL ON FUNCTION public.splove_set_ghost_mode(boolean, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_set_ghost_mode(boolean, int) FROM anon;
GRANT EXECUTE ON FUNCTION public.splove_set_ghost_mode(boolean, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_set_ghost_mode(boolean, int) TO service_role;
