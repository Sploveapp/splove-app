-- Comptes test Coup franc (LOCAL uniquement).
-- Crée auth.users + profiles complets sans API signup (contourne bug GoTrue/pgcrypto local).

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION public.generate_referral_code_raw()
RETURNS text
LANGUAGE sql
STABLE
AS $$ SELECT upper(substr(encode(extensions.gen_random_bytes(5), 'hex'), 1, 8)) $$;

DO $$
DECLARE
  v_a uuid;
  v_b uuid;
  v_sport_id bigint;
  v_instance_id uuid := '00000000-0000-0000-0000-000000000000';
  v_pass text := 'CoupFrancLocal123!';
BEGIN
  SELECT id INTO v_instance_id FROM auth.instances LIMIT 1;
  IF v_instance_id IS NULL THEN
    v_instance_id := '00000000-0000-0000-0000-000000000000';
  END IF;

  SELECT id INTO v_a FROM auth.users WHERE lower(email) = 'coupfranc.a@test.local';
  IF v_a IS NULL THEN
    v_a := gen_random_uuid();
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) VALUES (
      v_instance_id, v_a, 'authenticated', 'authenticated', 'coupfranc.a@test.local',
      extensions.crypt(v_pass, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()
    );
    INSERT INTO auth.identities (
      id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    ) VALUES (
      gen_random_uuid(), v_a, v_a::text,
      jsonb_build_object('sub', v_a::text, 'email', 'coupfranc.a@test.local'),
      'email', now(), now(), now()
    );
  END IF;

  SELECT id INTO v_b FROM auth.users WHERE lower(email) = 'coupfranc.b@test.local';
  IF v_b IS NULL THEN
    v_b := gen_random_uuid();
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) VALUES (
      v_instance_id, v_b, 'authenticated', 'authenticated', 'coupfranc.b@test.local',
      extensions.crypt(v_pass, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()
    );
    INSERT INTO auth.identities (
      id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    ) VALUES (
      gen_random_uuid(), v_b, v_b::text,
      jsonb_build_object('sub', v_b::text, 'email', 'coupfranc.b@test.local'),
      'email', now(), now(), now()
    );
  END IF;

  SELECT id INTO v_sport_id FROM public.sports ORDER BY id LIMIT 1;
  IF v_sport_id IS NULL THEN
    RAISE EXCEPTION 'Aucun sport en base — migrations incomplètes.';
  END IF;

  DELETE FROM public.second_chance_requests
  WHERE (sender_id = v_a AND recipient_id = v_b)
     OR (sender_id = v_b AND recipient_id = v_a);
  DELETE FROM public.in_app_notifications
  WHERE (user_id = v_a AND payload->>'actor_id' = v_b::text)
     OR (user_id = v_b AND payload->>'actor_id' = v_a::text);
  DELETE FROM public.likes
  WHERE (liker_id = v_a AND liked_id = v_b)
     OR (liker_id = v_b AND liked_id = v_a);
  DELETE FROM public.matches
  WHERE (user_a = v_a AND user_b = v_b)
     OR (user_a = v_b AND user_b = v_a);
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'blocks' AND column_name = 'blocker'
  ) THEN
    EXECUTE
      'DELETE FROM public.blocks WHERE (blocker = $1 AND blocked = $2) OR (blocker = $2 AND blocked = $1)'
      USING v_a, v_b;
  ELSE
    EXECUTE
      'DELETE FROM public.blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)'
      USING v_a, v_b;
  END IF;

  INSERT INTO public.profiles (
    id, first_name, gender, looking_for, birth_date, city, sport_phrase,
    profile_completed, onboarding_completed, onboarding_done,
    photo_verification_status, portrait_photo_status, body_photo_status, photo1_status,
    portrait_url, main_photo_url, latitude, longitude, second_chance_credits, is_seed_demo
  ) VALUES
  (
    v_a, 'Alex', 'Homme', 'Femme', '1995-01-15', 'Paris',
    'Coup franc test A — tennis ce week-end ?',
    true, true, true,
    'approved', 'approved', 'approved', 'approved',
    'https://picsum.photos/seed/coupfranc-a/800/1000',
    'https://picsum.photos/seed/coupfranc-a-main/800/1000',
    48.8566, 2.3522, 1, true
  ),
  (
    v_b, 'Sam', 'Femme', 'Homme', '1994-06-20', 'Paris',
    'Coup franc test B — padel ou course ?',
    true, true, true,
    'approved', 'approved', 'approved', 'approved',
    'https://picsum.photos/seed/coupfranc-b/800/1000',
    'https://picsum.photos/seed/coupfranc-b-main/800/1000',
    48.8566, 2.3522, 0, true
  )
  ON CONFLICT (id) DO UPDATE SET
    first_name = EXCLUDED.first_name,
    gender = EXCLUDED.gender,
    looking_for = EXCLUDED.looking_for,
    birth_date = EXCLUDED.birth_date,
    city = EXCLUDED.city,
    sport_phrase = EXCLUDED.sport_phrase,
    profile_completed = EXCLUDED.profile_completed,
    onboarding_completed = EXCLUDED.onboarding_completed,
    onboarding_done = EXCLUDED.onboarding_done,
    portrait_photo_status = EXCLUDED.portrait_photo_status,
    body_photo_status = EXCLUDED.body_photo_status,
    photo1_status = EXCLUDED.photo1_status,
    portrait_url = EXCLUDED.portrait_url,
    main_photo_url = EXCLUDED.main_photo_url,
    latitude = EXCLUDED.latitude,
    longitude = EXCLUDED.longitude,
    second_chance_credits = EXCLUDED.second_chance_credits,
    is_seed_demo = EXCLUDED.is_seed_demo;

  INSERT INTO public.profile_sports (profile_id, sport_id, level)
  VALUES (v_a, v_sport_id, 'intermediate'), (v_b, v_sport_id, 'intermediate')
  ON CONFLICT (profile_id, sport_id) DO UPDATE SET level = EXCLUDED.level;

  RAISE NOTICE 'Coup franc test users ready: A=%, B=%', v_a, v_b;
END $$;
