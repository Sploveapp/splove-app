-- Preserve sports and levels in private GPS feed.
-- Validation serveur du rayon candidat.
BEGIN;

CREATE OR REPLACE FUNCTION public.splove_discover_private_feed(p_limit integer DEFAULT 12)
 RETURNS TABLE(profile jsonb, activity_label text, availability_label text, vibe_label text, feed_reason text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT
    (
      SELECT jsonb_object_agg(e.key, e.value)
      FROM jsonb_each(f.profile) e
      WHERE e.key IN (
        'id', 'first_name', 'birth_date',
        'height_cm', 'city', 'gender', 'looking_for',
        'intent', 'interested_in', 'created_at',
        'updated_at', 'last_active_at',
        'preferred_age_min', 'preferred_age_max',
        'portrait_url', 'fullbody_url',
        'avatar_url', 'main_photo_url',
        'photo_3_url', 'photo_4_url', 'photo_5_url',
        'sport_phrase', 'sport_feeling', 'sport_time',
        'sport_practice_type', 'sport_match_preference',
        'pref_open_to_adapted_activity',
        'needs_adapted_activities', 'sports',
        'photo_status', 'photo1_status', 'photo2_status',
        'photo_moderation_overall', 'is_photo_verified',
        'is_verified', 'identity_verified',
        'veriff_status',
        'profile_completed', 'onboarding_completed',
        'onboarding_done', 'onboarding_sports_count',
        'onboarding_sports_with_level_count',
        'is_active', 'is_paused', 'is_banned',
        'deleted_at', 'is_under_review',
        'ghost_move_visible', 'is_active_mode',
        'trust_score', 'reliability_score',
        'response_rate'
      )
    ) || jsonb_build_object(
      'profile_sports', COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'sport_id', ps.sport_id,
              'level', ps.level,
              'sports', jsonb_build_object(
                'id', sp.id,
                'slug', sp.slug,
                'label', sp.label
              )
            )
            ORDER BY ps.sport_id
          )
          FROM public.profile_sports ps
          JOIN public.sports sp ON sp.id = ps.sport_id
          WHERE ps.profile_id = (f.profile ->> 'id')::uuid
        ),
        '[]'::jsonb
      ),
      'gps_ready', true,
      'distance_approx_km',
      GREATEST(
        5,
        ceil(
          public.discover_haversine_km(
            v.latitude,
            v.longitude,
            (f.profile ->> 'latitude')::double precision,
            (f.profile ->> 'longitude')::double precision
          ) / 5.0
        ) * 5
      )
    ),
    f.activity_label,
    f.availability_label,
    f.vibe_label,
    f.feed_reason
  FROM public.discover_viewer_effective_search_location() v
  CROSS JOIN LATERAL
    public.get_discover_feed_alive(p_limit) f
  WHERE auth.uid() IS NOT NULL
    AND (f.profile ->> 'discovery_radius_km') IN ('10', '25', '50', '100')
    AND f.profile ->> 'latitude' IS NOT NULL
    AND f.profile ->> 'longitude' IS NOT NULL
    AND public.discover_haversine_km(
      v.latitude,
      v.longitude,
      (f.profile ->> 'latitude')::double precision,
      (f.profile ->> 'longitude')::double precision
    ) <= v.radius_km;
$function$;

COMMIT;
