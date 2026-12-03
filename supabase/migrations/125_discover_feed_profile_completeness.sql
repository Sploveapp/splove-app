-- Discover feed : n’exposer que les profils réellement complets (photo principale, identité, sports+niveau, onboarding terminé).

-- Rafraîchir la vue pour inclure les colonnes profiles ajoutées après sa dernière CREATE (ex. first_name en 110).
CREATE OR REPLACE VIEW public.feed_profiles
WITH (security_invoker = true) AS
SELECT p.*
FROM public.profiles p
WHERE EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.id)
  AND COALESCE(p.photo1_status, 'pending') = 'approved';

GRANT SELECT ON public.feed_profiles TO authenticated;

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
  'Feed Discover : profils complets (photo principale, prénom, âge, sport+niveau, onboarding terminé), hors swipes/likes/blocs/matchs du viewer.';

REVOKE ALL ON FUNCTION public.get_discover_feed_alive(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_discover_feed_alive(integer) TO authenticated;
