-- DRAFT: local validation only. Requires 168, 170–174 and compatible schema.
-- Existing 1/2 moderation RPCs unchanged. No historical photo is auto-approved.
-- Candidate and published reference are separate; optional decision never changes completion.
DO $$
BEGIN
 IF to_regprocedure('public.claim_sealed_profile_photo_owner(text,uuid)') IS NULL
 OR to_regprocedure('public.review_profile_photo_commit(uuid,text,uuid,text,text,text,text,text,text,text)') IS NULL
 OR to_regclass('public.moderation_staff') IS NULL
 OR NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='profile-photos' AND public=false)
 THEN RAISE EXCEPTION 'optional_photo_prerequisites_missing'; END IF;
END $$;

ALTER TABLE public.photo_moderation_results DROP CONSTRAINT photo_moderation_results_photo_slot_check;
ALTER TABLE public.photo_moderation_results ADD CONSTRAINT photo_moderation_results_photo_slot_check
 CHECK (photo_slot IN (1,2,3,4,5));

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
  IF p_user_id IS NULL OR p_photo_slot IS NULL OR p_photo_slot NOT IN (1, 2, 3, 4, 5) THEN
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

CREATE OR REPLACE FUNCTION public.profile_photo_name_is_sealed(p_name text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE(p_name, '') ~* '(^|/)seal_s[1-5]_';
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
  IF v_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/seal_s[1-5]_[0-9a-f]{32}_[0-9a-f]{16}$' THEN
    RETURN;
  END IF;
  v_user := split_part(v_name, '/', 1);
  v_slot := substring(split_part(v_name, '/', 2) FROM 'seal_s([1-5])_');
  v_result := substring(split_part(v_name, '/', 2) FROM 'seal_s[1-5]_([0-9a-f]{32})_');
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

DROP POLICY IF EXISTS profile_photos_restrict_seal_delete ON storage.objects;
CREATE POLICY profile_photos_restrict_seal_delete
  ON storage.objects
  AS RESTRICTIVE
  FOR DELETE
  TO authenticated
  USING (
    bucket_id IS DISTINCT FROM 'profile-photos'
    OR name !~* '(^|/)seal_s[1-5]_'
  );

DROP POLICY IF EXISTS profile_photos_restrict_seal_insert ON storage.objects;
CREATE POLICY profile_photos_restrict_seal_insert
  ON storage.objects
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id IS DISTINCT FROM 'profile-photos'
    OR name !~* '(^|/)seal_s[1-5]_'
  );

