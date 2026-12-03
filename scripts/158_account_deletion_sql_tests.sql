-- Tests 158 étendue — conteneur isolé uniquement (jetable).
-- Ne pas exécuter sur 54330 / 54331 / 54332 / 54322 / prod.
-- Aucun session_replication_role, aucune suppression SQL de storage.objects.
\set ON_ERROR_STOP on

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public._158_test_results (
  test text PRIMARY KEY,
  status text NOT NULL,
  detail text
);
DELETE FROM public._158_test_results;

CREATE OR REPLACE FUNCTION public._158_insert_auth(p_email text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, auth
AS $$
DECLARE
  v_id uuid;
  v_instance uuid;
BEGIN
  SELECT u.id INTO v_id FROM auth.users AS u WHERE lower(u.email) = lower(p_email);
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  v_id := pg_catalog.gen_random_uuid();
  SELECT i.id INTO v_instance FROM auth.instances AS i LIMIT 1;
  IF v_instance IS NULL THEN
    v_instance := '00000000-0000-0000-0000-000000000000';
  END IF;
  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) VALUES (
    v_instance, v_id, 'authenticated', 'authenticated', p_email,
    extensions.crypt('LocalDeleteTest123!', extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()
  );
  RETURN v_id;
END;
$$;

DELETE FROM public.account_deletion_evidence WHERE deleted_user_id IN (
  SELECT id FROM auth.users WHERE email LIKE '%@test.local'
);
DELETE FROM public.account_deletion_requests WHERE user_id IN (
  SELECT id FROM auth.users WHERE email LIKE '%@test.local'
);
DELETE FROM public.likes WHERE liker_id IN (SELECT id FROM auth.users WHERE email LIKE '%@test.local')
  OR liked_id IN (SELECT id FROM auth.users WHERE email LIKE '%@test.local');
DELETE FROM public.subscriptions WHERE provider = 'apple' AND external_id LIKE 'otid-fictif-158%';
DELETE FROM public.profiles WHERE id IN (SELECT id FROM auth.users WHERE email LIKE '%@test.local');
DELETE FROM auth.users WHERE email LIKE '%@test.local';

-- V1 schema
DO $$
DECLARE
  v_fk text;
  v_boost text;
  v_orphans int;
  v_fn text;
BEGIN
  IF to_regclass('public.account_deletion_requests') IS NULL
     OR to_regclass('public.account_deletion_evidence') IS NULL THEN
    INSERT INTO public._158_test_results VALUES ('V1','failed','tombstone/evidence missing');
    RETURN;
  END IF;
  SELECT pg_get_constraintdef(oid) INTO v_fk
  FROM pg_constraint WHERE conname = 'subscriptions_profile_id_auth_users_fkey';
  IF v_fk IS NULL OR v_fk NOT ILIKE '%ON DELETE SET NULL%' THEN
    INSERT INTO public._158_test_results VALUES ('V1','failed','157 SET NULL missing');
    RETURN;
  END IF;
  SELECT pg_get_constraintdef(oid) INTO v_boost
  FROM pg_constraint WHERE conname = 'profile_boosts_user_id_auth_users_fkey';
  IF v_boost IS NULL OR v_boost NOT ILIKE '%ON DELETE CASCADE%' THEN
    INSERT INTO public._158_test_results VALUES ('V1','failed','boosts CASCADE missing: '||coalesce(v_boost,'null'));
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname='public' AND c.relname='profiles' AND con.contype='f'
      AND con.confrelid='auth.users'::regclass
  ) THEN
    INSERT INTO public._158_test_results VALUES ('V1','failed','profiles FK globale present');
    RETURN;
  END IF;
  SELECT count(*) INTO v_orphans FROM public.profiles p
  WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.id);
  IF v_orphans <> 6 THEN
    INSERT INTO public._158_test_results VALUES ('V1','failed','orphans='||v_orphans);
    RETURN;
  END IF;
  v_fn := pg_get_functiondef('public.commit_account_deletion(uuid)'::regprocedure);
  IF v_fn ILIKE '%session_replication_role%' OR v_fn ILIKE '%storage.objects%' THEN
    INSERT INTO public._158_test_results VALUES ('V1','failed','RPC still touches replica or storage.objects');
    RETURN;
  END IF;
  IF to_regprocedure('public.account_deletion_evidence_retention()') IS NULL
     OR to_regprocedure('public.purge_account_deletion_evidence(timestamptz)') IS NULL THEN
    INSERT INTO public._158_test_results VALUES ('V1','failed','retention/purge missing');
    RETURN;
  END IF;
  IF public.account_deletion_evidence_retention() IS DISTINCT FROM interval '24 months' THEN
    INSERT INTO public._158_test_results VALUES ('V1','failed','retention interval unexpected');
    RETURN;
  END IF;
  INSERT INTO public._158_test_results VALUES ('V1','passed','157+158 objects; no replica/SQL storage; boosts CASCADE; 6 orphans');
