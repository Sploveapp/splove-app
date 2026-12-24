-- Sécurisation serveur des flags de complétion du profil.
-- Empêche un JWT authenticated / anon de passer profile_completed,
-- onboarding_completed ou onboarding_done à true tant que les deux photos
-- principales ne sont pas approved et que les champs obligatoires manquent.
--
-- Ne modifie aucune ligne existante.
-- Ne modifie pas les migrations 168 / 169, ni les policies RLS.
-- moderate-photo / review-profile-photo restent le seul chemin d'approbation photo.
-- Préparée pour revue. Ne pas exécuter ni déployer sans validation explicite.

-- ---------------------------------------------------------------------------
-- Statuts photo : seul approved compte. NULL, vide, pending, pending_review
-- et rejected ne permettent pas la complétion.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_photo_status_is_approved(p_status text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT lower(btrim(COALESCE(p_status, ''))) = 'approved';
$$;

REVOKE ALL ON FUNCTION public.profile_photo_status_is_approved(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.profile_photo_status_is_approved(text) FROM anon, authenticated, authenticator;
GRANT EXECUTE ON FUNCTION public.profile_photo_status_is_approved(text) TO postgres, service_role;

COMMENT ON FUNCTION public.profile_photo_status_is_approved(text) IS
  'True uniquement si le statut photo vaut approved. NULL ou absent = non approuvé.';

-- ---------------------------------------------------------------------------
-- Niveau sportif accepté à la complétion (canonique + alias historiques).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_sport_level_is_valid(p_level text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT lower(btrim(COALESCE(p_level, ''))) IN (
    'beginner',
    'intermediate',
    'confirmed',
    'expert',
    'debutant',
    'débutant',
    'intermediaire',
    'intermédiaire',
    'confirme',
    'confirmé',
    'regular'
  );
$$;

REVOKE ALL ON FUNCTION public.profile_sport_level_is_valid(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.profile_sport_level_is_valid(text) FROM anon, authenticated, authenticator;
GRANT EXECUTE ON FUNCTION public.profile_sport_level_is_valid(text) TO postgres, service_role;

-- ---------------------------------------------------------------------------
-- Sports réellement persistés : au moins une ligne, toutes avec un niveau valide.
-- Les compteurs onboarding_sports_* écrits par le client ne suffisent pas.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_has_required_sports_for_completion(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT
    p_profile_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.profile_sports ps
      WHERE ps.profile_id = p_profile_id
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.profile_sports ps
      WHERE ps.profile_id = p_profile_id
        AND NOT public.profile_sport_level_is_valid(ps.level)
    );
$$;

REVOKE ALL ON FUNCTION public.profile_has_required_sports_for_completion(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.profile_has_required_sports_for_completion(uuid) FROM anon, authenticated, authenticator;
GRANT EXECUTE ON FUNCTION public.profile_has_required_sports_for_completion(uuid) TO postgres, service_role;

COMMENT ON FUNCTION public.profile_has_required_sports_for_completion(uuid) IS
  'Complétion : au moins un sport persisté, chaque ligne avec un niveau valide.';

-- ---------------------------------------------------------------------------
-- Champs obligatoires alignés sur la garde client de complétion.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_required_fields_ready_for_completion(p_row public.profiles)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_portrait text := NULLIF(btrim(COALESCE(p_row.portrait_url, '')), '');
  v_main text := NULLIF(btrim(COALESCE(p_row.main_photo_url, '')), '');
  v_fullbody text := NULLIF(btrim(COALESCE(p_row.fullbody_url, '')), '');
BEGIN
  IF NULLIF(btrim(COALESCE(p_row.first_name, '')), '') IS NULL THEN
    RETURN false;
  END IF;
  IF p_row.birth_date IS NULL THEN
    RETURN false;
  END IF;
  IF p_row.birth_date > (CURRENT_DATE - INTERVAL '18 years') THEN
    RETURN false;
  END IF;
  IF NULLIF(btrim(COALESCE(p_row.gender, '')), '') IS NULL THEN
    RETURN false;
  END IF;
  IF NULLIF(btrim(COALESCE(p_row.looking_for, '')), '') IS NULL THEN
    RETURN false;
  END IF;
  IF char_length(btrim(COALESCE(p_row.city, ''))) < 2 THEN
    RETURN false;
  END IF;
  IF p_row.latitude IS NULL OR p_row.longitude IS NULL THEN
    RETURN false;
  END IF;
  IF p_row.latitude <> p_row.latitude OR p_row.longitude <> p_row.longitude THEN
    RETURN false;
  END IF;
  IF p_row.discovery_radius_km IS NULL
     OR p_row.discovery_radius_km NOT IN (10, 25, 50, 100) THEN
    RETURN false;
  END IF;
  IF v_portrait IS NULL AND v_main IS NULL THEN
    RETURN false;
  END IF;
  IF v_fullbody IS NULL THEN
    RETURN false;
  END IF;
  IF NOT public.profile_has_required_sports_for_completion(p_row.id) THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.profile_required_fields_ready_for_completion(public.profiles) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.profile_required_fields_ready_for_completion(public.profiles) FROM anon, authenticated, authenticator;
GRANT EXECUTE ON FUNCTION public.profile_required_fields_ready_for_completion(public.profiles) TO postgres, service_role;

-- ---------------------------------------------------------------------------
-- Prêt pour complétion : photos approved + champs obligatoires.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_is_ready_for_completion_flags(p_row public.profiles)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT
    public.profile_photo_status_is_approved(p_row.photo1_status)
    AND public.profile_photo_status_is_approved(p_row.photo2_status)
    AND public.profile_required_fields_ready_for_completion(p_row);
$$;

REVOKE ALL ON FUNCTION public.profile_is_ready_for_completion_flags(public.profiles) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.profile_is_ready_for_completion_flags(public.profiles) FROM anon, authenticated, authenticator;
GRANT EXECUTE ON FUNCTION public.profile_is_ready_for_completion_flags(public.profiles) TO postgres, service_role;

COMMENT ON FUNCTION public.profile_is_ready_for_completion_flags(public.profiles) IS
  'True seulement si photo1 et photo2 sont approved et si les champs obligatoires sont présents.';

-- ---------------------------------------------------------------------------
-- Trigger : INSERT / UPDATE / UPSERT des trois flags.
-- Doit s'exécuter après trg_profiles_protect_photo_publication (ordre alphabétique
-- trg_profiles_z_*) pour lire les statuts déjà gelés par 168.
-- SECURITY DEFINER sert uniquement à lire profile_sports malgré la RLS.
-- Le rôle appelant n'est jamais déduit de current_user (qui devient le owner).
-- Un flag déjà true reste true. Tout passage false/null → true exige la validation.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_profile_completion_flags()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  jwt_role text := lower(btrim(COALESCE(auth.role(), '')));
  session_role text := lower(btrim(COALESCE(session_user::text, '')));
  raising_flag boolean := false;
BEGIN
  -- Exemption serveur uniquement via JWT ou session_user.
  -- Le propriétaire DEFINER n'est pas utilisé pour reconnaître l'appelant.
  IF jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;
  IF jwt_role = '' AND session_role IN ('postgres', 'supabase_admin', 'supabase_auth_admin') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    raising_flag :=
      NEW.profile_completed IS TRUE
      OR NEW.onboarding_completed IS TRUE
      OR NEW.onboarding_done IS TRUE;
  ELSE
    raising_flag :=
      (NEW.profile_completed IS TRUE AND OLD.profile_completed IS DISTINCT FROM TRUE)
      OR (NEW.onboarding_completed IS TRUE AND OLD.onboarding_completed IS DISTINCT FROM TRUE)
      OR (NEW.onboarding_done IS TRUE AND OLD.onboarding_done IS DISTINCT FROM TRUE);
  END IF;

  IF NOT raising_flag THEN
    RETURN NEW;
  END IF;

  IF NOT public.profile_is_ready_for_completion_flags(NEW) THEN
    RAISE EXCEPTION 'profile_not_ready_for_completion'
      USING ERRCODE = '23514',
            HINT = 'Les deux photos doivent être approved côté serveur et les champs obligatoires doivent être présents.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_profile_completion_flags() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enforce_profile_completion_flags() FROM anon;
REVOKE ALL ON FUNCTION public.enforce_profile_completion_flags() FROM authenticated;
REVOKE ALL ON FUNCTION public.enforce_profile_completion_flags() FROM authenticator;

DROP TRIGGER IF EXISTS trg_profiles_z_enforce_completion_flags ON public.profiles;
CREATE TRIGGER trg_profiles_z_enforce_completion_flags
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_profile_completion_flags();

COMMENT ON FUNCTION public.enforce_profile_completion_flags() IS
  'JWT authenticated/anon : refuse tout passage d''un flag de complétion à true sans photos approved et champs obligatoires. current_user n''identifie pas l''appelant. Les flags déjà true ne sont pas réécrits.';

COMMENT ON TRIGGER trg_profiles_z_enforce_completion_flags ON public.profiles IS
  'Après le gel photo 168 : contrôle INSERT/UPDATE des trois flags de complétion.';
