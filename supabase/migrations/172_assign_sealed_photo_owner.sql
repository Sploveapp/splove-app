-- Association sécurisée des photos scellées créées par service_role.
-- Préparée pour revue. Ne pas exécuter ni déployer sans validation explicite.
-- Ne modifie pas les migrations 168 à 171.
-- Ne rend pas le bucket public. N'autorise jamais la lecture globale des objets owner NULL.
-- Conserve les protections INSERT / UPDATE / DELETE des objets scellés (171).
-- Le propriétaire n'est jamais déduit du seul nom de dossier : il vient d'une
-- soumission photo_moderation_results liée au profil, au slot, au result_id et à l'empreinte.

-- ---------------------------------------------------------------------------
-- Chemin scellé canonique :
--   {user_uuid}/seal_s{1|2}_{result_id_sans_tirets}_{sha16}
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.profile_photo_name_is_sealed(p_name text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE(p_name, '') ~* '(^|/)seal_s[12]_';
$$;

CREATE OR REPLACE FUNCTION public.profile_photo_parse_sealed_path(p_name text)
RETURNS TABLE (
  user_id uuid,
  photo_slot integer,
  result_id uuid,
  sha16 text
)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_name text := lower(btrim(COALESCE(p_name, '')));
  v_user text;
  v_slot text;
  v_result text;
  v_sha text;
BEGIN
  IF v_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/seal_s[12]_[0-9a-f]{32}_[0-9a-f]{16}$' THEN
    RETURN;
  END IF;
  v_user := split_part(v_name, '/', 1);
  v_slot := substring(split_part(v_name, '/', 2) FROM 'seal_s([12])_');
  v_result := substring(split_part(v_name, '/', 2) FROM 'seal_s[12]_([0-9a-f]{32})_');
  v_sha := right(v_name, 16);
  user_id := v_user::uuid;
  photo_slot := v_slot::integer;
  result_id := (
    substr(v_result, 1, 8) || '-' ||
    substr(v_result, 9, 4) || '-' ||
    substr(v_result, 13, 4) || '-' ||
    substr(v_result, 17, 4) || '-' ||
    substr(v_result, 21, 12)
  )::uuid;
  sha16 := v_sha;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.sealed_profile_photo_submission_owner(p_name text)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_parsed record;
  v_owner uuid;
BEGIN
  SELECT * INTO v_parsed FROM public.profile_photo_parse_sealed_path(p_name);
  IF v_parsed.user_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT r.user_id
    INTO v_owner
  FROM public.photo_moderation_results r
  WHERE r.id = v_parsed.result_id
    AND r.user_id = v_parsed.user_id
    AND r.photo_slot = v_parsed.photo_slot
    AND left(lower(COALESCE(r.provider_labels->>'content_sha256', '')), 16) = v_parsed.sha16;

  IF v_owner IS NULL THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_owner) THEN
    RETURN NULL;
  END IF;
  RETURN v_owner;
END;
$$;