END;
$$;

-- V11 grants
DO $$
DECLARE
  v_auth boolean;
  v_anon boolean;
  v_svc boolean;
  v_purge_auth boolean;
  v_purge_svc boolean;
BEGIN
  SELECT has_function_privilege('authenticated', 'public.commit_account_deletion(uuid)', 'EXECUTE') INTO v_auth;
  SELECT has_function_privilege('anon', 'public.commit_account_deletion(uuid)', 'EXECUTE') INTO v_anon;
  SELECT has_function_privilege('service_role', 'public.commit_account_deletion(uuid)', 'EXECUTE') INTO v_svc;
  SELECT has_function_privilege('authenticated', 'public.purge_account_deletion_evidence(timestamptz)', 'EXECUTE') INTO v_purge_auth;
  SELECT has_function_privilege('service_role', 'public.purge_account_deletion_evidence(timestamptz)', 'EXECUTE') INTO v_purge_svc;
  IF v_auth OR v_anon OR v_svc IS NOT TRUE OR v_purge_auth OR v_purge_svc IS NOT TRUE THEN
    INSERT INTO public._158_test_results VALUES ('V11','failed', format('auth=%s anon=%s svc=%s purge_auth=%s purge_svc=%s', v_auth, v_anon, v_svc, v_purge_auth, v_purge_svc));
  ELSIF has_table_privilege('authenticated', 'public.account_deletion_evidence', 'SELECT') THEN
    INSERT INTO public._158_test_results VALUES ('V11','failed','authenticated can SELECT evidence');
  ELSE
    INSERT INTO public._158_test_results VALUES ('V11','passed','RPC+purge service_role only; evidence not selectable by authenticated');
  END IF;
END;
$$;

-- V9 rollback
DO $$
DECLARE
  v_a uuid;
  v_otid text := 'otid-fictif-158-rollback';
  v_sub uuid;
  v_blocked boolean := false;
BEGIN
  v_a := public._158_insert_auth('del.v9.158@test.local');
  INSERT INTO public.subscriptions (profile_id, plan, status, provider, external_id)
  VALUES (v_a, 'plus', 'active', 'apple', v_otid) RETURNING id INTO v_sub;
  INSERT INTO public.account_deletion_requests (user_id, status) VALUES (v_a, 'pending');
  CREATE TABLE public._158_auth_block (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE NO ACTION
  );
  INSERT INTO public._158_auth_block VALUES (v_a);
  BEGIN
    PERFORM public.commit_account_deletion(v_a);
  EXCEPTION WHEN OTHERS THEN
    v_blocked := true;
  END;
  IF v_blocked
     AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = v_a)
     AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_a)
     AND (SELECT s.profile_id FROM public.subscriptions s WHERE s.id = v_sub) IS NOT DISTINCT FROM v_a
     AND (SELECT d.status FROM public.account_deletion_requests d WHERE d.user_id = v_a) = 'pending' THEN
    INSERT INTO public._158_test_results VALUES ('V9','passed','FK block rolls back Auth+profil+Apple+tombstone');
  ELSE
    INSERT INTO public._158_test_results VALUES ('V9','failed','partial commit on rollback path');
  END IF;
  DROP TABLE public._158_auth_block;
  DELETE FROM public.account_deletion_requests WHERE user_id = v_a;
  DELETE FROM public.subscriptions WHERE id = v_sub;
  DELETE FROM public.profiles WHERE id = v_a;
  DELETE FROM auth.users WHERE id = v_a;
END;
$$;

-- Main path V2–V8, V10, V12, V13 (+ V8b sans report)
DO $$
DECLARE
  v_a uuid;
  v_b uuid;
  v_c uuid;
  v_d uuid;
  v_match uuid;
  v_conv uuid;
  v_sub uuid;
  v_boost uuid;
  v_otid text := 'otid-fictif-158-apple';
  v_res jsonb;
  v_objects_before int;
  v_objects_after int;
  v_orphans int;
  v_users int;
  v_likes_bc int;
  v_ar int;
  v_retain interval;
  v_payload jsonb;