DROP POLICY IF EXISTS profile_photos_restrict_seal_update ON storage.objects;
CREATE POLICY profile_photos_restrict_seal_update
  ON storage.objects
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id IS DISTINCT FROM 'profile-photos'
    OR name !~* '(^|/)seal_s[1-5]_'
  )
  WITH CHECK (
    bucket_id IS DISTINCT FROM 'profile-photos'
    OR name !~* '(^|/)seal_s[1-5]_'
  );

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
        OR EXISTS (
          SELECT 1 FROM public.photo_moderation_results r
          CROSS JOIN LATERAL public.profile_photo_parse_sealed_path(p_object_name) s
          WHERE r.id = s.result_id AND r.user_id = p.id AND r.photo_slot = s.photo_slot
            AND r.photo_slot IN (3,4,5) AND r.status = 'approved'
            AND left(lower(COALESCE(r.provider_labels->>'content_sha256','')),16) = s.sha16
            AND public.profile_photo_object_path(
              CASE r.photo_slot WHEN 3 THEN p.photo_3_url WHEN 4 THEN p.photo_4_url WHEN 5 THEN p.photo_5_url END
            ) = p_object_name
            AND public.sealed_profile_photo_owner_is_consistent(p.id,p_object_name)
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


-- Restrictive read gate also constrains any older permissive storage policy.
DROP POLICY IF EXISTS profile_photos_optional_read_guard ON storage.objects;
CREATE POLICY profile_photos_optional_read_guard ON storage.objects AS RESTRICTIVE
 FOR SELECT TO authenticated USING (
  CASE WHEN bucket_id <> 'profile-photos' THEN true
       WHEN owner=auth.uid() AND (storage.foldername(name))[1]=auth.uid()::text THEN true
       WHEN owner IS NOT NULL AND owner::text=(storage.foldername(name))[1]
        AND public.profile_authenticated_may_access_profile(owner)
       THEN public.profile_photo_storage_object_is_approved_primary(owner,name)
       ELSE false END
 );
DROP POLICY IF EXISTS profile_photos_optional_anon_guard ON storage.objects;
CREATE POLICY profile_photos_optional_anon_guard ON storage.objects AS RESTRICTIVE
 FOR SELECT TO anon USING (bucket_id <> 'profile-photos');

-- The head is a private concurrency token. A new submission or withdrawal supersedes the older one.
CREATE TABLE public.optional_photo_moderation_heads (
 user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 photo_slot integer NOT NULL CHECK (photo_slot IN (3,4,5)),
 result_id uuid REFERENCES public.photo_moderation_results(id) ON DELETE SET NULL,
 PRIMARY KEY (user_id, photo_slot)
);
ALTER TABLE public.optional_photo_moderation_heads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.optional_photo_moderation_heads FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.optional_photo_moderation_heads TO service_role;

-- Client writes never publish or replace optional photo references.
-- SECURITY INVOKER deliberately: the authenticated role is distinguishable from the RPC owner.
CREATE OR REPLACE FUNCTION public.protect_optional_photo_publication()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF current_user IN ('postgres','supabase_admin','service_role') THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
   NEW.photo_3_url:=NULL; NEW.photo_4_url:=NULL; NEW.photo_5_url:=NULL;
 ELSE
   NEW.photo_3_url:=OLD.photo_3_url; NEW.photo_4_url:=OLD.photo_4_url; NEW.photo_5_url:=OLD.photo_5_url;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_profiles_protect_optional_photo_publication
 BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW
 EXECUTE FUNCTION public.protect_optional_photo_publication();

-- Cancel an obsolete pending row without claiming it was a moderation rejection.
-- The result retains an explicit system reason, and no user strike is added.
CREATE OR REPLACE FUNCTION public.cancel_optional_photo_submission(p_result_id uuid,p_reason text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 UPDATE public.photo_moderation_results SET status='rejected', decision_reason=p_reason,
 provider_labels=COALESCE(provider_labels,'{}'::jsonb)||jsonb_build_object('cancelled',true)
 WHERE id=p_result_id AND photo_slot IN (3,4,5) AND status='pending_review';
$$;
REVOKE ALL ON FUNCTION public.cancel_optional_photo_submission(uuid,text) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.begin_optional_photo_submission(
 p_user_id uuid,p_photo_slot integer,p_storage_path text,p_sha256 text,p_result_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_old uuid;
BEGIN
 IF COALESCE(auth.role(),'')<>'service_role' THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_user_id IS NULL OR p_result_id IS NULL OR p_photo_slot IS NULL OR p_photo_slot NOT IN (3,4,5)
 OR COALESCE(p_sha256,'') !~ '^[0-9a-f]{64}$'
 OR COALESCE(p_storage_path,'') !~ ('^'||p_user_id::text||'/photo_'||p_photo_slot||'_[A-Za-z0-9_-]+\.[A-Za-z0-9]+$')
 THEN RAISE EXCEPTION 'invalid_payload'; END IF;
 IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='profile-photos'
   AND o.name=p_storage_path AND o.owner=p_user_id AND o.owner::text=(storage.foldername(o.name))[1])
 THEN RAISE EXCEPTION 'candidate_owner_mismatch' USING ERRCODE='42501'; END IF;
 PERFORM public.lock_photo_moderation_slot(p_user_id,p_photo_slot);
 PERFORM 1 FROM public.profiles WHERE id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'profile_read_failed'; END IF;
 SELECT result_id INTO v_old FROM public.optional_photo_moderation_heads WHERE user_id=p_user_id AND photo_slot=p_photo_slot;
 PERFORM public.cancel_optional_photo_submission(v_old,'superseded_by_new_submission');
 INSERT INTO public.photo_moderation_results(id,user_id,photo_slot,storage_path,status,provider,provider_labels,decision_reason)
 VALUES(p_result_id,p_user_id,p_photo_slot,p_storage_path,'pending_review','processing',jsonb_build_object('content_sha256',p_sha256),'processing');
 INSERT INTO public.optional_photo_moderation_heads(user_id,photo_slot,result_id)
 VALUES(p_user_id,p_photo_slot,p_result_id) ON CONFLICT(user_id,photo_slot) DO UPDATE SET result_id=EXCLUDED.result_id;
 RETURN jsonb_build_object('ok',true,'result_id',p_result_id);
END $$;
REVOKE ALL ON FUNCTION public.begin_optional_photo_submission(uuid,integer,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_optional_photo_submission(uuid,integer,text,text,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.commit_optional_photo_submission(
 p_result_id uuid,p_status text,p_sha256 text,p_publish_path text,p_publish_url text,
 p_provider text,p_labels jsonb,p_risk_score numeric,p_reason text,p_reviewed_by uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.photo_moderation_results%ROWTYPE; v_head uuid; v_previous text; v_column text; v_reason text;
BEGIN
 IF COALESCE(auth.role(),'')<>'service_role' THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_status IS NULL OR p_status NOT IN ('approved','pending_review','rejected') THEN RAISE EXCEPTION 'invalid_decision'; END IF;
 SELECT * INTO r FROM public.photo_moderation_results WHERE id=p_result_id;
 IF NOT FOUND OR r.photo_slot NOT IN (3,4,5) THEN RAISE EXCEPTION 'result_not_found'; END IF;
 PERFORM public.lock_photo_moderation_slot(r.user_id,r.photo_slot);
 PERFORM 1 FROM public.profiles WHERE id=r.user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'profile_read_failed'; END IF;
 SELECT * INTO r FROM public.photo_moderation_results WHERE id=p_result_id FOR UPDATE;
 SELECT result_id INTO v_head FROM public.optional_photo_moderation_heads WHERE user_id=r.user_id AND photo_slot=r.photo_slot;
 IF v_head IS DISTINCT FROM r.id THEN RAISE EXCEPTION 'stale_submission'; END IF;
 IF r.status<>'pending_review' THEN RAISE EXCEPTION 'not_pending_review'; END IF;
 IF COALESCE(r.provider_labels->>'content_sha256','') IS DISTINCT FROM p_sha256 OR COALESCE(p_sha256,'') !~ '^[0-9a-f]{64}$'
 THEN RAISE EXCEPTION 'hash_mismatch'; END IF;
 IF p_reviewed_by IS NULL THEN
   IF r.provider<>'processing' THEN RAISE EXCEPTION 'not_pending_review'; END IF;
   IF p_provider IS NULL OR p_provider='processing' THEN RAISE EXCEPTION 'invalid_provider'; END IF;
 ELSE
   IF r.provider='processing' OR p_status='pending_review' THEN RAISE EXCEPTION 'not_pending_review'; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.moderation_staff WHERE user_id=p_reviewed_by) THEN RAISE EXCEPTION 'moderator_not_staff' USING ERRCODE='42501'; END IF;
   IF p_status='rejected' AND char_length(btrim(regexp_replace(COALESCE(p_reason,''),'\s+',' ','g'))) NOT BETWEEN 3 AND 280 THEN RAISE EXCEPTION 'reject_reason_required'; END IF;
 END IF;
 v_column:='photo_'||r.photo_slot||'_url';
 EXECUTE format('SELECT %I FROM public.profiles WHERE id=$1',v_column) INTO v_previous USING r.user_id;
 IF p_status='approved' THEN
   IF p_publish_path IS DISTINCT FROM public.photo_moderation_sealed_path(r.user_id,r.photo_slot,r.id,p_sha256)
      OR public.profile_photo_object_path(p_publish_url) IS DISTINCT FROM p_publish_path
      OR NOT public.sealed_profile_photo_owner_is_consistent(r.user_id,p_publish_path)
   THEN RAISE EXCEPTION 'publish_path_mismatch'; END IF;
 ELSIF p_publish_path IS NOT NULL OR p_publish_url IS NOT NULL THEN RAISE EXCEPTION 'invalid_publication'; END IF;
 v_reason:=CASE WHEN p_reviewed_by IS NOT NULL AND p_status='approved' THEN 'human_review' ELSE p_reason END;
 UPDATE public.photo_moderation_results SET status=p_status,
   provider=CASE WHEN p_reviewed_by IS NULL THEN p_provider ELSE r.provider END,
   risk_score=CASE WHEN p_reviewed_by IS NULL THEN p_risk_score ELSE r.risk_score END,
   decision_reason=v_reason, reviewed_by=p_reviewed_by,
   reviewed_at=CASE WHEN p_reviewed_by IS NOT NULL THEN now() ELSE NULL END,
   provider_labels=COALESCE(r.provider_labels,'{}'::jsonb)||COALESCE(p_labels,'{}'::jsonb)||
     jsonb_build_object('content_sha256',p_sha256,'previous_optional_url',v_previous,'publish_storage_path',p_publish_path)
 WHERE id=r.id;
 -- Only an approval mutates the published reference. Pending/rejected leave the profile intact.
 IF p_status='approved' THEN
   EXECUTE format('UPDATE public.profiles SET %I=$1 WHERE id=$2',v_column) USING p_publish_url,r.user_id;
 END IF;
 RETURN jsonb_build_object('ok',true,'status',p_status,'profile_updated',p_status='approved');
END $$;
REVOKE ALL ON FUNCTION public.commit_optional_photo_submission(uuid,text,text,text,text,text,jsonb,numeric,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.commit_optional_photo_submission(uuid,text,text,text,text,text,jsonb,numeric,text,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.remove_optional_profile_photo(p_photo_slot integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_user uuid:=auth.uid(); v_head uuid;
BEGIN
 IF COALESCE(auth.role(),'')<>'authenticated' OR v_user IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_photo_slot IS NULL OR p_photo_slot NOT IN (3,4,5) THEN RAISE EXCEPTION 'invalid_slot'; END IF;
 PERFORM public.lock_photo_moderation_slot(v_user,p_photo_slot);
 PERFORM 1 FROM public.profiles WHERE id=v_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'profile_read_failed'; END IF;
 SELECT result_id INTO v_head FROM public.optional_photo_moderation_heads WHERE user_id=v_user AND photo_slot=p_photo_slot;
 PERFORM public.cancel_optional_photo_submission(v_head,'withdrawn_by_owner');
 UPDATE public.optional_photo_moderation_heads SET result_id=NULL WHERE user_id=v_user AND photo_slot=p_photo_slot;
 EXECUTE format('UPDATE public.profiles SET %I=NULL WHERE id=$1','photo_'||p_photo_slot||'_url') USING v_user;
END $$;
REVOKE ALL ON FUNCTION public.remove_optional_profile_photo(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.remove_optional_profile_photo(integer) TO authenticated;

-- Revert a failed post-write hash verification only if this publication is still current.
CREATE OR REPLACE FUNCTION public.revert_optional_photo_submission(p_result_id uuid,p_expected_url text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.photo_moderation_results%ROWTYPE; v_head uuid; v_url text; v_col text;
BEGIN
 IF COALESCE(auth.role(),'')<>'service_role' THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.photo_moderation_results WHERE id=p_result_id;
 IF NOT FOUND OR r.photo_slot NOT IN (3,4,5) THEN RAISE EXCEPTION 'result_not_found'; END IF;
 PERFORM public.lock_photo_moderation_slot(r.user_id,r.photo_slot);
 PERFORM 1 FROM public.profiles WHERE id=r.user_id FOR UPDATE;
 SELECT * INTO r FROM public.photo_moderation_results WHERE id=p_result_id FOR UPDATE;
 SELECT result_id INTO v_head FROM public.optional_photo_moderation_heads WHERE user_id=r.user_id AND photo_slot=r.photo_slot;
 IF r.status<>'approved' THEN RAISE EXCEPTION 'stale_submission'; END IF;
 v_col:='photo_'||r.photo_slot||'_url';
 EXECUTE format('SELECT %I FROM public.profiles WHERE id=$1',v_col) INTO v_url USING r.user_id;
 IF v_url IS DISTINCT FROM p_expected_url THEN RAISE EXCEPTION 'concurrent_profile_change'; END IF;
 EXECUTE format('UPDATE public.profiles SET %I=$1 WHERE id=$2',v_col) USING r.provider_labels->>'previous_optional_url',r.user_id;
 UPDATE public.photo_moderation_results SET
   status=CASE WHEN v_head=r.id THEN 'pending_review' ELSE 'rejected' END,
   decision_reason='bytes_changed_after_write',reviewed_by=NULL,reviewed_at=NULL
 WHERE id=r.id;
END $$;
REVOKE ALL ON FUNCTION public.revert_optional_photo_submission(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.revert_optional_photo_submission(uuid,text) TO service_role;

-- Private owner view: candidates never appear in other profiles' published data.
CREATE OR REPLACE FUNCTION public.get_own_optional_photo_submissions()
RETURNS TABLE(photo_slot integer,status text,storage_path text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT h.photo_slot, r.status, r.storage_path
 FROM public.optional_photo_moderation_heads h
 JOIN public.photo_moderation_results r ON r.id=h.result_id
 WHERE auth.role()='authenticated' AND h.user_id=auth.uid() AND r.user_id=auth.uid()
 ORDER BY h.photo_slot;
$$;
REVOKE ALL ON FUNCTION public.get_own_optional_photo_submissions() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_own_optional_photo_submissions() TO authenticated;
