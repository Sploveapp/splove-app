-- Local only. Execute together with 179 inside BEGIN / ROLLBACK.
-- Use the two known local beneficiaries and two temporary synthetic accounts.
DO $$
DECLARE
  v_id uuid;
  v_name text;
  v_source public.profiles%ROWTYPE;
BEGIN
  PERFORM set_config('splove.notify.sponsor','c16cdd67-122f-4782-bf06-fd62b0f07b11',true);
  PERFORM set_config('splove.notify.referee','b6571b24-636f-45a7-989e-2e86f50b3afd',true);
  IF (SELECT count(*) FROM public.in_app_notifications
      WHERE user_id = current_setting('splove.notify.sponsor')::uuid
        AND kind = 'referral_sponsor_reward') <> 1
    OR (SELECT count(*) FROM public.in_app_notifications
      WHERE user_id = current_setting('splove.notify.referee')::uuid
        AND kind = 'referral_referee_reward') <> 1 THEN
    RAISE EXCEPTION 'FAIL existing local awards must each have one gift notification';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.in_app_notifications n
    JOIN public.referral_return_rewards r ON r.referrer_id = n.user_id
    WHERE n.kind = 'referral_sponsor_reward' AND r.source = 'legacy_conversion'
  ) THEN RAISE EXCEPTION 'FAIL legacy conversion treated as an award'; END IF;
  FOREACH v_name IN ARRAY ARRAY['sponsor','referee'] LOOP
    PERFORM set_config('splove.notify.before_' || v_name,
      (SELECT coalesce(undo_swipe_credits,0)::text FROM public.profiles
        WHERE id = current_setting('splove.notify.' || v_name)::uuid), true);
  END LOOP;
  IF has_function_privilege('authenticated','public.referral_emit_return_reward_notification()','EXECUTE')
    OR has_function_privilege('authenticated','public.referral_return_reward_notification_guard()','EXECUTE') THEN
    RAISE EXCEPTION 'FAIL private trigger function accessible';
  END IF;
  SELECT * INTO v_source FROM public.profiles WHERE id = current_setting('splove.notify.referee')::uuid;
  IF NOT FOUND OR public.referral_profile_eligible(v_source) IS NOT TRUE OR v_source.referral_code IS NULL
    OR EXISTS (SELECT 1 FROM public.referral_return_rewards WHERE referrer_id = v_source.id) THEN
    RAISE EXCEPTION 'Local referee fixture must be eligible and not yet have sponsored a friend';
  END IF;
  PERFORM set_config('splove.notify.code',v_source.referral_code,true);
  FOREACH v_name IN ARRAY ARRAY['friend1','friend2'] LOOP
    v_id := gen_random_uuid();
    PERFORM set_config('splove.notify.' || v_name,v_id::text,true);
    INSERT INTO auth.users (id,aud,role,email,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES (v_id,'authenticated','authenticated','notification-test-' || v_id::text || '@splove.local',
      now(),now(),now(),'{"provider":"email","providers":["email"]}','{}');
    INSERT INTO public.profiles (id) VALUES (v_id) ON CONFLICT (id) DO NOTHING;
    UPDATE public.profiles SET first_name = 'Notification fixture', birth_date = '1990-01-01',
      gender = v_source.gender, looking_for = v_source.looking_for,
      city = v_source.city, latitude = v_source.latitude, longitude = v_source.longitude,
      discovery_radius_km = v_source.discovery_radius_km,
      portrait_url = v_id::text || '/fixture-portrait.jpg',
      main_photo_url = v_id::text || '/fixture-portrait.jpg',
      fullbody_url = v_id::text || '/fixture-body.jpg',
      accepted_terms_at = now(), accepted_privacy_at = now(), undo_swipe_credits = 0
    WHERE id = v_id;
    INSERT INTO public.profile_sports (profile_id,sport_id,level)
    SELECT v_id,sport_id,level FROM public.profile_sports WHERE profile_id = v_source.id
    ON CONFLICT DO NOTHING;
  END LOOP;
  -- Set the existing gift rows unread only within the rolled-back test to
  -- exercise isolation and marking read even on a previously tested database.
  UPDATE public.in_app_notifications SET read = false
  WHERE (user_id = current_setting('splove.notify.sponsor')::uuid AND kind = 'referral_sponsor_reward')
     OR (user_id = current_setting('splove.notify.referee')::uuid AND kind = 'referral_referee_reward');
  RAISE NOTICE 'PASS backfill: exactly one notification per existing real reward; no historical non-reward gift';
END $$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE j jsonb; n text;
BEGIN
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.notify.referee'),true);
  IF EXISTS (SELECT 1 FROM public.in_app_notifications WHERE
    user_id = current_setting('splove.notify.sponsor')::uuid)
    OR NOT EXISTS (SELECT 1 FROM public.in_app_notifications
      WHERE user_id=auth.uid() AND kind='referral_referee_reward' AND read=false) THEN
    RAISE EXCEPTION 'FAIL notification visibility';
  END IF;
  BEGIN
    PERFORM public.splove_upsert_notification(auth.uid(),'referral_sponsor_reward',
      'referral_return_reward:sponsor','{"route":"/splove-plus"}'::jsonb,true,NULL::timestamptz);
    RAISE EXCEPTION 'FAIL forged gift accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.splove_upsert_notification(auth.uid(),'new_like',
      'referral_return_reward:sponsor','{}'::jsonb,true,NULL::timestamptz);
    RAISE EXCEPTION 'FAIL reserved key accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.in_app_notifications SET payload='{"route":"/fake"}'::jsonb
      WHERE user_id=auth.uid() AND kind='referral_referee_reward';
    RAISE EXCEPTION 'FAIL reserved gift edited';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.in_app_notifications SET read=true WHERE user_id=auth.uid() AND kind='referral_referee_reward';
  IF EXISTS (SELECT 1 FROM public.in_app_notifications WHERE user_id=auth.uid()
      AND kind='referral_referee_reward' AND read=false)
    OR EXISTS (SELECT 1 FROM public.in_app_notifications WHERE user_id=auth.uid() AND kind='referral_sponsor_reward') THEN
    RAISE EXCEPTION 'FAIL marking read or spoof prevention';
  END IF;
  RAISE NOTICE 'PASS user sees own gift only, can mark read, cannot forge or edit gift metadata';
  FOREACH n IN ARRAY ARRAY['friend1','friend2'] LOOP
    PERFORM set_config('request.jwt.claim.sub',current_setting('splove.notify.' || n),true);
    j := public.claim_referral_invite(current_setting('splove.notify.code'));
    IF j->>'reserved' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL reservation: %',j; END IF;
    j := public.complete_referral(auth.uid(),NULL);
    IF j->>'error' IS DISTINCT FROM 'profile_not_ready' THEN RAISE EXCEPTION 'FAIL early conversion: %',j; END IF;
    IF EXISTS (SELECT 1 FROM public.in_app_notifications WHERE user_id=auth.uid()
      AND kind IN ('referral_sponsor_reward','referral_referee_reward')) THEN
      RAISE EXCEPTION 'FAIL early gift';
    END IF;
  END LOOP;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.role','',true),set_config('request.jwt.claim.sub','',true);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.in_app_notifications
    WHERE user_id=current_setting('splove.notify.sponsor')::uuid AND kind='referral_sponsor_reward' AND read=false)
    OR EXISTS (SELECT 1 FROM public.in_app_notifications
    WHERE user_id=current_setting('splove.notify.referee')::uuid AND kind='referral_sponsor_reward') THEN
    RAISE EXCEPTION 'FAIL isolation or early sponsor notification';
  END IF;
  RAISE NOTICE 'PASS no gift until qualified completion; other user unread state preserved';
