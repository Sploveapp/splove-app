-- Revue humaine et modération automatique : verrou de slot, fichier scellé, annulation bornée.
-- Préparée pour revue. Ne pas exécuter ni déployer sans validation explicite.
-- N'altère aucune ligne existante. Ne change ni les seuils Sightengine ni l'interface.
-- Ne modifie pas les migrations précédentes.

-- ---------------------------------------------------------------------------
-- Verrou commun : une nouvelle INSERT n'est pas bloquée par FOR UPDATE
-- sur les seules lignes déjà présentes. Tous les écrivains du slot prennent
-- d'abord ce verrou transactionnel, puis le profil, puis les résultats.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lock_photo_moderation_slot(
  p_user_id uuid,
  p_photo_slot integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_user_id IS NULL OR p_photo_slot IS NULL OR p_photo_slot NOT IN (1, 2) THEN
    RAISE EXCEPTION 'invalid_lock_key';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(p_user_id::text), p_photo_slot);
END;
$$;

REVOKE ALL ON FUNCTION public.lock_photo_moderation_slot(uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lock_photo_moderation_slot(uuid, integer)
  TO service_role;

COMMENT ON FUNCTION public.lock_photo_moderation_slot(uuid, integer) IS
  'Verrou transactionnel commun soumission / moderate-photo / revue humaine. Ordre : advisory, profil, résultats.';

CREATE OR REPLACE FUNCTION public.photo_moderation_sealed_path(
  p_user_id uuid,
  p_photo_slot integer,
  p_result_id uuid,
  p_sha256 text
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT p_user_id::text
    || '/seal_s'
    || p_photo_slot::text
    || '_'
    || replace(p_result_id::text, '-', '')
    || '_'
    || left(lower(btrim(p_sha256)), 16);
$$;

REVOKE ALL ON FUNCTION public.photo_moderation_sealed_path(uuid, integer, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.photo_moderation_sealed_path(uuid, integer, uuid, text)
  TO service_role;

-- La RPC vérifie que le chemin extrait de l'URL publiée est exactement le fichier scellé.

-- ---------------------------------------------------------------------------
-- Storage : le titulaire ne peut ni supprimer ni réinsérer un objet scellé.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS profile_photos_restrict_seal_delete ON storage.objects;
CREATE POLICY profile_photos_restrict_seal_delete
  ON storage.objects
  AS RESTRICTIVE
  FOR DELETE
  TO authenticated
  USING (
    bucket_id IS DISTINCT FROM 'profile-photos'
    OR name !~ '(^|/)seal_s[12]_'
  );

DROP POLICY IF EXISTS profile_photos_restrict_seal_insert ON storage.objects;
CREATE POLICY profile_photos_restrict_seal_insert
  ON storage.objects
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id IS DISTINCT FROM 'profile-photos'
    OR name !~ '(^|/)seal_s[12]_'
  );

DROP POLICY IF EXISTS profile_photos_restrict_seal_update ON storage.objects;
CREATE POLICY profile_photos_restrict_seal_update
  ON storage.objects
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id IS DISTINCT FROM 'profile-photos'
    OR name !~ '(^|/)seal_s[12]_'
  )
  WITH CHECK (
    bucket_id IS DISTINCT FROM 'profile-photos'
    OR name !~ '(^|/)seal_s[12]_'
  );

-- ---------------------------------------------------------------------------
-- Commit automatique : insert résultat + écriture profil sous le verrou commun.
-- ---------------------------------------------------------------------------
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
  END IF;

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

-- ---------------------------------------------------------------------------
-- Revue humaine : le patch est reconstruit en SQL à partir de la décision
-- et du fichier scellé effectivement contrôlé.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.review_profile_photo_commit(
  p_result_id uuid,
  p_decision text,
  p_reviewed_by uuid,
  p_checked_storage_path text,
  p_publish_storage_path text,
  p_publish_url text,
  p_content_sha256 text,
  p_expected_status text,
  p_expected_url text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  r public.photo_moderation_results%ROWTYPE;
  v_latest_id uuid;
  v_profile public.profiles%ROWTYPE;
  v_live_status text;
  v_live_url text;
  v_live_path text;
  v_expected_sha text;
  v_write_profile boolean := false;
  v_updated integer := 0;
  v_previous jsonb;
BEGIN
  IF COALESCE(auth.role(), '') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_result_id IS NULL OR p_reviewed_by IS NULL THEN
    RAISE EXCEPTION 'invalid_payload';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'invalid_decision';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.moderation_staff ms WHERE ms.user_id = p_reviewed_by) THEN
    RAISE EXCEPTION 'moderator_not_staff' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO r FROM public.photo_moderation_results WHERE id = p_result_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'result_not_found';
  END IF;

  PERFORM public.lock_photo_moderation_slot(r.user_id, r.photo_slot);

  SELECT * INTO v_profile FROM public.profiles WHERE id = r.user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile_read_failed';
  END IF;

  SELECT * INTO r FROM public.photo_moderation_results WHERE id = p_result_id FOR UPDATE;
  IF r.status IS DISTINCT FROM 'pending_review' THEN
    RAISE EXCEPTION 'not_pending_review';
  END IF;
  IF r.storage_path IS DISTINCT FROM p_checked_storage_path THEN
    RAISE EXCEPTION 'checked_path_mismatch';
  END IF;

  v_expected_sha := COALESCE(r.provider_labels->>'content_sha256', '');
  IF v_expected_sha = '' OR v_expected_sha IS DISTINCT FROM p_content_sha256 THEN
    RAISE EXCEPTION 'hash_mismatch';
  END IF;

  SELECT id INTO v_latest_id
  FROM public.photo_moderation_results
  WHERE user_id = r.user_id AND photo_slot = r.photo_slot
  ORDER BY created_at DESC, id DESC
  LIMIT 1;

  IF p_decision = 'approved' AND v_latest_id IS DISTINCT FROM r.id THEN
    RAISE EXCEPTION 'stale_submission';
  END IF;

  IF r.photo_slot = 1 THEN
    v_live_status := v_profile.photo1_status;
    v_live_url := v_profile.portrait_url;
  ELSE
    v_live_status := v_profile.photo2_status;
    v_live_url := v_profile.fullbody_url;
  END IF;
  v_live_path := public.profile_photo_object_path(v_live_url);

  IF COALESCE(v_live_status, 'pending') IS DISTINCT FROM COALESCE(p_expected_status, 'pending')
     OR v_live_url IS DISTINCT FROM p_expected_url THEN
    RAISE EXCEPTION 'concurrent_profile_change';
  END IF;

  v_previous := jsonb_build_object(
    'photo1_status', v_profile.photo1_status,
    'photo2_status', v_profile.photo2_status,
    'portrait_url', v_profile.portrait_url,
    'main_photo_url', v_profile.main_photo_url,
    'avatar_url', v_profile.avatar_url,
    'portrait_path', v_profile.portrait_path,
    'fullbody_url', v_profile.fullbody_url,
    'fullbody_path', v_profile.fullbody_path,
    'photo2_path', v_profile.photo2_path,
    'activity_photo_path', v_profile.activity_photo_path,
    'portrait_rejection_code', v_profile.portrait_rejection_code,
    'body_rejection_code', v_profile.body_rejection_code
  );

  IF p_decision = 'approved' THEN
    IF p_publish_storage_path IS DISTINCT FROM public.photo_moderation_sealed_path(
      r.user_id, r.photo_slot, r.id, p_content_sha256
    ) THEN
      RAISE EXCEPTION 'publish_path_mismatch';
    END IF;
    IF public.profile_photo_object_path(p_publish_url) IS DISTINCT FROM p_publish_storage_path THEN
      RAISE EXCEPTION 'publish_path_mismatch';
    END IF;
    v_write_profile := true;
  ELSIF v_latest_id IS NOT DISTINCT FROM r.id
        AND (v_live_path IS NULL OR v_live_path = r.storage_path OR v_live_path = p_publish_storage_path) THEN
    v_write_profile := true;
  ELSE
    v_write_profile := false;
  END IF;

  IF v_write_profile THEN
    IF r.photo_slot = 1 THEN
      UPDATE public.profiles
      SET
        photo1_status = p_decision,
        portrait_rejection_code = CASE WHEN p_decision = 'rejected' THEN 'non_compliant' ELSE NULL END,
        portrait_url = CASE WHEN p_decision = 'approved' THEN p_publish_url ELSE portrait_url END,
        main_photo_url = CASE WHEN p_decision = 'approved' THEN p_publish_url ELSE main_photo_url END,
        avatar_url = CASE WHEN p_decision = 'approved' THEN p_publish_url ELSE avatar_url END,
        portrait_path = CASE WHEN p_decision = 'approved' THEN p_publish_url ELSE portrait_path END,
        moderation_strikes_count = CASE
          WHEN p_decision = 'rejected' THEN COALESCE(moderation_strikes_count, 0) + 1
          ELSE moderation_strikes_count
        END
      WHERE id = r.user_id
        AND COALESCE(photo1_status, 'pending') = COALESCE(p_expected_status, 'pending')
        AND portrait_url IS NOT DISTINCT FROM p_expected_url;
    ELSE
      UPDATE public.profiles
      SET
        photo2_status = p_decision,
        body_rejection_code = CASE WHEN p_decision = 'rejected' THEN 'non_compliant' ELSE NULL END,
        fullbody_url = CASE WHEN p_decision = 'approved' THEN p_publish_url ELSE fullbody_url END,
        fullbody_path = CASE WHEN p_decision = 'approved' THEN p_publish_url ELSE fullbody_path END,
        photo2_path = CASE WHEN p_decision = 'approved' THEN p_publish_url ELSE photo2_path END,
        activity_photo_path = CASE WHEN p_decision = 'approved' THEN p_publish_url ELSE activity_photo_path END,
        moderation_strikes_count = CASE
          WHEN p_decision = 'rejected' THEN COALESCE(moderation_strikes_count, 0) + 1
          ELSE moderation_strikes_count
        END
      WHERE id = r.user_id
        AND COALESCE(photo2_status, 'pending') = COALESCE(p_expected_status, 'pending')
        AND fullbody_url IS NOT DISTINCT FROM p_expected_url;
    END IF;
    GET DIAGNOSTICS v_updated = ROW_COUNT;
    IF v_updated <> 1 THEN
      RAISE EXCEPTION 'profile_update_failed';
    END IF;
  END IF;

  UPDATE public.photo_moderation_results
  SET
    status = p_decision,
    decision_reason = CASE WHEN v_write_profile THEN 'human_review' ELSE 'human_review_kept_previous_photo' END,
    reviewed_by = p_reviewed_by,
    reviewed_at = NOW(),
    provider_labels = COALESCE(provider_labels, '{}'::jsonb) || jsonb_build_object(
      'human_review_commit', jsonb_build_object(
        'decision', p_decision,
        'checked_storage_path', p_checked_storage_path,
        'publish_storage_path', p_publish_storage_path,
        'content_sha256', p_content_sha256,
        'previous', v_previous
      )
    )
  WHERE id = r.id
    AND status = 'pending_review';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RAISE EXCEPTION 'result_update_failed';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'result_id', r.id,
    'status', p_decision,
    'profile_updated', v_write_profile,
    'reviewed_by', p_reviewed_by,
    'publish_storage_path', p_publish_storage_path
  );
