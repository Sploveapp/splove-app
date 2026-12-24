-- Move : exclure les profils inactifs, en pause, bannis ou supprimés.
-- Colonnes déjà présentes sur public.profiles : aucun ADD COLUMN.
-- feed_profiles n'est pas recréée : son jeu de colonnes reste celui figé par la migration 145.
-- Le fil lit ces drapeaux sur public.profiles, pas sur la vue.
-- Matchs, notifications, Coup franc et suppression de compte : inchangés.
-- Le refus du destinataire a lieu avant tout INSERT.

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
DECLARE
  v_lat double precision;
  v_lng double precision;
  v_radius integer;
  v_lng_span double precision;
BEGIN
  SELECT e.latitude, e.longitude, e.radius_km
  INTO v_lat, v_lng, v_radius
  FROM public.discover_viewer_effective_search_location() e
  LIMIT 1;

  IF v_lat IS NOT NULL AND v_lng IS NOT NULL AND v_radius IS NOT NULL THEN
    v_lng_span := (v_radius::double precision)
      / (111.0 * GREATEST(abs(cos(radians(v_lat))), 0.01));
  END IF;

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
    AND EXISTS (
      SELECT 1
      FROM public.profiles src
      WHERE src.id = p.id
        AND COALESCE(src.is_active, true) IS TRUE
        AND COALESCE(src.is_paused, false) IS FALSE
        AND COALESCE(src.is_banned, false) IS FALSE
        AND NULLIF(btrim(COALESCE(src.deleted_at::text, '')), '') IS NULL
    )
    AND (
      v_lat IS NULL
      OR v_lng IS NULL
      OR v_radius IS NULL
      OR (
        p.latitude BETWEEN (v_lat - (v_radius::double precision / 111.0))
                       AND (v_lat + (v_radius::double precision / 111.0))
        AND p.longitude BETWEEN (v_lng - v_lng_span) AND (v_lng + v_lng_span)
        AND public.discover_haversine_km(v_lat, v_lng, p.latitude, p.longitude)
              <= v_radius::double precision
      )
    )
  ORDER BY p.last_active_at DESC NULLS LAST, p.updated_at DESC NULLS LAST
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 12), 50));
END;
$$;

COMMENT ON FUNCTION public.get_discover_feed_alive(integer) IS
  'Feed Discover : centre effectif du viewer ; ghost_mode ; exclut inactifs, pause, bannis et deleted_at.';

