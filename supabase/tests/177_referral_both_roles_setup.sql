-- Local fixture setup: run on installed 176 BEFORE 177 inside BEGIN/ROLLBACK.
-- Uses synthetic identities, direct server fixture setup and authenticated RPCs.
-- Never use in production. Does not exercise photo uploads or purchase flows.
DO $$
DECLARE
  v_id uuid;
  v_name text;
  v_source public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO v_source FROM public.profiles
  WHERE id = 'c16cdd67-122f-4782-bf06-fd62b0f07b11';
  IF NOT FOUND OR public.profile_is_ready_for_completion_flags(v_source) IS NOT TRUE THEN
    RAISE EXCEPTION 'Missing local validated profile used only as a schema fixture';
  END IF;
  PERFORM set_config('splove.dual.old', v_source.id::text, true);
  FOREACH v_name IN ARRAY ARRAY['sponsor','friend1','friend2','friend3','friend4','noinvite','incomplete'] LOOP
    v_id := gen_random_uuid();
    PERFORM set_config('splove.dual.' || v_name, v_id::text, true);
    INSERT INTO auth.users (id, aud, role, email, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
    VALUES (v_id, 'authenticated', 'authenticated',
            'referral-test-' || v_id::text || '@splove.local',
            CASE WHEN v_name = 'unconfirmed' THEN NULL ELSE now() END,
            now(), now(), '{"provider":"email","providers":["email"]}', '{}');
    INSERT INTO public.profiles (id) VALUES (v_id) ON CONFLICT (id) DO NOTHING;
    UPDATE public.profiles SET
      first_name = 'Referral fixture',
      birth_date = '1990-01-01',
      gender = v_source.gender,
      looking_for = v_source.looking_for,
      city = v_source.city,
      latitude = v_source.latitude,
      longitude = v_source.longitude,
      discovery_radius_km = v_source.discovery_radius_km,
      portrait_url = v_id::text || '/fixture-portrait.jpg',
      main_photo_url = v_id::text || '/fixture-portrait.jpg',
      fullbody_url = v_id::text || '/fixture-body.jpg',
      accepted_terms_at = now(),
      accepted_privacy_at = now()
    WHERE id = v_id;
    INSERT INTO public.profile_sports (profile_id, sport_id, level)
    SELECT v_id, sport_id, level FROM public.profile_sports
    WHERE profile_id = v_source.id
    ON CONFLICT DO NOTHING;
  END LOOP;
  UPDATE public.profiles SET undo_swipe_credits = 0
  WHERE id IN (SELECT current_setting('splove.dual.' || n)::uuid FROM unnest(ARRAY['friend1','friend2','friend3','friend4','noinvite','incomplete']) n);
  UPDATE public.profiles SET undo_swipe_credits = 2 WHERE id = current_setting('splove.dual.friend1')::uuid;
  -- Set photo approvals server-side ONLY for these transaction-local fixtures.
  UPDATE public.profiles SET photo1_status = 'approved', photo2_status = 'approved',
    profile_completed = true, onboarding_completed = true, onboarding_done = true
  WHERE id = current_setting('splove.dual.sponsor')::uuid;
  UPDATE public.profiles SET undo_swipe_credits = 4
  WHERE id = current_setting('splove.dual.sponsor')::uuid;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p
    WHERE p.id = current_setting('splove.dual.sponsor')::uuid
      AND public.referral_profile_eligible(p)) THEN
    RAISE EXCEPTION 'Sponsor fixture not eligible';
  END IF;
  SELECT referral_code INTO v_name FROM public.profiles
    WHERE id = current_setting('splove.dual.sponsor')::uuid;
  PERFORM set_config('splove.dual.code', v_name, true);
  SELECT referral_code INTO v_name FROM public.profiles
    WHERE id = current_setting('splove.dual.friend1')::uuid;
  PERFORM set_config('splove.dual.selfcode', v_name, true);
  PERFORM set_config('splove.dual.sponsor_before',
    (SELECT to_jsonb(p)::text FROM public.profiles p WHERE p.id = current_setting('splove.dual.sponsor')::uuid), true);
  PERFORM set_config('splove.dual.friend1_before',
    (SELECT to_jsonb(p)::text FROM public.profiles p WHERE p.id = current_setting('splove.dual.friend1')::uuid), true);
  RAISE NOTICE 'PASS fixtures: confirmed sponsor and synthetic new accounts';
END $$;


SET LOCAL ROLE authenticated;
DO $$
DECLARE j jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.dual.friend1'),true);
  j := public.claim_referral_invite(current_setting('splove.dual.code'));
  IF j->>'reserved' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL pre-177 reservation: %', j; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.role','',true), set_config('request.jwt.claim.sub','',true);
UPDATE public.profiles SET photo1_status = 'approved', photo2_status = 'approved',
  profile_completed = true, onboarding_completed = true, onboarding_done = true
WHERE id = current_setting('splove.dual.friend1')::uuid;
SET LOCAL ROLE authenticated;
DO $$
DECLARE j jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.dual.friend1'),true);
  j := public.complete_referral(auth.uid(),NULL);
  IF j->>'reward_granted' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL pre-177 conversion: %', j; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.role','',true), set_config('request.jwt.claim.sub','',true);

DO $$
DECLARE n text; v_row jsonb;
BEGIN
  IF (SELECT undo_swipe_credits FROM public.profiles WHERE id = current_setting('splove.dual.sponsor')::uuid) IS DISTINCT FROM 5
    OR (SELECT undo_swipe_credits FROM public.profiles WHERE id = current_setting('splove.dual.friend1')::uuid) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'FAIL pre-177 balances';
  END IF;
  -- Save the pre-migration paid-option state for all synthetic accounts.
  FOREACH n IN ARRAY ARRAY['sponsor','friend1','friend2','friend3','friend4','noinvite','incomplete'] LOOP
    SELECT to_jsonb(p) INTO v_row FROM public.profiles p WHERE p.id = current_setting('splove.dual.' || n)::uuid;
    PERFORM set_config('splove.dual.before_' || n,v_row::text,true);
  END LOOP;
  -- Observe the existing local verified 176 conversion, without modifying it.
  IF EXISTS (
    SELECT 1 FROM public.referral_registration_claims q
    JOIN public.referral_conversions c USING (referee_id)
    JOIN public.profiles p ON p.id=q.referee_id AND p.referred_by_user_id=q.referrer_id
    WHERE q.referee_id='b6571b24-636f-45a7-989e-2e86f50b3afd'
      AND q.referrer_id='c16cdd67-122f-4782-bf06-fd62b0f07b11'
      AND q.completed_at IS NOT NULL AND q.closed_at IS NOT NULL
      AND c.referrer_id=q.referrer_id AND c.referral_code=q.referral_code
  ) THEN
    PERFORM set_config('splove.dual.real_friend_before',
       (SELECT COALESCE(undo_swipe_credits,0)::text FROM public.profiles WHERE id='b6571b24-636f-45a7-989e-2e86f50b3afd'),true);
    PERFORM set_config('splove.dual.real_sponsor_before',
       (SELECT COALESCE(undo_swipe_credits,0)::text FROM public.profiles WHERE id='c16cdd67-122f-4782-bf06-fd62b0f07b11'),true);
  END IF;
  RAISE NOTICE 'PASS 176 fixture: sponsor has received exactly one Return, referee none';
END $$;