END;
$$;

REVOKE ALL ON FUNCTION public.review_profile_photo_commit(
  uuid, text, uuid, text, text, text, text, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_profile_photo_commit(
  uuid, text, uuid, text, text, text, text, text, text
) TO service_role;

COMMENT ON FUNCTION public.review_profile_photo_commit(
  uuid, text, uuid, text, text, text, text, text, text
) IS
  'Revue humaine atomique sous verrou de slot. Le patch SQL est dérivé de la décision et du fichier scellé contrôlé.';

CREATE OR REPLACE FUNCTION public.review_profile_photo_revert_bytes_changed(
  p_result_id uuid,
  p_reviewed_by uuid,
  p_expected_decision text,
  p_expected_status text,
  p_expected_url text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  r public.photo_moderation_results%ROWTYPE;
  v_latest_id uuid;
  v_profile public.profiles%ROWTYPE;
  v_commit jsonb;
  v_previous jsonb;
  v_updated integer := 0;
BEGIN
  IF COALESCE(auth.role(), '') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_result_id IS NULL OR p_reviewed_by IS NULL THEN
    RAISE EXCEPTION 'invalid_payload';
  END IF;
  IF p_expected_decision IS NULL OR p_expected_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'invalid_decision';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.moderation_staff ms WHERE ms.user_id = p_reviewed_by) THEN
    RAISE EXCEPTION 'moderator_not_staff' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO r FROM public.photo_moderation_results WHERE id = p_result_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'result_not_found';
  END IF;

  PERFORM public.lock_photo_moderation_slot(r.user_id, r.photo_slot);

  SELECT * INTO v_profile FROM public.profiles WHERE id = r.user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile_read_failed';
  END IF;

  SELECT * INTO r FROM public.photo_moderation_results WHERE id = p_result_id FOR UPDATE;

  IF r.reviewed_by IS DISTINCT FROM p_reviewed_by THEN
    RAISE EXCEPTION 'moderator_mismatch' USING ERRCODE = '42501';
  END IF;
  IF r.status IS DISTINCT FROM p_expected_decision THEN
    RAISE EXCEPTION 'decision_mismatch';
  END IF;
  IF r.decision_reason IS DISTINCT FROM 'human_review'
     AND r.decision_reason IS DISTINCT FROM 'human_review_kept_previous_photo' THEN
    RAISE EXCEPTION 'decision_mismatch';
  END IF;

  SELECT id INTO v_latest_id
  FROM public.photo_moderation_results
  WHERE user_id = r.user_id AND photo_slot = r.photo_slot
  ORDER BY created_at DESC, id DESC
  LIMIT 1;
  IF v_latest_id IS DISTINCT FROM r.id THEN
    RAISE EXCEPTION 'newer_decision_present';
  END IF;

  v_commit := r.provider_labels->'human_review_commit';
  IF v_commit IS NULL OR (v_commit->>'decision') IS DISTINCT FROM p_expected_decision THEN
    RAISE EXCEPTION 'decision_mismatch';
  END IF;
  v_previous := v_commit->'previous';
  IF v_previous IS NULL THEN
    RAISE EXCEPTION 'missing_previous_snapshot';
  END IF;

  IF r.photo_slot = 1 THEN
    IF v_profile.photo1_status IS DISTINCT FROM p_expected_status
       OR v_profile.portrait_url IS DISTINCT FROM p_expected_url THEN
      RAISE EXCEPTION 'concurrent_profile_change';
    END IF;
    UPDATE public.profiles
    SET
      photo1_status = v_previous->>'photo1_status',
      portrait_url = v_previous->>'portrait_url',
      main_photo_url = v_previous->>'main_photo_url',
      avatar_url = v_previous->>'avatar_url',
      portrait_path = v_previous->>'portrait_path',
      portrait_rejection_code = v_previous->>'portrait_rejection_code'
    WHERE id = r.user_id
      AND photo1_status IS NOT DISTINCT FROM p_expected_status
      AND portrait_url IS NOT DISTINCT FROM p_expected_url;
  ELSE
    IF v_profile.photo2_status IS DISTINCT FROM p_expected_status
       OR v_profile.fullbody_url IS DISTINCT FROM p_expected_url THEN
      RAISE EXCEPTION 'concurrent_profile_change';
    END IF;
    UPDATE public.profiles
    SET
      photo2_status = v_previous->>'photo2_status',
      fullbody_url = v_previous->>'fullbody_url',
      fullbody_path = v_previous->>'fullbody_path',
      photo2_path = v_previous->>'photo2_path',
      activity_photo_path = v_previous->>'activity_photo_path',
      body_rejection_code = v_previous->>'body_rejection_code'
    WHERE id = r.user_id
      AND photo2_status IS NOT DISTINCT FROM p_expected_status
      AND fullbody_url IS NOT DISTINCT FROM p_expected_url;
  END IF;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RAISE EXCEPTION 'profile_update_failed';
  END IF;

  UPDATE public.photo_moderation_results
  SET
    status = 'pending_review',
    decision_reason = 'bytes_changed_after_write',
    reviewed_by = NULL,
    reviewed_at = NULL
  WHERE id = r.id
    AND status = p_expected_decision
    AND reviewed_by = p_reviewed_by;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RAISE EXCEPTION 'result_update_failed';
  END IF;

  RETURN jsonb_build_object('ok', true, 'result_id', r.id, 'status', 'pending_review');
END;
$$;

REVOKE ALL ON FUNCTION public.review_profile_photo_revert_bytes_changed(uuid, uuid, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_profile_photo_revert_bytes_changed(uuid, uuid, text, text, text)
  TO service_role;

COMMENT ON FUNCTION public.review_profile_photo_revert_bytes_changed(uuid, uuid, text, text, text) IS
  'Annulation bornée : même modérateur, même décision, dernière soumission uniquement. N''annule pas une décision plus récente.';

CREATE OR REPLACE FUNCTION public.moderate_photo_revert_bytes_changed(
  p_result_id uuid,
  p_expected_status text,
  p_expected_url text,
  p_restore_status text,
  p_restore_url text,
  p_restore_main_url text,
  p_restore_avatar_url text,
  p_restore_path text,
  p_restore_path_2 text,
  p_restore_path_3 text,
  p_restore_path_4 text,
  p_restore_rejection text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  r public.photo_moderation_results%ROWTYPE;
  v_latest_id uuid;
  v_updated integer := 0;
BEGIN
  IF COALESCE(auth.role(), '') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO r FROM public.photo_moderation_results WHERE id = p_result_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'result_not_found';
  END IF;

  PERFORM public.lock_photo_moderation_slot(r.user_id, r.photo_slot);

  PERFORM 1 FROM public.profiles WHERE id = r.user_id FOR UPDATE;
  SELECT * INTO r FROM public.photo_moderation_results WHERE id = p_result_id FOR UPDATE;

  SELECT id INTO v_latest_id
  FROM public.photo_moderation_results
  WHERE user_id = r.user_id AND photo_slot = r.photo_slot
  ORDER BY created_at DESC, id DESC
  LIMIT 1;
  IF v_latest_id IS DISTINCT FROM r.id THEN
    RAISE EXCEPTION 'newer_decision_present';
  END IF;

  IF r.photo_slot = 1 THEN
    UPDATE public.profiles
    SET
      photo1_status = p_restore_status,
      portrait_url = p_restore_url,
      main_photo_url = p_restore_main_url,
      avatar_url = p_restore_avatar_url,
      portrait_path = p_restore_path,
      portrait_rejection_code = p_restore_rejection
    WHERE id = r.user_id
      AND photo1_status IS NOT DISTINCT FROM p_expected_status
      AND portrait_url IS NOT DISTINCT FROM p_expected_url;
  ELSE
    UPDATE public.profiles
    SET
      photo2_status = p_restore_status,
      fullbody_url = p_restore_url,
      fullbody_path = p_restore_path,
      photo2_path = p_restore_path_2,
      activity_photo_path = p_restore_path_3,
      body_rejection_code = p_restore_rejection
    WHERE id = r.user_id
      AND photo2_status IS NOT DISTINCT FROM p_expected_status
      AND fullbody_url IS NOT DISTINCT FROM p_expected_url;
  END IF;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RAISE EXCEPTION 'concurrent_profile_change';
  END IF;

  UPDATE public.photo_moderation_results
  SET status = 'pending_review', decision_reason = 'bytes_changed_after_write'
  WHERE id = r.id;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RAISE EXCEPTION 'result_update_failed';
  END IF;

  RETURN jsonb_build_object('ok', true, 'result_id', r.id);
END;
$$;

REVOKE ALL ON FUNCTION public.moderate_photo_revert_bytes_changed(
  uuid, text, text, text, text, text, text, text, text, text, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.moderate_photo_revert_bytes_changed(
  uuid, text, text, text, text, text, text, text, text, text, text, text
) TO service_role;
