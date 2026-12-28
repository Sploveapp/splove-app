-- Production reconciliation: 2026-12-28
-- CANDIDAT NON DEPLOYE - ne pas rejouer automatiquement.
-- Teste avec 170 a 175 sur copie isolee du schema de production.
-- Tests SQL inscription et lecture Storage reussis.
-- Deux anciens champs absents retires du trigger.
-- Deploiement Edge et compatibilite iOS encore a valider.
-- ROLLBACK volontaire pour toute simulation.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id = 'profile-photos'
  ) THEN
    RAISE EXCEPTION 'BUCKET_ABSENT';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name IN (
        'portrait_photo_status',
        'photo_verification_status'
      )
  ) THEN
    RAISE EXCEPTION 'SCHEMA_INATTENDU';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.moderation_staff (
  user_id uuid PRIMARY KEY
    REFERENCES public.profiles(id) ON DELETE CASCADE
);

ALTER TABLE public.moderation_staff ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.moderation_staff FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.moderation_staff TO authenticated;

-- Sécurisation Storage profile-photos, publication profil et file modération.
-- Correctifs post-audit (statuts dérivés, URLs approuvées, DELETE alias, feed_profiles figé).
--
-- Ne remplace pas public.get_discover_feed_alive : le fil Move hérite de public.feed_profiles.
-- moderate-photo / review-profile-photo : service_role uniquement (clé jamais côté client).
-- Concurrence upload / DELETE / SHA / publication : voir commentaire fin de fichier.
-- Préparée pour revue. Ne pas exécuter ni déployer sans validation explicite.

