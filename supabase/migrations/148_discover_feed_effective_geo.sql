-- Move : filtrer get_discover_feed_alive autour du centre EFFECTIF du viewer
-- AVANT le LIMIT (Destination = travel_* si entitlement ; sinon GPS réel).
-- Ne modifie jamais profiles.latitude / longitude / city / location_source.
-- Les candidats sont toujours filtrés sur LEURS latitude / longitude réelles.

-- Haversine km — même formule que profile_distances_from_viewer (057).
CREATE OR REPLACE FUNCTION public.discover_haversine_km(
  lat1 double precision,
  lng1 double precision,
  lat2 double precision,
  lng2 double precision
)
RETURNS double precision
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT CASE
    WHEN lat1 IS NULL OR lng1 IS NULL OR lat2 IS NULL OR lng2 IS NULL THEN NULL::double precision
    ELSE (
      6371.0 * acos(
        LEAST(
          1.0::double precision,
          GREATEST(
            -1.0::double precision,
            cos(radians(lat1)) * cos(radians(lat2))
              * cos(radians(lng2) - radians(lng1))
              + sin(radians(lat1)) * sin(radians(lat2))
          )
        )
      )
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.discover_haversine_km(double precision, double precision, double precision, double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.discover_haversine_km(double precision, double precision, double precision, double precision) TO authenticated;
GRANT EXECUTE ON FUNCTION public.discover_haversine_km(double precision, double precision, double precision, double precision) TO service_role;

COMMENT ON FUNCTION public.discover_haversine_km(double precision, double precision, double precision, double precision) IS
  'Distance great-circle (km) entre deux points WGS84. N''expose pas les coordonnées.';

-- Centre + rayon de recherche du viewer connecté (auth.uid()).
-- Destination uniquement si travel_location_enabled ET user_has_feature('destination')
-- ET travel_lat/lng/radius valides. Sinon GPS réel. Aucun UPDATE.
CREATE OR REPLACE FUNCTION public.discover_viewer_effective_search_location()
RETURNS TABLE (
  latitude double precision,
  longitude double precision,
  radius_km integer,
  source text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_travel_on boolean;
  v_travel_lat double precision;
  v_travel_lng double precision;
  v_travel_radius integer;
  v_lat double precision;
  v_lng double precision;
  v_radius integer;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN;
  END IF;

  SELECT
    p.travel_location_enabled,
    p.travel_latitude,
    p.travel_longitude,
    p.travel_radius_km,
    p.latitude,
    p.longitude,
    p.discovery_radius_km
  INTO
    v_travel_on,
    v_travel_lat,
    v_travel_lng,
    v_travel_radius,
    v_lat,
    v_lng,
    v_radius
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF COALESCE(v_travel_on, false)
     AND public.user_has_feature('destination')
     AND v_travel_lat IS NOT NULL
     AND v_travel_lng IS NOT NULL
     AND v_travel_lat >= -90 AND v_travel_lat <= 90
     AND v_travel_lng >= -180 AND v_travel_lng <= 180
     AND v_travel_radius IN (10, 25, 50, 100)
  THEN
    latitude := v_travel_lat;
    longitude := v_travel_lng;
    radius_km := v_travel_radius;
    source := 'destination';
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_lat IS NOT NULL
     AND v_lng IS NOT NULL
     AND v_lat >= -90 AND v_lat <= 90
     AND v_lng >= -180 AND v_lng <= 180
     AND v_radius IN (10, 25, 50, 100)
  THEN
    latitude := v_lat;
    longitude := v_lng;
    radius_km := v_radius;
    source := 'current';
    RETURN NEXT;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.discover_viewer_effective_search_location() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.discover_viewer_effective_search_location() TO authenticated;
GRANT EXECUTE ON FUNCTION public.discover_viewer_effective_search_location() TO service_role;

COMMENT ON FUNCTION public.discover_viewer_effective_search_location() IS
  'Centre Move du viewer : travel_* si Destination active + entitlement, sinon latitude/longitude/discovery_radius_km. Ne mute aucune colonne.';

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
  'Feed Discover : filtre géo autour du centre effectif du viewer (Destination ou GPS) AVANT LIMIT ; ghost_mode + ghost_move_visible ; candidats toujours sur leur GPS réel.';

REVOKE ALL ON FUNCTION public.get_discover_feed_alive(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_discover_feed_alive(integer) TO authenticated;
