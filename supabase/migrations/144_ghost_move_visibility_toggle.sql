-- Mode discret : visibilité Move pilotée par l'utilisateur (Visible / Discret).
-- Le filtre feed exclut un candidat uniquement si ghost_mode actif ET ghost_move_visible = false.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS ghost_move_visible boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.profiles.ghost_move_visible IS
  'Move discoverability while ghost_mode is active: true = visible to others, false = discret (hidden from others'' feeds). Ignored when ghost_mode is inactive.';

-- Préserver le comportement actuel pour les utilisateurs déjà en mode discret actif.
-- Local (092) : expires_at ; prod : ends_at + status.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'feature_activations' AND column_name = 'ends_at'
  ) THEN
    EXECUTE $u$
      UPDATE public.profiles p
      SET ghost_move_visible = false
      WHERE EXISTS (
        SELECT 1
        FROM public.feature_activations fa
        WHERE fa.user_id = p.id
          AND fa.feature_type = 'ghost_mode'
          AND fa.ends_at > now()
          AND COALESCE(fa.status, 'active') = 'active'
      )
    $u$;
  ELSIF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'feature_activations' AND column_name = 'expires_at'
  ) THEN
    EXECUTE $u$
      UPDATE public.profiles p
      SET ghost_move_visible = false
      WHERE EXISTS (
        SELECT 1
        FROM public.feature_activations fa
        WHERE fa.user_id = p.id
          AND fa.feature_type = 'ghost_mode'
          AND fa.expires_at > now()
      )
    $u$;
  END IF;
END $$;

-- Rafraîchir feed_profiles pour exposer ghost_move_visible (SELECT p.* fige les colonnes).
CREATE OR REPLACE VIEW public.feed_profiles
WITH (security_invoker = true) AS
SELECT p.*
FROM public.profiles p
WHERE EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.id)
  AND COALESCE(p.photo1_status, 'pending') = 'approved';

GRANT SELECT ON public.feed_profiles TO authenticated;

-- ---------------------------------------------------------------------------
-- RPC — basculer Visible / Discret (persistant sur profiles)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_set_ghost_move_visible(p_visible boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_visible boolean;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;

  v_visible := COALESCE(p_visible, true);

  UPDATE public.profiles
  SET ghost_move_visible = v_visible
  WHERE id = v_uid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'profile_not_found');
  END IF;

  RETURN jsonb_build_object('ok', true, 'ghost_move_visible', v_visible);
END;
$$;

COMMENT ON FUNCTION public.splove_set_ghost_move_visible(boolean) IS
  'Mode discret Move : persiste ghost_move_visible sur le profil du viewer (true=Visible, false=Discret).';

REVOKE ALL ON FUNCTION public.splove_set_ghost_move_visible(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.splove_set_ghost_move_visible(boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_set_ghost_move_visible(boolean) TO service_role;

-- ---------------------------------------------------------------------------
-- RPC — activer ghost_mode : défaut Discret (invisible aux autres)
-- ---------------------------------------------------------------------------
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

COMMENT ON FUNCTION public.splove_set_ghost_mode(boolean, int) IS
  'Mode discret bêta : feature_activations ghost_mode ; activation défaut Discret (ghost_move_visible=false).';

-- ---------------------------------------------------------------------------
-- Feed Discover — exclure candidat seulement si ghost actif ET Discret
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_discover_feed_alive(p_limit integer DEFAULT 12)
RETURNS TABLE (
  profile jsonb,
  activity_label text,
  availability_label text,
  vibe_label text,
  feed_reason text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  SELECT
    to_jsonb(p.*) AS profile,
    NULL::text AS activity_label,
    NULL::text AS availability_label,
    NULL::text AS vibe_label,
    'alive_feed'::text AS feed_reason
  FROM public.feed_profiles p
  WHERE p.id IS DISTINCT FROM auth.uid()
    AND COALESCE(p.profile_completed, false) = true
    AND COALESCE(p.onboarding_completed, false) = true
    AND COALESCE(p.onboarding_done, false) = true
    AND NULLIF(TRIM(COALESCE(p.first_name, '')), '') IS NOT NULL
    AND p.birth_date IS NOT NULL
    AND (
      NULLIF(TRIM(COALESCE(p.portrait_url, '')), '') IS NOT NULL
      OR NULLIF(TRIM(COALESCE(p.main_photo_url, '')), '') IS NOT NULL
    )
    AND p.latitude IS NOT NULL
    AND p.longitude IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.profile_sports ps
      WHERE ps.profile_id = p.id
        AND NULLIF(TRIM(COALESCE(ps.level, '')), '') IS NOT NULL
    )
    AND NOT (
      EXISTS (
        SELECT 1
        FROM public.feature_activations fa
        WHERE fa.user_id = p.id
          AND fa.feature_type = 'ghost_mode'
          AND fa.ends_at > now()
          AND COALESCE(fa.status, 'active') = 'active'
      )
      AND COALESCE(p.ghost_move_visible, true) IS NOT TRUE
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.swipe_history s
      WHERE s.user_id = auth.uid() AND s.target_user_id = p.id
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.likes l
      WHERE l.liker_id = auth.uid() AND l.liked_id = p.id
    )
    AND NOT public.profile_pair_is_blocked(auth.uid(), p.id)
    AND NOT EXISTS (
      SELECT 1 FROM public.matches m
      WHERE (m.user_a = auth.uid() AND m.user_b = p.id)
         OR (m.user_a = p.id AND m.user_b = auth.uid())
    )
  ORDER BY p.last_active_at DESC NULLS LAST, p.updated_at DESC NULLS LAST
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 12), 50));
END;
$$;

COMMENT ON FUNCTION public.get_discover_feed_alive(integer) IS
  'Feed Discover : exclut candidat si ghost_mode actif ET ghost_move_visible=false ; le viewer garde toujours son feed.';

REVOKE ALL ON FUNCTION public.get_discover_feed_alive(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_discover_feed_alive(integer) TO authenticated;