REVOKE ALL ON FUNCTION public.get_discover_feed_alive(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_discover_feed_alive(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_like_and_get_result(
  p_liked_id uuid,
  p_play_type text DEFAULT NULL
)
RETURNS TABLE (
  like_created boolean,
  is_match boolean,
  match_id uuid,
  conversation_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me uuid := auth.uid();
  reciprocal boolean := false;
  ua uuid;
  ub uuid;
  mid uuid;
  cid uuid;
  me_profile_json jsonb;
  me_profile_completed boolean;
  me_is_active boolean;
  me_is_paused boolean;
  me_is_banned boolean;
  me_deleted_at text;
  target_profile_json jsonb;
  target_is_active boolean;
  target_is_paused boolean;
  target_is_banned boolean;
  target_deleted_at text;
  v_play text;
  v_prev_play text;
  v_name text;
BEGIN
  IF me IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_liked_id IS NULL OR p_liked_id = me THEN
    RAISE EXCEPTION 'Invalid liked user';
  END IF;

  v_play := lower(trim(coalesce(p_play_type, 'classic')));
  IF v_play NOT IN ('classic', 'warmup', 'training', 'match', 'victory') THEN
    v_play := 'classic';
  END IF;

  SELECT to_jsonb(p)
  INTO me_profile_json
  FROM public.profiles p
  WHERE p.id = me;

  me_profile_completed := COALESCE((me_profile_json ->> 'profile_completed')::boolean, false);
  me_is_active := COALESCE((me_profile_json ->> 'is_active')::boolean, true);
  me_is_paused := COALESCE((me_profile_json ->> 'is_paused')::boolean, false);
  me_is_banned := COALESCE((me_profile_json ->> 'is_banned')::boolean, false);
  me_deleted_at := NULLIF(COALESCE(me_profile_json ->> 'deleted_at', ''), '');

  IF me_profile_json IS NULL
     OR me_profile_completed IS DISTINCT FROM true
     OR me_is_active IS DISTINCT FROM true
     OR me_is_paused IS DISTINCT FROM false
     OR me_is_banned IS DISTINCT FROM false
     OR me_deleted_at IS NOT NULL
  THEN
    RAISE EXCEPTION USING MESSAGE = 'PROFILE_NOT_ALLOWED', ERRCODE = 'P0001';
  END IF;

  SELECT to_jsonb(p)
  INTO target_profile_json
  FROM public.profiles p
  WHERE p.id = p_liked_id;

  target_is_active := COALESCE((target_profile_json ->> 'is_active')::boolean, true);
  target_is_paused := COALESCE((target_profile_json ->> 'is_paused')::boolean, false);
  target_is_banned := COALESCE((target_profile_json ->> 'is_banned')::boolean, false);
  target_deleted_at := NULLIF(COALESCE(target_profile_json ->> 'deleted_at', ''), '');

  IF target_profile_json IS NULL
     OR target_is_active IS DISTINCT FROM true
     OR target_is_paused IS DISTINCT FROM false
     OR target_is_banned IS DISTINCT FROM false
     OR target_deleted_at IS NOT NULL
  THEN
    RAISE EXCEPTION USING MESSAGE = 'PROFILE_NOT_ALLOWED', ERRCODE = 'P0001';
  END IF;

  SELECT l.play_type INTO v_prev_play
  FROM public.likes l
  WHERE l.liker_id = me AND l.liked_id = p_liked_id;

  IF v_play = 'classic' THEN
    INSERT INTO public.likes (liker_id, liked_id)
    VALUES (me, p_liked_id)
    ON CONFLICT (liker_id, liked_id) DO NOTHING;
  ELSE
    INSERT INTO public.likes (liker_id, liked_id, play_type)
    VALUES (me, p_liked_id, v_play)
    ON CONFLICT (liker_id, liked_id) DO UPDATE SET
      play_type = EXCLUDED.play_type
    WHERE public.likes.play_type IS DISTINCT FROM EXCLUDED.play_type;
  END IF;

  IF v_play IS DISTINCT FROM 'classic' AND (v_prev_play IS NULL OR v_prev_play IS DISTINCT FROM v_play) THEN
    SELECT EXISTS (
      SELECT 1 FROM public.likes WHERE liker_id = p_liked_id AND liked_id = me
    ) INTO reciprocal;

    IF NOT reciprocal THEN
      v_name := public.splove_profile_first_name(me);
      PERFORM public.splove_upsert_notification(
        p_liked_id,
        'play_sent',
        'play_sent:' || me::text || ':' || v_play,
        jsonb_build_object(
          'route', '/likes-you',
          'actor_id', me,
          'actor_name', v_name,
          'play_type', v_play
        ),
        true
      );
      IF EXISTS (
        SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'splove_dispatch_push_notification'
      ) THEN
        PERFORM public.splove_dispatch_push_notification(
          p_liked_id, 'play_sent', '/likes-you', NULL, me, v_play, NULL
        );
      END IF;
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.likes WHERE liker_id = p_liked_id AND liked_id = me
  ) INTO reciprocal;

  IF NOT reciprocal THEN
    RETURN QUERY SELECT true, false, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;

  ua := LEAST(me, p_liked_id);
  ub := GREATEST(me, p_liked_id);

  INSERT INTO public.matches (id, user_a, user_b, initiator_user, status, expires_at)
  VALUES (gen_random_uuid(), ua, ub, me, 'active', NOW() + INTERVAL '48 hours')
  ON CONFLICT (user_a, user_b) DO NOTHING;

  SELECT m.id INTO mid
  FROM public.matches m
  WHERE m.user_a = ua AND m.user_b = ub
  LIMIT 1;

  IF mid IS NULL THEN
    RETURN QUERY SELECT true, false, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;

  SELECT c.id INTO cid
  FROM public.conversations c
  WHERE c.match_id = mid
  LIMIT 1;

  IF cid IS NULL THEN
    cid := gen_random_uuid();
    INSERT INTO public.conversations (id, match_id)
    VALUES (cid, mid);
  END IF;

  PERFORM public.splove_link_coup_franc_on_match(ua, ub, mid, cid);

  RETURN QUERY SELECT true, true, mid, cid;
END;
$$;

COMMENT ON FUNCTION public.create_like_and_get_result(uuid, text) IS
  'Like RPC avec SPLove Play. Refuse un profil cible inactif, en pause, banni ou supprimé. Rattache Coup franc au match si présent.';

GRANT EXECUTE ON FUNCTION public.create_like_and_get_result(uuid, text) TO authenticated;
