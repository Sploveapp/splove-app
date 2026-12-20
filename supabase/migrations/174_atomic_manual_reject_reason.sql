-- Refus manuel atomique : la décision et le motif sont écrits dans la même transaction.
-- Le motif est obligatoire côté serveur. Aucun refus ne peut être enregistré sans motif.
-- Conserve le verrou 171, le sceau, le hash, reviewed_by / reviewed_at et service_role uniquement.
-- Ne modifie pas les migrations 168 à 173.

DROP FUNCTION IF EXISTS public.review_profile_photo_commit(
  uuid, text, uuid, text, text, text, text, text, text
);

CREATE OR REPLACE FUNCTION public.review_profile_photo_commit(
  p_result_id uuid,
  p_decision text,
  p_reviewed_by uuid,
  p_checked_storage_path text,
  p_publish_storage_path text,
  p_publish_url text,
  p_content_sha256 text,
  p_expected_status text,
  p_expected_url text,
  p_reject_reason text DEFAULT NULL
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
  v_reject_reason text;
  v_decision_reason text;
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

  v_reject_reason := btrim(regexp_replace(COALESCE(p_reject_reason, ''), '\s+', ' ', 'g'));
  IF p_decision = 'rejected' THEN
    IF char_length(v_reject_reason) < 3 OR char_length(v_reject_reason) > 280 THEN
      RAISE EXCEPTION 'reject_reason_required';
    END IF;
  ELSE
    v_reject_reason := NULL;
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
    'body_rejection_code', v_profile.body_rejection_code,
    'decision_reason', r.decision_reason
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

  v_decision_reason := CASE
    WHEN p_decision = 'rejected' THEN v_reject_reason
    WHEN v_write_profile THEN 'human_review'
    ELSE 'human_review_kept_previous_photo'
  END;

  UPDATE public.photo_moderation_results
  SET
    status = p_decision,
    decision_reason = v_decision_reason,
    reviewed_by = p_reviewed_by,
    reviewed_at = NOW(),
    provider_labels = COALESCE(provider_labels, '{}'::jsonb) || jsonb_build_object(
      'human_review_commit', jsonb_build_object(
        'decision', p_decision,
        'checked_storage_path', p_checked_storage_path,
        'publish_storage_path', p_publish_storage_path,
        'content_sha256', p_content_sha256,
        'reject_reason', v_reject_reason,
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
    'publish_storage_path', p_publish_storage_path,
    'decision_reason', v_decision_reason
  );
END;
$$;

REVOKE ALL ON FUNCTION public.review_profile_photo_commit(
  uuid, text, uuid, text, text, text, text, text, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_profile_photo_commit(
  uuid, text, uuid, text, text, text, text, text, text, text
) TO service_role;

COMMENT ON FUNCTION public.review_profile_photo_commit(
  uuid, text, uuid, text, text, text, text, text, text, text
) IS
  'Revue humaine atomique. Un refus exige un motif et l''écrit avec la décision, reviewed_by et reviewed_at.';