BEGIN
  SELECT count(*) INTO v_objects_before FROM storage.objects;
  v_a := public._158_insert_auth('del.va.158@test.local');
  v_b := public._158_insert_auth('del.vb.158@test.local');
  v_c := public._158_insert_auth('del.vc.158@test.local');

  INSERT INTO public.subscriptions (profile_id, plan, status, provider, external_id)
  VALUES (v_a, 'plus', 'active', 'apple', v_otid) RETURNING id INTO v_sub;
  INSERT INTO public.profile_boosts (user_id, active, ends_at, status)
  VALUES (v_a, true, now() + interval '30 minutes', 'active') RETURNING id INTO v_boost;

  INSERT INTO public.likes (liker_id, liked_id) VALUES (v_a, v_b), (v_b, v_a), (v_c, v_b);
  INSERT INTO public.matches (user_a, user_b, initiator_user)
  VALUES (v_a, v_b, v_a) RETURNING id INTO v_match;
  INSERT INTO public.conversations (match_id) VALUES (v_match) RETURNING id INTO v_conv;
  INSERT INTO public.messages (conversation_id, sender_id, body)
  VALUES (v_conv, v_a, 'hello-from-a'), (v_conv, v_b, 'hello-from-b');
  INSERT INTO public.activity_proposals (conversation_id, proposer_id, sport, status, time_slot)
  VALUES (v_conv, v_a, 'tennis', 'pending', 'morning');

  INSERT INTO public.photo_reports (reported_user_id, reporter_user_id, photo_slot, reason, status)
  VALUES (v_a, v_b, 1, 'test-report', 'open');
  INSERT INTO public.user_reports (reporter_id, reported_user_id, reason)
  VALUES (v_b, v_a, 'test-user-report');

  INSERT INTO public.account_deletion_requests (user_id, status) VALUES (v_a, 'pending');
  v_res := public.commit_account_deletion(v_a);

  -- V2 boosts
  IF COALESCE((v_res->>'ok')::boolean, false)
     AND NOT EXISTS (SELECT 1 FROM public.profile_boosts b WHERE b.id = v_boost)
     AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = v_a) THEN
    INSERT INTO public._158_test_results VALUES ('V2','passed','commit OK; boost cascaded; auth gone');
  ELSE
    INSERT INTO public._158_test_results VALUES ('V2','failed', coalesce(v_res::text,'no res'));
  END IF;

  -- V3 Apple
  IF EXISTS (
       SELECT 1 FROM public.subscriptions s
       WHERE s.id = v_sub AND s.profile_id IS NULL
         AND s.external_id = v_otid AND s.provider = 'apple'
     )
     AND EXISTS (
       SELECT 1 FROM pg_trigger WHERE tgname = 'subscriptions_prevent_apple_rebind'
     ) THEN
    BEGIN
      UPDATE public.subscriptions SET profile_id = v_b WHERE id = v_sub;
      INSERT INTO public._158_test_results VALUES ('V3','failed','rebind succeeded');
    EXCEPTION WHEN check_violation OR integrity_constraint_violation THEN
      INSERT INTO public._158_test_results VALUES ('V3','passed','Apple row+OTID kept; rebind refused');
    END;
  ELSE
    INSERT INTO public._158_test_results VALUES ('V3','failed','apple row mutated or missing');
  END IF;

  -- V4 profile
  SELECT count(*) INTO v_orphans FROM public.profiles p
  WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.id);
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_a)
     AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_b)
     AND v_orphans = 6 THEN
    INSERT INTO public._158_test_results VALUES ('V4','passed','target profile gone; peer kept; 6 orphans unchanged');
  ELSE
    INSERT INTO public._158_test_results VALUES ('V4','failed','orphans='||v_orphans);
  END IF;

  -- V5 proposals
  IF NOT EXISTS (SELECT 1 FROM public.activity_proposals ap WHERE ap.proposer_id = v_a) THEN
    INSERT INTO public._158_test_results VALUES ('V5','passed','deleted user proposals removed; no 23503');
  ELSE
    INSERT INTO public._158_test_results VALUES ('V5','failed','proposals remain');
  END IF;

  -- V6 match/conversation/messages
  IF NOT EXISTS (SELECT 1 FROM public.matches m WHERE m.id = v_match)
     AND NOT EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = v_conv)
     AND NOT EXISTS (SELECT 1 FROM public.messages msg WHERE msg.conversation_id = v_conv) THEN
    INSERT INTO public._158_test_results VALUES ('V6','passed','match+conversation+messages gone for peer');
  ELSE
    INSERT INTO public._158_test_results VALUES ('V6','failed','chat leftovers');
  END IF;

  -- V7 likes
  SELECT count(*) INTO v_likes_bc FROM public.likes WHERE liker_id = v_c AND liked_id = v_b;
  IF NOT EXISTS (SELECT 1 FROM public.likes l WHERE l.liker_id = v_a OR l.liked_id = v_a)
     AND v_likes_bc = 1 THEN
    INSERT INTO public._158_test_results VALUES ('V7','passed','deleted likes gone; C→B intact');
  ELSE
    INSERT INTO public._158_test_results VALUES ('V7','failed','likes_bc='||v_likes_bc);
  END IF;

  -- V8 evidence minimale, pas de conversation
  SELECT retain_until - created_at, payload INTO v_retain, v_payload
  FROM public.account_deletion_evidence
  WHERE deleted_user_id = v_a AND kind = 'photo_report'
  LIMIT 1;
  IF EXISTS (SELECT 1 FROM public.account_deletion_evidence e WHERE e.deleted_user_id = v_a AND e.kind = 'photo_report')
     AND EXISTS (SELECT 1 FROM public.account_deletion_evidence e WHERE e.deleted_user_id = v_a AND e.kind = 'user_report')
     AND NOT EXISTS (
       SELECT 1 FROM public.account_deletion_evidence e
       WHERE e.deleted_user_id = v_a
         AND e.kind NOT IN ('profile_report', 'user_report', 'photo_report')
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.account_deletion_evidence e
       WHERE e.deleted_user_id = v_a
         AND (e.payload ? 'comment' OR e.payload ? 'details' OR e.payload ? 'body' OR e.payload ? 'messages')
     )
     AND COALESCE(v_payload ? 'id', false) AND COALESCE(v_payload ? 'reason', false)
     AND COALESCE(v_payload ? 'photo_slot', false)
     AND v_retain >= interval '23 months' AND v_retain <= interval '25 months' THEN
    INSERT INTO public._158_test_results VALUES ('V8','passed','ids/reason/dates only; no chat archive; retain ~24 months (juridique TBD)');
  ELSE
    INSERT INTO public._158_test_results VALUES ('V8','failed','evidence too wide or retain='||coalesce(v_retain::text,'null'));
  END IF;

  -- V10 RPC ne touche pas storage.objects
  SELECT count(*) INTO v_objects_after FROM storage.objects;
  IF v_objects_after = v_objects_before
     AND pg_get_functiondef('public.commit_account_deletion(uuid)'::regprocedure)
         NOT ILIKE '%storage.objects%' THEN
    INSERT INTO public._158_test_results VALUES ('V10','passed','RPC leaves storage.objects count unchanged');
  ELSE
    INSERT INTO public._158_test_results VALUES ('V10','failed', format('before=%s after=%s', v_objects_before, v_objects_after));
  END IF;

  -- V12 idempotence
  UPDATE public.account_deletion_requests SET status = 'completed' WHERE user_id = v_a;
  v_res := public.commit_account_deletion(v_a);
  IF COALESCE((v_res->>'already_completed')::boolean, false) IS TRUE THEN
    INSERT INTO public._158_test_results VALUES ('V12','passed','completed is idempotent');
  ELSE
    INSERT INTO public._158_test_results VALUES ('V12','failed', v_res::text);
  END IF;

  -- V13 handle_new_user + tombstone
  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  )
  SELECT i.id, v_a, 'authenticated', 'authenticated', 'del.va.resurrect.158@test.local',
         extensions.crypt('LocalDeleteTest123!', extensions.gen_salt('bf')), now(),
         '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()
  FROM auth.instances i LIMIT 1;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_a) THEN
    INSERT INTO public._158_test_results VALUES ('V13','passed','tombstone blocks profile reincarnation');
  ELSE
    INSERT INTO public._158_test_results VALUES ('V13','failed','profile reappeared');
  END IF;
  DELETE FROM auth.users WHERE id = v_a;

  -- V8b no report → aucune preuve
  v_d := public._158_insert_auth('del.vd.158@test.local');
  INSERT INTO public.matches (user_a, user_b, initiator_user) VALUES (v_d, v_b, v_d) RETURNING id INTO v_match;
  INSERT INTO public.conversations (match_id) VALUES (v_match) RETURNING id INTO v_conv;
  INSERT INTO public.messages (conversation_id, sender_id, body) VALUES (v_conv, v_d, 'no-report');
  INSERT INTO public.account_deletion_requests (user_id, status) VALUES (v_d, 'pending');
  PERFORM public.commit_account_deletion(v_d);
  IF NOT EXISTS (
       SELECT 1 FROM public.account_deletion_evidence e
       WHERE e.deleted_user_id = v_d
     )
     AND NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.conversation_id = v_conv) THEN
    INSERT INTO public._158_test_results VALUES ('V8b','passed','no report: no evidence; messages still deleted');
  ELSE
    INSERT INTO public._158_test_results VALUES ('V8b','failed','evidence without report or messages left');
  END IF;

  -- V4 isolation leftover users
  SELECT count(*) INTO v_users FROM auth.users WHERE coalesce(email,'') NOT LIKE '%@test.local';
  SELECT count(*) INTO v_ar FROM public.subscriptions WHERE provider = 'app_review';
  IF v_users = 35 AND v_ar = 1 AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_b)
     AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_c) THEN
    INSERT INTO public._158_test_results VALUES ('V4b','passed','35 restored users + app_review + peers');
  ELSE
    INSERT INTO public._158_test_results VALUES ('V4b','failed','users='||v_users||' ar='||v_ar);
  END IF;
