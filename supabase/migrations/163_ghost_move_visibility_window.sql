-- Visibilité Move : une fenêtre ghost_mode active autorise la bascule,
-- y compris après un achat unitaire. N'écrit que ghost_move_visible.
-- Ne remplace pas viewer_may_activate_ghost_mode et ne consomme aucun crédit.

CREATE OR REPLACE FUNCTION public.splove_set_ghost_move_visible(p_visible boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_visible boolean;
  v_window_active boolean;
  v_ends timestamptz;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;

  -- Lecture seule : la date de fin de la fenêtre n'est pas réécrite.
  SELECT COALESCE(fa.ends_at, fa.expires_at)
  INTO v_ends
  FROM public.feature_activations fa
  WHERE fa.user_id = v_uid
    AND fa.feature_type = 'ghost_mode'
    AND COALESCE(fa.ends_at, fa.expires_at) > now()
    AND COALESCE(fa.status, 'active') = 'active'
  ORDER BY COALESCE(fa.ends_at, fa.expires_at) DESC
  LIMIT 1;

  v_window_active := v_ends IS NOT NULL;

  IF NOT v_window_active AND NOT public.viewer_may_activate_ghost_mode(v_uid) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'ghost_not_entitled',
      'window_active', false
    );
  END IF;

  v_visible := COALESCE(p_visible, true);

  UPDATE public.profiles
  SET ghost_move_visible = v_visible
  WHERE id = v_uid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'profile_not_found');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'ghost_move_visible', v_visible,
    'window_active', v_window_active,
    'ends_at', v_ends
  );
END;
$$;

COMMENT ON FUNCTION public.splove_set_ghost_move_visible(boolean) IS
  'Bascule Visible/Discret : n''écrit que profiles.ghost_move_visible. Autorisé par une fenêtre ghost_mode active ou par un droit déjà reconnu (SPLove+, entitlement). Ne prolonge pas la fenêtre et ne débite aucun crédit.';

REVOKE ALL ON FUNCTION public.splove_set_ghost_move_visible(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.splove_set_ghost_move_visible(boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_set_ghost_move_visible(boolean) TO service_role;
