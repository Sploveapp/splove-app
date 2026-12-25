-- Local-only regression. Run migration + this file INSIDE an outer BEGIN/ROLLBACK.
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
  PERFORM set_config('splove.referral.old', v_source.id::text, true);
  FOREACH v_name IN ARRAY ARRAY['sponsor','friend1','friend2','noinvite','incomplete','unconfirmed'] LOOP
    v_id := gen_random_uuid();
    PERFORM set_config('splove.referral.' || v_name, v_id::text, true);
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
  -- Set photo approvals server-side ONLY for these transaction-local fixtures.
  UPDATE public.profiles SET photo1_status = 'approved', photo2_status = 'approved',
    profile_completed = true, onboarding_completed = true, onboarding_done = true
  WHERE id = current_setting('splove.referral.sponsor')::uuid;
  UPDATE public.profiles SET undo_swipe_credits = 4
  WHERE id = current_setting('splove.referral.sponsor')::uuid;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p
    WHERE p.id = current_setting('splove.referral.sponsor')::uuid
      AND public.referral_profile_eligible(p)) THEN
    RAISE EXCEPTION 'Sponsor fixture not eligible';
  END IF;
  SELECT referral_code INTO v_name FROM public.profiles
    WHERE id = current_setting('splove.referral.sponsor')::uuid;
  PERFORM set_config('splove.referral.code', v_name, true);
  SELECT referral_code INTO v_name FROM public.profiles
    WHERE id = current_setting('splove.referral.friend1')::uuid;
  PERFORM set_config('splove.referral.selfcode', v_name, true);
  PERFORM set_config('splove.referral.sponsor_before',
    (SELECT to_jsonb(p)::text FROM public.profiles p WHERE p.id = current_setting('splove.referral.sponsor')::uuid), true);
  PERFORM set_config('splove.referral.friend1_before',
    (SELECT to_jsonb(p)::text FROM public.profiles p WHERE p.id = current_setting('splove.referral.friend1')::uuid), true);
  RAISE NOTICE 'PASS fixtures: confirmed sponsor and synthetic new accounts';
END $$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  j jsonb;
  code text := current_setting('splove.referral.code');
  f1 uuid := current_setting('splove.referral.friend1')::uuid;
  f2 uuid := current_setting('splove.referral.friend2')::uuid;
BEGIN
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.referral.old'),true);
  j := public.claim_referral_invite(code);
  IF j->>'error' IS DISTINCT FROM 'registration_closed' THEN RAISE EXCEPTION 'FAIL existing account: %', j; END IF;
  RAISE NOTICE 'PASS existing accounts cannot claim retrospectively';

  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.referral.unconfirmed'),true);
  j := public.claim_referral_invite(code);
  IF j->>'error' IS DISTINCT FROM 'account_unconfirmed' THEN RAISE EXCEPTION 'FAIL unconfirmed: %', j; END IF;
  RAISE NOTICE 'PASS unconfirmed account excluded';

  PERFORM set_config('request.jwt.claim.sub',f1::text,true);
  -- A user editing their own profile must not mint a different code or credit.
  BEGIN
    UPDATE public.profiles SET referral_code = 'HIJACK123', undo_swipe_credits = 99 WHERE id = f1;
  EXCEPTION WHEN insufficient_privilege THEN
    NULL; -- refusing the write is also acceptable
  END;
  j := public.claim_referral_invite(current_setting('splove.referral.selfcode'));
  IF j->>'error' IS DISTINCT FROM 'self_referral' THEN RAISE EXCEPTION 'FAIL self: %', j; END IF;
  j := public.claim_referral_invite(code);
  IF j->>'reserved' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL reservation: %', j; END IF;
  j := public.claim_referral_invite(code);
  IF j->>'already_reserved' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL reservation retry: %', j; END IF;
  j := public.claim_referral_invite('OTHER123');
  IF j->>'error' IS DISTINCT FROM 'registration_closed' THEN RAISE EXCEPTION 'FAIL change sponsor: %', j; END IF;
  j := public.complete_referral(f1, 'OTHER123');
  IF j->>'error' IS DISTINCT FROM 'code_mismatch' THEN RAISE EXCEPTION 'FAIL altered code: %', j; END IF;
  j := public.complete_referral(f2, code);
  IF j->>'error' IS DISTINCT FROM 'forbidden' THEN RAISE EXCEPTION 'FAIL cross-account: %', j; END IF;
  j := public.complete_referral(f1, code);
  IF j->>'error' IS DISTINCT FROM 'profile_not_ready' THEN RAISE EXCEPTION 'FAIL premature reward: %', j; END IF;
  RAISE NOTICE 'PASS no self-referral, no changed sponsor, no cross-account, no early reward';

  PERFORM set_config('request.jwt.claim.sub',f2::text,true);
  j := public.claim_referral_invite(code);
  IF j->>'reserved' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL reservation friend2: %', j; END IF;

  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.referral.incomplete'),true);
  j := public.claim_referral_invite(code);
  IF j->>'reserved' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL incomplete reservation: %', j; END IF;
  IF has_table_privilege('authenticated','public.referral_return_rewards','INSERT')
     OR has_table_privilege('authenticated','public.referral_registration_claims','UPDATE')
     OR has_table_privilege('authenticated','public.referral_conversions','INSERT')
     OR has_function_privilege('anon','public.complete_referral(uuid,text)','EXECUTE') THEN
    RAISE EXCEPTION 'FAIL direct access';
  END IF;
  RAISE NOTICE 'PASS client cannot write reward, reservation or conversion ledgers';
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.role','',true), set_config('request.jwt.claim.sub','',true);