END $$;

UPDATE public.profiles SET photo1_status='approved',photo2_status='approved',
  profile_completed=true,onboarding_completed=true,onboarding_done=true
WHERE id IN (current_setting('splove.notify.friend1')::uuid,current_setting('splove.notify.friend2')::uuid);

SET LOCAL ROLE authenticated;
DO $$
DECLARE j jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.notify.friend1'),true);
  j:=public.complete_referral(auth.uid(),NULL);
  IF j->>'reward_granted' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL first award: %',j; END IF;
  j:=public.complete_referral(auth.uid(),NULL);
  IF j->>'already_completed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL retry: %',j; END IF;
  IF (SELECT count(*) FROM public.in_app_notifications WHERE user_id=auth.uid()
      AND kind='referral_referee_reward' AND read=false) <> 1 THEN
    RAISE EXCEPTION 'FAIL first welcome notification';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.notify.referee'),true);
  IF (SELECT count(*) FROM public.in_app_notifications WHERE user_id=auth.uid()
      AND kind='referral_sponsor_reward' AND read=false) <> 1 THEN
    RAISE EXCEPTION 'FAIL existing referee becomes sponsor';
  END IF;
  PERFORM public.mark_all_in_app_notifications_read();
  IF EXISTS (SELECT 1 FROM public.in_app_notifications WHERE user_id=auth.uid()
      AND kind IN ('referral_sponsor_reward','referral_referee_reward') AND read=false) THEN
    RAISE EXCEPTION 'FAIL mark all gifts read';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.notify.friend2'),true);
  j:=public.complete_referral(auth.uid(),NULL);
  IF j->>'reward_granted' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'FAIL second award: %',j; END IF;
  IF (SELECT count(*) FROM public.in_app_notifications WHERE user_id=auth.uid()
      AND kind='referral_referee_reward' AND read=false) <> 1 THEN
    RAISE EXCEPTION 'FAIL second friend welcome notification';
  END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.role','',true),set_config('request.jwt.claim.sub','',true);
DO $$
BEGIN
  IF (SELECT count(*) FROM public.in_app_notifications WHERE user_id=current_setting('splove.notify.referee')::uuid
       AND kind IN ('referral_sponsor_reward','referral_referee_reward') AND read=true) <> 2
    OR (SELECT count(*) FROM public.in_app_notifications WHERE user_id=current_setting('splove.notify.referee')::uuid
       AND kind IN ('referral_sponsor_reward','referral_referee_reward')) <> 2
    OR (SELECT undo_swipe_credits FROM public.profiles WHERE id=current_setting('splove.notify.referee')::uuid)
       IS DISTINCT FROM current_setting('splove.notify.before_referee')::integer + 1
    OR (SELECT undo_swipe_credits FROM public.profiles WHERE id=current_setting('splove.notify.sponsor')::uuid)
       IS DISTINCT FROM current_setting('splove.notify.before_sponsor')::integer
    OR (SELECT count(*) FROM public.profiles WHERE id IN (current_setting('splove.notify.friend1')::uuid,
       current_setting('splove.notify.friend2')::uuid) AND undo_swipe_credits=1) <> 2
    OR NOT EXISTS (SELECT 1 FROM public.in_app_notifications
       WHERE user_id=current_setting('splove.notify.sponsor')::uuid AND kind='referral_sponsor_reward' AND read=false) THEN
    RAISE EXCEPTION 'FAIL duplicate, read-state or credit regression';
  END IF;
  RAISE NOTICE 'PASS both roles, second friend, no duplicate or re-alert, credit balances correct';
END $$;
