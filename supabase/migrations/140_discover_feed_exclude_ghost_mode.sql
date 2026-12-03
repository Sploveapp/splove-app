-- Mode discret (ghost_mode) : exclure les profils du feed Move côté serveur
-- Schéma production feature_activations : starts_at, ends_at, status (sans metadata).
-- RPC bêta dédiée (splove_activate_feature révoqué en bêta publique).

-- ---------------------------------------------------------------------------
-- 1. RPC bêta — activer / désactiver le mode discret (feature_activations)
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

  RETURN jsonb_build_object('ok', true, 'active', true, 'ends_at', v_exp);
END;
$$;

COMMENT ON FUNCTION public.splove_set_ghost_mode(boolean, int) IS
  'Mode discret bêta : écrit feature_activations (ghost_mode, status=active) ; désactivation via ends_at=now(), status=expired.';

REVOKE ALL ON FUNCTION public.splove_set_ghost_mode(boolean, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.splove_set_ghost_mode(boolean, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_set_ghost_mode(boolean, int) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Feed Discover — exclure les profils en mode discret actif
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
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'likes' AND column_name = 'liker_id'
  ) THEN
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
      AND NOT EXISTS (
        SELECT 1
        FROM public.feature_activations fa
        WHERE fa.user_id = p.id
          AND fa.feature_type = 'ghost_mode'
          AND fa.ends_at > now()
          AND COALESCE(fa.status, 'active') = 'active'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.discover_swipe_events d
        WHERE d.viewer_id = auth.uid() AND d.target_id = p.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.likes l
        WHERE l.liker_id = auth.uid() AND l.liked_id = p.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks b
        WHERE (b.blocker_id = auth.uid() AND b.blocked_id = p.id)
           OR (b.blocker_id = p.id AND b.blocked_id = auth.uid())
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.matches m
        WHERE (m.user_a = auth.uid() AND m.user_b = p.id)
           OR (m.user_a = p.id AND m.user_b = auth.uid())
      )
    ORDER BY p.last_active_at DESC NULLS LAST, p.updated_at DESC NULLS LAST
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 12), 50));
  ELSE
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
      AND NOT EXISTS (
        SELECT 1
        FROM public.feature_activations fa
        WHERE fa.user_id = p.id
          AND fa.feature_type = 'ghost_mode'
          AND fa.ends_at > now()
          AND COALESCE(fa.status, 'active') = 'active'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.discover_swipe_events d
        WHERE d.viewer_id = auth.uid() AND d.target_id = p.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.likes l
        WHERE l.from_user = auth.uid() AND l.to_user = p.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.blocks b
        WHERE (b.blocker_id = auth.uid() AND b.blocked_id = p.id)
           OR (b.blocker_id = p.id AND b.blocked_id = auth.uid())
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.matches m
        WHERE (m.user_a = auth.uid() AND m.user_b = p.id)
           OR (m.user_a = p.id AND m.user_b = auth.uid())
      )
    ORDER BY p.last_active_at DESC NULLS LAST, p.updated_at DESC NULLS LAST
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 12), 50));
  END IF;
END;
$$;

COMMENT ON FUNCTION public.get_discover_feed_alive(integer) IS
  'Feed Discover : profils complets, hors mode discret actif (ghost_mode), swipes/likes/blocs/matchs du viewer.';

REVOKE ALL ON FUNCTION public.get_discover_feed_alive(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_discover_feed_alive(integer) TO authenticated;
