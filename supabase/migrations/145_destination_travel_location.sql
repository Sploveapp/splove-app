-- Destination SPLove+ : centre de recherche Move temporaire (sans remplacer le GPS réel).
-- Colonnes séparées de profiles.latitude/longitude — source de vérité distincte.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS travel_location_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS travel_latitude double precision,
  ADD COLUMN IF NOT EXISTS travel_longitude double precision,
  ADD COLUMN IF NOT EXISTS travel_city text,
  ADD COLUMN IF NOT EXISTS travel_radius_km integer;

COMMENT ON COLUMN public.profiles.travel_location_enabled IS
  'Destination active : Move utilise travel_* comme centre de recherche ; latitude/longitude restent le GPS réel.';

COMMENT ON COLUMN public.profiles.travel_latitude IS
  'Latitude WGS84 du centre de recherche Destination (quand travel_location_enabled).';

COMMENT ON COLUMN public.profiles.travel_longitude IS
  'Longitude WGS84 du centre de recherche Destination (quand travel_location_enabled).';

COMMENT ON COLUMN public.profiles.travel_city IS
  'Ville ou adresse affichée (« Bientôt à … ») — ne remplace pas profiles.city.';

COMMENT ON COLUMN public.profiles.travel_radius_km IS
  'Rayon Discover (km) appliqué autour de la destination : 10, 25, 50 ou 100.';

-- Rafraîchir feed_profiles pour exposer les colonnes travel_* (SELECT p.* fige les colonnes).
CREATE OR REPLACE VIEW public.feed_profiles
WITH (security_invoker = true) AS
SELECT p.*
FROM public.profiles p
WHERE EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.id)
  AND COALESCE(p.photo1_status, 'pending') = 'approved';

GRANT SELECT ON public.feed_profiles TO authenticated;

-- ---------------------------------------------------------------------------
-- Catalogue feature Destination
-- ---------------------------------------------------------------------------
INSERT INTO public.features (key, label, description, category, is_active)
VALUES (
  'destination',
  'Destination',
  'Prépare tes rencontres avant d''arriver — centre de recherche Move temporaire',
  'engagement',
  true
)
ON CONFLICT (key) DO UPDATE SET
  label = EXCLUDED.label,
  description = EXCLUDED.description,
  category = EXCLUDED.category,
  is_active = EXCLUDED.is_active,
  updated_at = now();

-- ---------------------------------------------------------------------------
-- RPC — activer / mettre à jour la Destination (entitlement requis)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_set_travel_location(
  p_enabled boolean,
  p_latitude double precision,
  p_longitude double precision,
  p_city text,
  p_radius_km integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_enabled boolean;
  v_radius integer;
  v_city text;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;

  v_enabled := COALESCE(p_enabled, false);

  IF v_enabled THEN
    IF NOT public.user_has_feature('destination') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'entitlement_required');
    END IF;

    IF p_latitude IS NULL OR p_longitude IS NULL
       OR NOT (p_latitude >= -90 AND p_latitude <= 90)
       OR NOT (p_longitude >= -180 AND p_longitude <= 180) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_coordinates');
    END IF;

    v_radius := COALESCE(p_radius_km, 25);
    IF v_radius NOT IN (10, 25, 50, 100) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_radius');
    END IF;

    v_city := NULLIF(btrim(COALESCE(p_city, '')), '');
    IF v_city IS NULL OR length(v_city) < 2 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_city');
    END IF;

    UPDATE public.profiles
    SET
      travel_location_enabled = true,
      travel_latitude = p_latitude,
      travel_longitude = p_longitude,
      travel_city = v_city,
      travel_radius_km = v_radius,
      updated_at = now()
    WHERE id = v_uid;

    RETURN jsonb_build_object(
      'ok', true,
      'travel_location_enabled', true,
      'travel_city', v_city,
      'travel_radius_km', v_radius
    );
  END IF;

  -- Désactivation : conserve travel_* pour réactivation rapide
  UPDATE public.profiles
  SET
    travel_location_enabled = false,
    updated_at = now()
  WHERE id = v_uid;

  RETURN jsonb_build_object('ok', true, 'travel_location_enabled', false);
END;
$$;

REVOKE ALL ON FUNCTION public.splove_set_travel_location(boolean, double precision, double precision, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.splove_set_travel_location(boolean, double precision, double precision, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_set_travel_location(boolean, double precision, double precision, text, integer) TO service_role;

COMMENT ON FUNCTION public.splove_set_travel_location(boolean, double precision, double precision, text, integer) IS
  'Active ou désactive Destination. N''altère jamais profiles.latitude/longitude (GPS réel). Entitlement destination ou SPLove+ requis pour activer.';