REVOKE ALL ON FUNCTION public.profile_photo_name_is_sealed(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.profile_photo_parse_sealed_path(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sealed_profile_photo_submission_owner(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.profile_photo_name_is_sealed(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.profile_photo_parse_sealed_path(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.sealed_profile_photo_submission_owner(text) TO service_role;

COMMENT ON FUNCTION public.sealed_profile_photo_submission_owner(text) IS
  'Propriétaire d''un sceau uniquement si une soumission authentique lie profil, slot, result_id et empreinte.';

CREATE OR REPLACE FUNCTION public.sealed_profile_photo_owner_is_consistent(
  p_user_id uuid,
  p_storage_path text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, storage
AS $$
DECLARE
  v_submission_owner uuid;
  v_owner uuid;
  v_owner_id text;
BEGIN
  IF p_user_id IS NULL OR p_storage_path IS NULL OR btrim(p_storage_path) = '' THEN
    RETURN false;
  END IF;

  v_submission_owner := public.sealed_profile_photo_submission_owner(p_storage_path);
  IF v_submission_owner IS NULL OR v_submission_owner IS DISTINCT FROM p_user_id THEN
    RETURN false;
  END IF;
  IF (storage.foldername(p_storage_path))[1] IS DISTINCT FROM p_user_id::text THEN
    RETURN false;
  END IF;

  SELECT o.owner, o.owner_id
    INTO v_owner, v_owner_id
  FROM storage.objects o
  WHERE o.bucket_id = 'profile-photos'
    AND o.name = p_storage_path;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  RETURN v_owner IS NOT NULL
     AND v_owner = p_user_id
     AND v_owner_id IS NOT NULL
     AND v_owner_id = p_user_id::text;
END;
$$;

REVOKE ALL ON FUNCTION public.sealed_profile_photo_owner_is_consistent(uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sealed_profile_photo_owner_is_consistent(uuid, text)
  TO service_role;

-- ---------------------------------------------------------------------------
-- Enregistre la soumission AVANT le scellement automatique, pour que le
-- trigger puisse lier l'objet à result_id / slot / empreinte.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_photo_moderation_submission_for_seal(
  p_result_id uuid,
  p_user_id uuid,
  p_photo_slot integer,
  p_storage_path text,
  p_status text,
  p_sha256 text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_existing public.photo_moderation_results%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_result_id IS NULL OR p_user_id IS NULL OR p_photo_slot NOT IN (1, 2) THEN
    RAISE EXCEPTION 'invalid_payload';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('approved', 'pending_review', 'rejected') THEN
    RAISE EXCEPTION 'invalid_decision';
  END IF;
  IF p_storage_path IS NULL OR btrim(p_storage_path) = '' OR COALESCE(p_sha256, '') = '' THEN
    RAISE EXCEPTION 'invalid_payload';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_user_id) THEN
    RAISE EXCEPTION 'sealed_profile_missing';
  END IF;

  SELECT * INTO v_existing FROM public.photo_moderation_results WHERE id = p_result_id;
  IF FOUND THEN
    IF v_existing.user_id IS DISTINCT FROM p_user_id
       OR v_existing.photo_slot IS DISTINCT FROM p_photo_slot
       OR v_existing.storage_path IS DISTINCT FROM p_storage_path
       OR left(lower(COALESCE(v_existing.provider_labels->>'content_sha256', '')), 16)
          IS DISTINCT FROM left(lower(p_sha256), 16) THEN
      RAISE EXCEPTION 'sealed_submission_mismatch' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object('ok', true, 'result_id', p_result_id, 'created', false);
  END IF;

  INSERT INTO public.photo_moderation_results (
    id, user_id, photo_slot, storage_path, status, provider, provider_labels
  ) VALUES (
    p_result_id, p_user_id, p_photo_slot, p_storage_path, p_status, 'sightengine',
    jsonb_build_object('content_sha256', lower(p_sha256), 'seal_preregistered', true)
  );

  RETURN jsonb_build_object('ok', true, 'result_id', p_result_id, 'created', true);
END;
$$;

REVOKE ALL ON FUNCTION public.register_photo_moderation_submission_for_seal(uuid, uuid, integer, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_photo_moderation_submission_for_seal(uuid, uuid, integer, text, text, text)
  TO service_role;

-- ---------------------------------------------------------------------------
-- Attribution : service_role uniquement. Le propriétaire vient de la soumission.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_sealed_profile_photo_owner(
  p_storage_path text,
  p_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, storage
AS $$
DECLARE
  v_submission_owner uuid;
  v_owner uuid;
  v_owner_id text;
  v_updated integer := 0;
BEGIN
  IF COALESCE(auth.role(), '') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR p_storage_path IS NULL OR btrim(p_storage_path) = '' THEN
    RAISE EXCEPTION 'invalid_payload';
  END IF;

  v_submission_owner := public.sealed_profile_photo_submission_owner(p_storage_path);
  IF v_submission_owner IS NULL THEN
    RAISE EXCEPTION 'sealed_submission_missing';
  END IF;
  IF v_submission_owner IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'sealed_owner_mismatch' USING ERRCODE = '42501';
  END IF;
  IF (storage.foldername(p_storage_path))[1] IS DISTINCT FROM p_user_id::text THEN
    RAISE EXCEPTION 'sealed_path_invalid';
  END IF;

  SELECT o.owner, o.owner_id
    INTO v_owner, v_owner_id
  FROM storage.objects o
  WHERE o.bucket_id = 'profile-photos'
    AND o.name = p_storage_path
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'sealed_object_missing';
  END IF;
  IF v_owner IS NOT NULL AND v_owner IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'sealed_owner_mismatch' USING ERRCODE = '42501';
  END IF;
  IF v_owner_id IS NOT NULL AND btrim(v_owner_id) <> '' AND v_owner_id IS DISTINCT FROM p_user_id::text THEN
    RAISE EXCEPTION 'sealed_owner_mismatch' USING ERRCODE = '42501';
  END IF;

  UPDATE storage.objects
     SET owner = p_user_id,
         owner_id = p_user_id::text
   WHERE bucket_id = 'profile-photos'
     AND name = p_storage_path
     AND (owner IS NULL OR owner = p_user_id)
     AND (owner_id IS NULL OR btrim(owner_id) = '' OR owner_id = p_user_id::text);
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RAISE EXCEPTION 'sealed_owner_assign_failed';
  END IF;

  IF NOT public.sealed_profile_photo_owner_is_consistent(p_user_id, p_storage_path) THEN
    RAISE EXCEPTION 'sealed_owner_mismatch' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'storage_path', p_storage_path,
    'owner', p_user_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_sealed_profile_photo_owner(text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sealed_profile_photo_owner(text, uuid)
  TO service_role;

COMMENT ON FUNCTION public.claim_sealed_profile_photo_owner(text, uuid) IS
  'Associe un sceau à la soumission authentique. Réservé à service_role.';

-- ---------------------------------------------------------------------------
-- Trigger : refuse authenticated/anon. N'attribue un sceau que via soumission.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_sealed_profile_photo_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, storage
AS $$
DECLARE
  v_role text := COALESCE(auth.role(), '');
  v_submission_owner uuid;
BEGIN
  IF NEW.bucket_id IS DISTINCT FROM 'profile-photos' THEN
    RETURN NEW;
  END IF;
  IF NOT public.profile_photo_name_is_sealed(NEW.name) THEN
    RETURN NEW;
  END IF;

  IF v_role IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_role IS DISTINCT FROM 'service_role'
     AND session_user::text NOT IN ('postgres', 'supabase_admin', 'supabase_storage_admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  v_submission_owner := public.sealed_profile_photo_submission_owner(NEW.name);
  IF v_submission_owner IS NULL THEN
    RAISE EXCEPTION 'sealed_submission_missing';
  END IF;
  IF (storage.foldername(NEW.name))[1] IS DISTINCT FROM v_submission_owner::text THEN
    RAISE EXCEPTION 'sealed_path_invalid';
  END IF;
  IF NEW.owner IS NOT NULL AND NEW.owner IS DISTINCT FROM v_submission_owner THEN
    RAISE EXCEPTION 'sealed_owner_mismatch' USING ERRCODE = '42501';
  END IF;
  IF NEW.owner_id IS NOT NULL AND btrim(NEW.owner_id) <> '' AND NEW.owner_id IS DISTINCT FROM v_submission_owner::text THEN
    RAISE EXCEPTION 'sealed_owner_mismatch' USING ERRCODE = '42501';
  END IF;

  NEW.owner := v_submission_owner;
  NEW.owner_id := v_submission_owner::text;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_sealed_profile_photo_owner() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_storage_assign_sealed_profile_photo_owner ON storage.objects;
CREATE TRIGGER trg_storage_assign_sealed_profile_photo_owner
  BEFORE INSERT OR UPDATE ON storage.objects
  FOR EACH ROW
  EXECUTE FUNCTION public.assign_sealed_profile_photo_owner();

CREATE OR REPLACE FUNCTION public.protect_sealed_profile_photo_publication()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, storage
AS $$
DECLARE
  v_paths text[];
  v_path text;
  v_owner uuid;
BEGIN
  v_paths := ARRAY[
    public.profile_photo_object_path(NEW.portrait_url),
    public.profile_photo_object_path(NEW.main_photo_url),
    public.profile_photo_object_path(NEW.avatar_url),
    public.profile_photo_object_path(NEW.portrait_path),
    public.profile_photo_object_path(NEW.fullbody_url),
    public.profile_photo_object_path(NEW.fullbody_path),
    public.profile_photo_object_path(NEW.photo2_path),
    public.profile_photo_object_path(NEW.activity_photo_path)
  ];

  FOREACH v_path IN ARRAY v_paths LOOP
    IF v_path IS NULL OR NOT public.profile_photo_name_is_sealed(v_path) THEN
      CONTINUE;
    END IF;
    v_owner := public.sealed_profile_photo_submission_owner(v_path);
    IF v_owner IS NULL OR v_owner IS DISTINCT FROM NEW.id THEN
      RAISE EXCEPTION 'sealed_owner_mismatch' USING ERRCODE = '42501';
    END IF;
    IF NOT public.sealed_profile_photo_owner_is_consistent(NEW.id, v_path) THEN
      RAISE EXCEPTION 'sealed_owner_mismatch' USING ERRCODE = '42501';
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_sealed_profile_photo_publication() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_profiles_zz_require_sealed_owner ON public.profiles;
CREATE TRIGGER trg_profiles_zz_require_sealed_owner
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_sealed_profile_photo_publication();

-- Commit auto : si la soumission a été pré-enregistrée pour le sceau, ne pas réinsérer.
CREATE OR REPLACE FUNCTION public.moderate_photo_commit(
  p_result_id uuid,
  p_user_id uuid,
  p_photo_slot integer,
  p_storage_path text,
  p_status text,
  p_provider text,
  p_provider_labels jsonb,
  p_risk_score numeric,
  p_decision_reason text,
  p_publish_storage_path text,
  p_publish_url text,
  p_expected_status text,
  p_expected_url text,
  p_write_profile boolean,
  p_profile_status text,
  p_rejection_code text,
  p_previous_strikes integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_live_status text;
  v_live_url text;
  v_updated integer := 0;
  v_sha text;
  v_existing public.photo_moderation_results%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_result_id IS NULL OR p_user_id IS NULL OR p_photo_slot NOT IN (1, 2) THEN
    RAISE EXCEPTION 'invalid_payload';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('approved', 'pending_review', 'rejected') THEN
    RAISE EXCEPTION 'invalid_decision';
  END IF;
  IF p_storage_path IS NULL OR btrim(p_storage_path) = '' THEN
    RAISE EXCEPTION 'invalid_payload';
  END IF;

  PERFORM public.lock_photo_moderation_slot(p_user_id, p_photo_slot);

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile_read_failed';
  END IF;

  IF p_photo_slot = 1 THEN
    v_live_status := v_profile.photo1_status;
    v_live_url := v_profile.portrait_url;
  ELSE
    v_live_status := v_profile.photo2_status;
    v_live_url := v_profile.fullbody_url;
  END IF;

  IF p_write_profile THEN
    IF COALESCE(v_live_status, 'pending') IS DISTINCT FROM COALESCE(p_expected_status, 'pending')
       OR v_live_url IS DISTINCT FROM p_expected_url THEN
      RAISE EXCEPTION 'concurrent_profile_change';
    END IF;
  END IF;

  v_sha := COALESCE(p_provider_labels->>'content_sha256', '');
  IF p_status = 'approved' AND p_write_profile THEN
    IF p_publish_storage_path IS DISTINCT FROM public.photo_moderation_sealed_path(
      p_user_id, p_photo_slot, p_result_id, v_sha
    ) THEN
      RAISE EXCEPTION 'publish_path_mismatch';
    END IF;
    IF public.profile_photo_object_path(p_publish_url) IS DISTINCT FROM p_publish_storage_path THEN
      RAISE EXCEPTION 'publish_path_mismatch';
    END IF;
    IF NOT public.sealed_profile_photo_owner_is_consistent(p_user_id, p_publish_storage_path) THEN
      RAISE EXCEPTION 'sealed_owner_mismatch' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT * INTO v_existing FROM public.photo_moderation_results WHERE id = p_result_id FOR UPDATE;
  IF FOUND THEN
    IF v_existing.user_id IS DISTINCT FROM p_user_id
       OR v_existing.photo_slot IS DISTINCT FROM p_photo_slot
       OR v_existing.storage_path IS DISTINCT FROM p_storage_path THEN
      RAISE EXCEPTION 'sealed_submission_mismatch' USING ERRCODE = '42501';
    END IF;
    UPDATE public.photo_moderation_results
       SET status = p_status,
           provider = p_provider,
           provider_labels = COALESCE(p_provider_labels, '{}'::jsonb) || jsonb_build_object(
             'publish_storage_path', p_publish_storage_path,
             'checked_storage_path', p_storage_path
           ),
           risk_score = p_risk_score,
           decision_reason = p_decision_reason
     WHERE id = p_result_id;
  ELSE
    INSERT INTO public.photo_moderation_results (
      id, user_id, photo_slot, storage_path, status, provider, provider_labels,
      risk_score, decision_reason
    ) VALUES (
      p_result_id, p_user_id, p_photo_slot, p_storage_path, p_status, p_provider,
      COALESCE(p_provider_labels, '{}'::jsonb) || jsonb_build_object(
        'publish_storage_path', p_publish_storage_path,
        'checked_storage_path', p_storage_path
      ),
      p_risk_score, p_decision_reason
    );
  END IF;

  IF p_write_profile THEN
    IF p_photo_slot = 1 THEN
      UPDATE public.profiles
      SET
        photo1_status = COALESCE(p_profile_status, p_status),
        portrait_rejection_code = CASE
          WHEN COALESCE(p_profile_status, p_status) = 'rejected' THEN p_rejection_code
          WHEN COALESCE(p_profile_status, p_status) = 'approved' THEN NULL
          ELSE portrait_rejection_code
        END,
        portrait_url = CASE WHEN p_status = 'approved' THEN p_publish_url ELSE portrait_url END,
        main_photo_url = CASE WHEN p_status = 'approved' THEN p_publish_url ELSE main_photo_url END,
        avatar_url = CASE WHEN p_status = 'approved' THEN p_publish_url ELSE avatar_url END,
        portrait_path = CASE WHEN p_status = 'approved' THEN p_publish_url ELSE portrait_path END,
        moderation_strikes_count = CASE
          WHEN COALESCE(p_profile_status, p_status) = 'rejected'
            THEN COALESCE(p_previous_strikes, moderation_strikes_count) + 1
          ELSE moderation_strikes_count
        END
      WHERE id = p_user_id
        AND COALESCE(photo1_status, 'pending') = COALESCE(p_expected_status, 'pending')
        AND portrait_url IS NOT DISTINCT FROM p_expected_url;
    ELSE
      UPDATE public.profiles
      SET
        photo2_status = COALESCE(p_profile_status, p_status),
        body_rejection_code = CASE
          WHEN COALESCE(p_profile_status, p_status) = 'rejected' THEN p_rejection_code
          WHEN COALESCE(p_profile_status, p_status) = 'approved' THEN NULL
          ELSE body_rejection_code
        END,
        fullbody_url = CASE WHEN p_status = 'approved' THEN p_publish_url ELSE fullbody_url END,
        fullbody_path = CASE WHEN p_status = 'approved' THEN p_publish_url ELSE fullbody_path END,
        photo2_path = CASE WHEN p_status = 'approved' THEN p_publish_url ELSE photo2_path END,
        activity_photo_path = CASE WHEN p_status = 'approved' THEN p_publish_url ELSE activity_photo_path END,
        moderation_strikes_count = CASE
          WHEN COALESCE(p_profile_status, p_status) = 'rejected'
            THEN COALESCE(p_previous_strikes, moderation_strikes_count) + 1
          ELSE moderation_strikes_count
        END
      WHERE id = p_user_id
        AND COALESCE(photo2_status, 'pending') = COALESCE(p_expected_status, 'pending')
        AND fullbody_url IS NOT DISTINCT FROM p_expected_url;
    END IF;

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    IF v_updated <> 1 THEN
      RAISE EXCEPTION 'profile_update_failed';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'result_id', p_result_id,
    'profile_updated', COALESCE(p_write_profile, false)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.moderate_photo_commit(
  uuid, uuid, integer, text, text, text, jsonb, numeric, text, text, text, text, text, boolean, text, text, integer
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.moderate_photo_commit(
  uuid, uuid, integer, text, text, text, jsonb, numeric, text, text, text, text, text, boolean, text, text, integer
) TO service_role;

-- Reprise : uniquement les sceaux liés à une soumission authentique.
DO $$
DECLARE
  v_bad integer;
BEGIN
  SELECT count(*) INTO v_bad
  FROM storage.objects o
  WHERE o.bucket_id = 'profile-photos'
    AND public.profile_photo_name_is_sealed(o.name)
    AND (
      public.sealed_profile_photo_submission_owner(o.name) IS NULL
      OR (o.owner IS NOT NULL AND o.owner IS DISTINCT FROM public.sealed_profile_photo_submission_owner(o.name))
      OR (
        o.owner_id IS NOT NULL
        AND btrim(o.owner_id) <> ''
        AND o.owner_id IS DISTINCT FROM public.sealed_profile_photo_submission_owner(o.name)::text
      )
    );

  IF v_bad > 0 THEN
    RAISE EXCEPTION 'sealed_owner_backfill_conflict';
  END IF;

  UPDATE storage.objects o
     SET owner = public.sealed_profile_photo_submission_owner(o.name),
         owner_id = public.sealed_profile_photo_submission_owner(o.name)::text
   WHERE o.bucket_id = 'profile-photos'
     AND public.sealed_profile_photo_submission_owner(o.name) IS NOT NULL
     AND (o.owner IS NULL OR o.owner = public.sealed_profile_photo_submission_owner(o.name))
     AND (
       o.owner_id IS NULL
       OR btrim(o.owner_id) = ''
       OR o.owner_id = public.sealed_profile_photo_submission_owner(o.name)::text
     );
END $$;