DO $$
BEGIN
  IF (SELECT undo_swipe_credits FROM public.profiles WHERE id = current_setting('splove.referral.sponsor')::uuid) <> 4 THEN
    RAISE EXCEPTION 'FAIL early credit change';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = current_setting('splove.referral.friend1')::uuid
             AND (p.referral_code IS DISTINCT FROM current_setting('splove.referral.selfcode')
             OR p.undo_swipe_credits IS DISTINCT FROM (current_setting('splove.referral.friend1_before')::jsonb->>'undo_swipe_credits')::int)) THEN
    RAISE EXCEPTION 'FAIL direct code/credit edit';
  END IF;
  RAISE NOTICE 'PASS direct code/credit edit blocked';
  UPDATE public.profiles SET photo1_status = 'approved', photo2_status = 'approved',
    profile_completed = true, onboarding_completed = true, onboarding_done = true
  WHERE id IN (current_setting('splove.referral.friend1')::uuid,
               current_setting('splove.referral.friend2')::uuid,
               current_setting('splove.referral.noinvite')::uuid);
  -- Even falsely marked completed by a privileged server, a failed photo
  -- cannot trigger the reward: the readiness guard is checked again.
  UPDATE public.profiles SET photo1_status = 'approved', photo2_status = 'rejected',
    profile_completed = true, onboarding_completed = true, onboarding_done = true
  WHERE id = current_setting('splove.referral.incomplete')::uuid;
END $$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  code text := current_setting('splove.referral.code');
  f1 uuid := current_setting('splove.referral.friend1')::uuid;
  j jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.referral.noinvite'),true);
  j := public.complete_referral(auth.uid(),code);
  IF j->>'no_referral' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL bypass reservation: %', j; END IF;
  j := public.claim_referral_invite(code);
  IF j->>'error' IS DISTINCT FROM 'registration_closed' THEN RAISE EXCEPTION 'FAIL claim after completion: %', j; END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.referral.incomplete'),true);
  j := public.complete_referral(auth.uid(),code);
  IF j->>'error' IS DISTINCT FROM 'profile_not_ready' THEN RAISE EXCEPTION 'FAIL invalid photo: %', j; END IF;
  RAISE NOTICE 'PASS no retroactive or unmoderated reward';

  PERFORM set_config('request.jwt.claim.sub',f1::text,true);
  j := public.complete_referral(f1,NULL);
  IF j->>'reward_granted' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL first award: %', j; END IF;
  j := public.complete_referral(f1,NULL);
  IF j->>'already_completed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL retry: %', j; END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.referral.sponsor'),true);
  j := public.get_my_referral_status();
  IF j->>'reward_received' IS DISTINCT FROM 'true'
     OR j->>'successful_referrals' IS DISTINCT FROM '1'
     OR j->>'code' IS DISTINCT FROM code THEN RAISE EXCEPTION 'FAIL status: %', j; END IF;
  RAISE NOTICE 'PASS first conversion earns exactly one reward, repeat is idempotent';
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.role','',true), set_config('request.jwt.claim.sub','',true);

DO $$
DECLARE
  before_row jsonb := current_setting('splove.referral.sponsor_before')::jsonb;
  friend_before jsonb := current_setting('splove.referral.friend1_before')::jsonb;
  after_row jsonb;
  k text;
BEGIN
  SELECT to_jsonb(p) INTO after_row FROM public.profiles p WHERE id = current_setting('splove.referral.sponsor')::uuid;
  IF (after_row->>'undo_swipe_credits')::int <> 5 THEN RAISE EXCEPTION 'FAIL credit not +1'; END IF;
  FOREACH k IN ARRAY ARRAY['boost_credits','second_chance_credits','rewind_credits','referral_plus_until','beta_splove_plus_unlocked'] LOOP
    IF before_row->k IS DISTINCT FROM after_row->k THEN RAISE EXCEPTION 'FAIL other reward changed: %', k; END IF;
  END LOOP;
  SELECT to_jsonb(p) INTO after_row FROM public.profiles p WHERE id = current_setting('splove.referral.friend1')::uuid;
  FOREACH k IN ARRAY ARRAY['undo_swipe_credits','boost_credits','second_chance_credits','rewind_credits','referral_plus_until','beta_splove_plus_unlocked'] LOOP
    IF friend_before->k IS DISTINCT FROM after_row->k THEN RAISE EXCEPTION 'FAIL referee reward changed: %', k; END IF;
  END LOOP;
  RAISE NOTICE 'PASS no other credit, Plus entitlement or referee reward changed';
  -- Simulate spending the earned credit and deleting the historic conversion
  -- (as when a friend deletes their account). Do not erase the lifetime ledger.
  UPDATE public.profiles SET undo_swipe_credits = undo_swipe_credits - 1
    WHERE id = current_setting('splove.referral.sponsor')::uuid;
  DELETE FROM public.referral_conversions WHERE referee_id = current_setting('splove.referral.friend1')::uuid;
END $$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE j jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.referral.friend2'),true);
  j := public.complete_referral(auth.uid(),NULL);
  IF j->>'reward_granted' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'FAIL second award: %', j; END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.referral.sponsor'),true);
  j := public.get_my_referral_status();
  IF j->>'reward_received' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL reward history: %', j; END IF;
  RAISE NOTICE 'PASS second friend counted without second reward, even after spending credit and loss of first conversion';
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.role','',true), set_config('request.jwt.claim.sub','',true);
DO $$
BEGIN
  IF (SELECT undo_swipe_credits FROM public.profiles WHERE id = current_setting('splove.referral.sponsor')::uuid) <> 4 THEN
    RAISE EXCEPTION 'FAIL duplicate credit';
  END IF;
  RAISE NOTICE 'PASS final balance: one credit granted in total';
END $$;