END;
$$;

-- V4 isolation counts (restored snapshot)
DO $$
DECLARE
  v_users int;
  v_likes int;
  v_msg int;
  v_ar int;
BEGIN
  SELECT count(*) INTO v_users FROM auth.users WHERE coalesce(email,'') NOT LIKE '%@test.local';
  SELECT count(*) INTO v_likes FROM public.likes l
    WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id IN (l.liker_id, l.liked_id) AND u.email LIKE '%@test.local');
  SELECT count(*) INTO v_msg FROM public.messages;
  SELECT count(*) INTO v_ar FROM public.subscriptions WHERE provider = 'app_review';
  IF v_users = 35 AND v_likes = 101 AND v_ar = 1 THEN
    INSERT INTO public._158_test_results VALUES ('V4c','passed', format('users=35 likes_restored=101 app_review=1 messages_now=%s', v_msg));
  ELSE
    INSERT INTO public._158_test_results VALUES ('V4c','failed', format('users=%s likes=%s ar=%s msg=%s', v_users, v_likes, v_ar, v_msg));
  END IF;
END;
$$;

-- V14 purge evidence (p_now injectable)
DO $$
DECLARE
  v_old uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  v_keep uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  v_n int;
BEGIN
  INSERT INTO public.account_deletion_evidence (deleted_user_id, kind, payload, retain_until)
  VALUES
    (v_old, 'photo_report', '{"id":"old"}'::jsonb, timestamptz '2020-01-01 00:00:00+00'),
    (v_keep, 'user_report', '{"id":"keep"}'::jsonb, timestamptz '2099-01-01 00:00:00+00');
  v_n := public.purge_account_deletion_evidence(timestamptz '2024-01-01 00:00:00+00');
  IF v_n >= 1
     AND NOT EXISTS (SELECT 1 FROM public.account_deletion_evidence e WHERE e.deleted_user_id = v_old)
     AND EXISTS (SELECT 1 FROM public.account_deletion_evidence e WHERE e.deleted_user_id = v_keep) THEN
    INSERT INTO public._158_test_results VALUES ('V14','passed','purge removes expired evidence only');
  ELSE
    INSERT INTO public._158_test_results VALUES ('V14','failed','purged='||v_n);
  END IF;
  DELETE FROM public.account_deletion_evidence WHERE deleted_user_id IN (v_old, v_keep);
END;
$$;

-- cleanup fictional (pas de Storage SQL)
DELETE FROM public.likes WHERE liker_id IN (SELECT id FROM auth.users WHERE email LIKE '%@test.local')
  OR liked_id IN (SELECT id FROM auth.users WHERE email LIKE '%@test.local');
DELETE FROM public.subscriptions WHERE provider = 'apple' AND external_id LIKE 'otid-fictif-158%';
DELETE FROM public.account_deletion_evidence
 WHERE deleted_user_id NOT IN (
   SELECT id FROM auth.users WHERE coalesce(email, '') NOT LIKE '%@test.local'
 );
DELETE FROM public.account_deletion_requests
 WHERE user_id NOT IN (
   SELECT id FROM auth.users WHERE coalesce(email, '') NOT LIKE '%@test.local'
 );
DELETE FROM public.profiles WHERE id IN (SELECT id FROM auth.users WHERE email LIKE '%@test.local');
DELETE FROM auth.users WHERE email LIKE '%@test.local';

DROP FUNCTION IF EXISTS public._158_insert_auth(text);

SELECT test, status, detail FROM public._158_test_results ORDER BY test;