-- ---------------------------------------------------------------------------
-- Visibilité profil pour JWT authenticated : réplique explicite des policies 114
-- (profiles_select_own + profiles_select_discover_peers) via auth.uid() — sans
-- set_config(row_security) ni lecture implicite RLS invocateur.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_authenticated_may_access_profile(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
  SELECT CASE
    WHEN p_profile_id IS NULL THEN false
    WHEN COALESCE(auth.role(), '') = 'service_role' THEN true
    WHEN auth.uid() IS NULL THEN false
    WHEN p_profile_id = auth.uid() THEN true
    ELSE EXISTS (
      SELECT 1
      FROM public.profiles AS p
      WHERE p.id = p_profile_id
        AND p.id IS DISTINCT FROM auth.uid()
        AND (
          COALESCE(p.profile_completed, false) = true
          OR COALESCE(p.onboarding_done, false) = true
          OR COALESCE(p.onboarding_completed, false) = true
        )
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.profile_authenticated_may_access_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.profile_authenticated_may_access_profile(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.profile_authenticated_may_access_profile(uuid) IS
  'Aligné sur 114 profiles_select_own / profiles_select_discover_peers (auth.uid(), pas RLS implicite).';

-- ---------------------------------------------------------------------------
-- Auth : feed_profiles ne peut pas lire auth.users (150). Anti-oracle : même
-- périmètre que profile_authenticated_may_access_profile avant lecture auth.users.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_linked_auth_user_exists(p_profile_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  jwt_role text := COALESCE(auth.role(), '');
BEGIN
  IF p_profile_id IS NULL THEN
    RETURN false;
  END IF;

  IF jwt_role = 'service_role' THEN
    RETURN EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = p_profile_id);
  END IF;

  IF NOT public.profile_authenticated_may_access_profile(p_profile_id) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = p_profile_id);
END;
$$;

REVOKE ALL ON FUNCTION public.profile_linked_auth_user_exists(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.profile_linked_auth_user_exists(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.profile_linked_auth_user_exists(uuid) IS
  'auth.users actif si le profil est accessible (règles 114 explicites). Bloque les sondes RPC hors périmètre.';

-- ---------------------------------------------------------------------------
-- Chemin d'objet extrait d'une URL stockée ou d'un chemin brut (?v= ignoré).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_photo_object_path(stored text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT NULLIF(
    CASE
      WHEN stored IS NULL OR btrim(stored) = '' THEN NULL
      WHEN split_part(split_part(btrim(stored), '?', 1), '/profile-photos/', 2) <> '' THEN
        split_part(split_part(btrim(stored), '?', 1), '/profile-photos/', 2)
      WHEN position('://' IN split_part(btrim(stored), '?', 1)) = 0 THEN
        regexp_replace(split_part(btrim(stored), '?', 1), '^/+', '')
      ELSE NULL
    END,
    ''
  );
$$;

REVOKE ALL ON FUNCTION public.profile_photo_object_path(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.profile_photo_object_path(text) TO authenticated, service_role;

COMMENT ON FUNCTION public.profile_photo_object_path(text) IS
  'Extrait le chemin objet bucket profile-photos depuis une URL publique/signée ou un chemin brut.';

-- ---------------------------------------------------------------------------
-- Objet Storage = photo principale approuvée du titulaire (slot 1 ou 2).
-- Exige : slot approuvé, chemin extrait = name, dossier = profiles.id (pas d''alias cross-user).
-- Galerie photo_3..5 : hors modération → jamais peer-readable via cette fonction.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_photo_storage_object_is_approved_primary(
  p_profile_id uuid,
  p_object_name text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, storage
AS $$
DECLARE
  jwt_role text := COALESCE(auth.role(), '');
  v_folder text;
  v_approved boolean;
BEGIN
  IF p_profile_id IS NULL OR p_object_name IS NULL OR btrim(p_object_name) = '' THEN
    RETURN false;
  END IF;
  IF position('..' IN p_object_name) > 0 THEN
    RETURN false;
  END IF;

  v_folder := (storage.foldername(p_object_name))[1];
  IF v_folder IS NULL OR v_folder <> p_profile_id::text THEN
    RETURN false;
  END IF;

  IF jwt_role <> 'service_role' THEN
    IF NOT public.profile_authenticated_may_access_profile(p_profile_id) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = p_profile_id
      AND p.id::text = v_folder
      AND (
        (
          COALESCE(p.photo1_status, 'pending') = 'approved'
          AND public.profile_photo_object_path(p.portrait_url) = p_object_name
        )
        OR (
          COALESCE(p.photo1_status, 'pending') = 'approved'
          AND public.profile_photo_object_path(p.main_photo_url) = p_object_name
        )
        OR (
          COALESCE(p.photo1_status, 'pending') = 'approved'
          AND public.profile_photo_object_path(p.avatar_url) = p_object_name
        )
        OR (
          COALESCE(p.photo1_status, 'pending') = 'approved'
          AND public.profile_photo_object_path(p.portrait_path) = p_object_name
        )
        OR (
          COALESCE(p.photo2_status, 'pending') = 'approved'
          AND public.profile_photo_object_path(p.fullbody_url) = p_object_name
        )
        OR (
          COALESCE(p.photo2_status, 'pending') = 'approved'
          AND public.profile_photo_object_path(p.fullbody_path) = p_object_name
        )
        OR (
          COALESCE(p.photo2_status, 'pending') = 'approved'
          AND public.profile_photo_object_path(p.photo2_path) = p_object_name
        )
        OR (
          COALESCE(p.photo2_status, 'pending') = 'approved'
          AND public.profile_photo_object_path(p.activity_photo_path) = p_object_name
        )
      )
  )
  INTO v_approved;

  RETURN COALESCE(v_approved, false);
END;
$$;

REVOKE ALL ON FUNCTION public.profile_photo_storage_object_is_approved_primary(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.profile_photo_storage_object_is_approved_primary(uuid, text)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Storage profile-photos : seules policies du dépôt = 011 (remplacées ici) + 168.
-- Propriété : storage.objects.owner (uuid, schéma Storage Supabase — pas de colonne
-- owner_id dans ce dépôt). owner IS NOT NULL requis pour accès client.
-- BLOCAGE documenté : objets historiques ou uploads service_role laissant owner NULL
-- ne sont pas accessibles en JWT authenticated tant qu''aucun backfill owner n''est
-- fait (hors périmètre 168 — pas de mécanisme de confiance inventé).
-- ---------------------------------------------------------------------------
-- Storage : bucket privé ; lecture cross-user = photos principales approuvées uniquement.
-- ---------------------------------------------------------------------------
UPDATE storage.buckets
SET public = false
WHERE id = 'profile-photos';

DROP POLICY IF EXISTS "Allow authenticated uploads" ON storage.objects;
DROP POLICY IF EXISTS "Allow public read" ON storage.objects;
DROP POLICY IF EXISTS "Allow users delete own files" ON storage.objects;
DROP POLICY IF EXISTS "Public read access for profile photos" ON storage.objects;
DROP POLICY IF EXISTS "profile-photos: delete own" ON storage.objects;
DROP POLICY IF EXISTS "profile-photos: update own" ON storage.objects;
DROP POLICY IF EXISTS "profile_photos_update_own" ON storage.objects;
DROP POLICY IF EXISTS "profile_photos_delete_own" ON storage.objects;
DROP POLICY IF EXISTS "profile_photos_public_read" ON storage.objects;

DROP POLICY IF EXISTS "profile_photos_select_approved" ON storage.objects;
CREATE POLICY "profile_photos_select_approved"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'profile-photos'
    AND owner IS NOT NULL
    AND owner::text = (storage.foldername(name))[1]
    AND (storage.foldername(name))[1] IS DISTINCT FROM (auth.uid())::text
    AND EXISTS (
      SELECT 1
      FROM public.profiles AS p
      WHERE p.id = owner
        AND p.id::text = (storage.foldername(name))[1]
        AND p.id IS DISTINCT FROM auth.uid()
        AND public.profile_authenticated_may_access_profile(p.id)
        AND public.profile_photo_storage_object_is_approved_primary(p.id, name)
    )
  );

DROP POLICY IF EXISTS "profile_photos_select_own" ON storage.objects;
CREATE POLICY "profile_photos_select_own"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'profile-photos'
    AND owner IS NOT NULL
    AND owner = auth.uid()
    AND (storage.foldername(name))[1] = (auth.uid())::text
  );

DROP POLICY IF EXISTS "profile_photos_insert_own" ON storage.objects;
CREATE POLICY "profile_photos_insert_own"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'profile-photos'
    AND owner IS NOT NULL
    AND owner = auth.uid()
    AND (storage.foldername(name))[1] = (auth.uid())::text
    AND position('..' IN name) = 0
    AND btrim(name) <> ''
  );

DROP POLICY IF EXISTS "profile_photos_delete_own_non_approved" ON storage.objects;
CREATE POLICY "profile_photos_delete_own_non_approved"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'profile-photos'
    AND owner IS NOT NULL
    AND owner = auth.uid()
    AND (storage.foldername(name))[1] = (auth.uid())::text
    AND NOT public.profile_photo_storage_object_is_approved_primary(auth.uid(), name)
  );

-- ---------------------------------------------------------------------------
-- Publication profil — ordre PostgreSQL BEFORE INSERT / BEFORE UPDATE (tous champs) :
--   trg_profiles_ensure_referral_code (076)
--   trg_profiles_enforce_min_age (037)
--   trg_profiles_main_photo_from_portrait (165) — avant gel des URLs
--   trg_profiles_protect_photo_publication (168)
--   trg_profiles_protect_premium_columns (155)
-- trg_profiles_sync_from_photo_slots (058) : INSERT ou UPDATE lorsque photo1_status /
-- photo2_status sont dans la liste des colonnes mises à jour ; pas de priorité « OF »
-- distincte — s''exécute en ordre alphabétique avec les autres si l''événement correspond.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_profile_photo_publication()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  jwt_role text := COALESCE(auth.role(), '');
BEGIN
  IF jwt_role = 'service_role'
     OR (jwt_role = '' AND current_user IN ('postgres', 'supabase_admin', 'supabase_auth_admin'))
  THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.photo1_status := 'pending';
    NEW.photo2_status := 'pending';
    
    NEW.body_photo_status := 'pending';
    
    NEW.photo_moderation_overall := 'pending';
    NEW.is_under_review := false;
    NEW.moderation_strikes_count := 0;
    NEW.portrait_rejection_code := NULL;
    NEW.body_rejection_code := NULL;
    RETURN NEW;
  END IF;

  NEW.photo1_status := OLD.photo1_status;
  NEW.photo2_status := OLD.photo2_status;
  
  NEW.body_photo_status := OLD.body_photo_status;
  
  NEW.photo_moderation_overall := OLD.photo_moderation_overall;
  NEW.is_under_review := OLD.is_under_review;
  NEW.portrait_rejection_code := OLD.portrait_rejection_code;
  NEW.body_rejection_code := OLD.body_rejection_code;
  NEW.moderation_strikes_count := OLD.moderation_strikes_count;

  -- Slot 1 approuvé : références inchangées (chaîne complète — pas uniquement le chemin extrait).
  IF OLD.photo1_status = 'approved' THEN
    NEW.portrait_url := OLD.portrait_url;
    NEW.main_photo_url := OLD.main_photo_url;
    NEW.avatar_url := OLD.avatar_url;
    NEW.portrait_path := OLD.portrait_path;
  END IF;

  IF OLD.photo2_status = 'approved' THEN
    NEW.fullbody_url := OLD.fullbody_url;
    NEW.fullbody_path := OLD.fullbody_path;
    NEW.photo2_path := OLD.photo2_path;
    NEW.activity_photo_path := OLD.activity_photo_path;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_profile_photo_publication() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_profiles_protect_photo_publication ON public.profiles;
CREATE TRIGGER trg_profiles_protect_photo_publication
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profile_photo_publication();

COMMENT ON FUNCTION public.protect_profile_photo_publication() IS
  'JWT utilisateur : gel modération + références complètes des photos principales approuvées.';

-- ---------------------------------------------------------------------------
-- feed_profiles : colonnes identiques à la vue existante (pas SELECT p.*), filtre Move =
-- compte auth actif + photo1 ET photo2 approuvées (renforce 145 qui ne filtrait que photo1).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_select_list text;
BEGIN
  SELECT string_agg(format('p.%I', a.attname), ', ' ORDER BY a.attnum)
  INTO v_select_list
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'feed_profiles'
    AND a.attnum > 0
    AND NOT a.attisdropped;

  IF v_select_list IS NULL OR btrim(v_select_list) = '' THEN
    RAISE EXCEPTION '168: public.feed_profiles doit exister (migrations 145+).';
  END IF;

  EXECUTE format(
    $view$
CREATE OR REPLACE VIEW public.feed_profiles
WITH (security_invoker = true) AS
SELECT %s
FROM public.profiles p
WHERE public.profile_linked_auth_user_exists(p.id)
  AND COALESCE(p.photo1_status, 'pending') = 'approved'
  AND COALESCE(p.photo2_status, 'pending') = 'approved'
$view$,
    v_select_list
  );
END $$;

COMMENT ON VIEW public.feed_profiles IS
  'Profils Discover : auth.users actif + deux photos principales approuvées (colonnes figées — pas de p.*).';

GRANT SELECT ON public.feed_profiles TO authenticated;

-- ---------------------------------------------------------------------------
-- File modération : lecture staff ; plus d''UPDATE client ; RPC historique neutralisée.
-- Revue humaine : Edge Function review-profile-photo (service_role uniquement).
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS photo_moderation_results_staff_update ON public.photo_moderation_results;

REVOKE UPDATE ON TABLE public.photo_moderation_results FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS moderation_staff_self_select ON public.moderation_staff;
CREATE POLICY moderation_staff_self_select
  ON public.moderation_staff
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

COMMENT ON POLICY moderation_staff_self_select ON public.moderation_staff IS
  'Permet à RLS photo_moderation_results_staff_select de vérifier l''appartenance staff (lecture de sa propre ligne uniquement).';

DROP POLICY IF EXISTS photo_moderation_results_staff_select ON public.photo_moderation_results;
CREATE POLICY photo_moderation_results_staff_select
  ON public.photo_moderation_results FOR SELECT
  TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.moderation_staff ms WHERE ms.user_id = auth.uid())
  );



CREATE OR REPLACE FUNCTION public.moderation_resolve_photo_result(
  p_result_id uuid,
  p_decision text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'deprecated_use_review_profile_photo_edge'
    USING ERRCODE = 'P0001',
          HINT = 'Invoke the review-profile-photo Edge Function with the service_role key (server only).';
END;
$$;

REVOKE ALL ON FUNCTION public.moderation_resolve_photo_result(uuid, text) FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.moderation_resolve_photo_result(uuid, text) IS
  'DÉPRÉCIÉ — utiliser l''Edge Function review-profile-photo (service_role). Ne publie plus depuis le client.';

-- ---------------------------------------------------------------------------
-- Concurrence (non résolu dans cette migration — Edge Functions inchangées) :
-- • DELETE Storage d''un objet candidat pendant le double/triple SHA de moderate-photo
--   peut invalider hashMatches et bloquer ou revert la publication.
-- • UPDATE profiles concurrent (service_role vs client) : verrou optimiste url/statut côté Edge.
-- • Remplacement Storage + publication : upsert interdit client ; nouveaux chemins uniquement.
-- Surveillance : logs moderate-photo (bytes_changed_after_write) et review-profile-photo (hash_mismatch).
-- ---------------------------------------------------------------------------
ROLLBACK;
