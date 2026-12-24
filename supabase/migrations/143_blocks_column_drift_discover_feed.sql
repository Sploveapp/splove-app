-- Drift schéma blocks : production utilise blocker / blocked (sans suffixe _id).
-- Les RPC feed et helpers blocage doivent fonctionner dans les deux conventions.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'blocks'
      AND column_name = 'blocker_id'
  ) AND NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'blocks'
      AND column_name = 'blocker'
  ) THEN
    ALTER TABLE public.blocks RENAME COLUMN blocker_id TO blocker;
    ALTER TABLE public.blocks RENAME COLUMN blocked_id TO blocked;
  END IF;
END $$;

DROP POLICY IF EXISTS "blocks_select_own_as_blocker" ON public.blocks;
DROP POLICY IF EXISTS "blocks_select_if_involved" ON public.blocks;
DROP POLICY IF EXISTS "blocks_insert_self_as_blocker" ON public.blocks;
DROP POLICY IF EXISTS "blocks_delete_own_as_blocker" ON public.blocks;

CREATE POLICY "blocks_select_if_involved"
  ON public.blocks
  FOR SELECT
  TO authenticated
  USING (blocker = auth.uid() OR blocked = auth.uid());

CREATE POLICY "blocks_insert_self_as_blocker"
  ON public.blocks
  FOR INSERT
  TO authenticated
  WITH CHECK (blocker = auth.uid());

CREATE POLICY "blocks_delete_own_as_blocker"
  ON public.blocks
  FOR DELETE
  TO authenticated
  USING (blocker = auth.uid());

CREATE OR REPLACE FUNCTION public.blocks_table_uses_id_suffix_columns()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'blocks'
      AND column_name = 'blocker_id'
  );
$$;

REVOKE ALL ON FUNCTION public.blocks_table_uses_id_suffix_columns() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.blocks_table_uses_id_suffix_columns() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.profile_pair_is_blocked(viewer uuid, other uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF viewer IS NULL OR other IS NULL OR viewer IS NOT DISTINCT FROM other THEN
    RETURN false;
  END IF;

  IF public.blocks_table_uses_id_suffix_columns() THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.blocks b
      WHERE (b.blocker_id = viewer AND b.blocked_id = other)
         OR (b.blocker_id = other AND b.blocked_id = viewer)
    );
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.blocks b
    WHERE (b.blocker = viewer AND b.blocked = other)
       OR (b.blocker = other AND b.blocked = viewer)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.profile_pair_is_blocked(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.profile_pair_is_blocked(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.is_blocked_with(p_other_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.profile_pair_is_blocked(auth.uid(), p_other_user_id);
$$;

REVOKE ALL ON FUNCTION public.is_blocked_with(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_blocked_with(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_user_ids_blocked_with_me()
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN ARRAY[]::uuid[];
  END IF;

  IF public.blocks_table_uses_id_suffix_columns() THEN
    RETURN COALESCE((
      SELECT array_agg(DISTINCT oid)
      FROM (
        SELECT CASE WHEN b.blocker_id = v_uid THEN b.blocked_id ELSE b.blocker_id END AS oid
        FROM public.blocks b
        WHERE b.blocker_id = v_uid OR b.blocked_id = v_uid
      ) s
      WHERE oid IS NOT NULL
    ), ARRAY[]::uuid[]);
  END IF;

  RETURN COALESCE((
    SELECT array_agg(DISTINCT oid)
    FROM (
      SELECT CASE WHEN b.blocker = v_uid THEN b.blocked ELSE b.blocker END AS oid
      FROM public.blocks b
      WHERE b.blocker = v_uid OR b.blocked = v_uid
    ) s
    WHERE oid IS NOT NULL
  ), ARRAY[]::uuid[]);
END;
$$;

REVOKE ALL ON FUNCTION public.list_user_ids_blocked_with_me() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_user_ids_blocked_with_me() TO authenticated;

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
    AND NOT EXISTS (
      SELECT 1
      FROM public.feature_activations fa
      WHERE fa.user_id = p.id
        AND fa.feature_type = 'ghost_mode'
        AND fa.ends_at > now()
        AND COALESCE(fa.status, 'active') = 'active'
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
  'Feed Discover : profils complets, hors ghost_mode (candidat), swipes/likes/blocs/matchs du viewer.';

REVOKE ALL ON FUNCTION public.get_discover_feed_alive(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_discover_feed_alive(integer) TO authenticated;
