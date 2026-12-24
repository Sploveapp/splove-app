-- Tests SQL 157 — Docker local uniquement (jetable).
\set ON_ERROR_STOP on

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION public._test_insert_auth_user(p_email text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, auth
AS $$
DECLARE
  v_id uuid := pg_catalog.gen_random_uuid();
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

DO $$
DECLARE
  v_a uuid;
  v_b uuid;
  v_sub uuid;
  v_otid text := 'otid-local-157-test';
  v_res jsonb;
  v_cfg text;
  v_detached boolean;
  v_ext text;
  v_prov text;
  v_auth_left boolean;
  v_prof_left boolean;
  v_claim_n integer;
  v_claim_n2 integer;
  v_exec_auth boolean;
  v_exec_anon boolean;
  v_exec_svc boolean;
  v_blocked boolean := false;
  v_fk text;
BEGIN
  -- 1) Migration 157 : objets + FK Apple SET NULL
  IF to_regclass('public.account_deletion_requests') IS NULL THEN
    RAISE EXCEPTION 'TEST 1 FAIL: account_deletion_requests missing';
  END IF;
  SELECT pg_get_constraintdef(oid) INTO v_fk
  FROM pg_constraint
  WHERE conname = 'subscriptions_profile_id_auth_users_fkey';
  IF v_fk IS NULL OR v_fk NOT ILIKE '%ON DELETE SET NULL%' THEN
    RAISE EXCEPTION 'TEST 1 FAIL: subscriptions FK SET NULL missing: %', v_fk;
  END IF;
  SELECT unnest(p.proconfig) INTO v_cfg
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'commit_account_deletion'
  LIMIT 1;
  IF v_cfg IS DISTINCT FROM 'search_path=pg_catalog' THEN
    RAISE EXCEPTION 'TEST 2 FAIL: search_path=%', v_cfg;
  END IF;
  RAISE NOTICE 'TEST 1 OK: migration 157 objects';
  RAISE NOTICE 'TEST 2 OK: search_path=pg_catalog';

  -- 7) Permissions RPC
  SELECT has_function_privilege('authenticated', 'public.commit_account_deletion(uuid)', 'EXECUTE')
    INTO v_exec_auth;
  SELECT has_function_privilege('anon', 'public.commit_account_deletion(uuid)', 'EXECUTE')
    INTO v_exec_anon;
  SELECT has_function_privilege('service_role', 'public.commit_account_deletion(uuid)', 'EXECUTE')
    INTO v_exec_svc;
  IF v_exec_auth OR v_exec_anon THEN
    RAISE EXCEPTION 'TEST 7 FAIL: commit executable by client roles auth=% anon=%', v_exec_auth, v_exec_anon;
  END IF;
  IF v_exec_svc IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST 7 FAIL: service_role missing EXECUTE on commit';
  END IF;
  SELECT has_function_privilege('authenticated', 'public.claim_account_deletion_storage_jobs(integer)', 'EXECUTE')
    INTO v_exec_auth;
  SELECT has_function_privilege('service_role', 'public.claim_account_deletion_storage_jobs(integer)', 'EXECUTE')
    INTO v_exec_svc;
  IF v_exec_auth THEN
    RAISE EXCEPTION 'TEST 7 FAIL: claim executable by authenticated';
  END IF;
  IF v_exec_svc IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST 7 FAIL: service_role missing EXECUTE on claim';
  END IF;
  RAISE NOTICE 'TEST 7 OK: RPC grants';

  DELETE FROM public.subscriptions WHERE external_id = v_otid AND provider = 'apple';
  DELETE FROM public.account_deletion_requests
  WHERE user_id IN (SELECT u.id FROM auth.users u WHERE u.email LIKE 'del.%.157@test.local');
  DELETE FROM auth.users WHERE email LIKE 'del.%.157@test.local';

  v_a := public._test_insert_auth_user('del.a.157@test.local');
  v_b := public._test_insert_auth_user('del.b.157@test.local');

  INSERT INTO public.subscriptions (profile_id, plan, status, provider, external_id)
  VALUES (v_a, 'plus', 'active', 'apple', v_otid)
  RETURNING id INTO v_sub;

  INSERT INTO public.profile_boosts (profile_id, starts_at, ends_at)
  VALUES (v_a, now(), now() + interval '30 minutes');

  -- 3) Rollback si Auth bloqué
  CREATE TABLE public._157_auth_block (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE NO ACTION
  );
  INSERT INTO public._157_auth_block (user_id) VALUES (v_a);
  INSERT INTO public.account_deletion_requests (user_id, status)
  VALUES (v_a, 'pending')
  ON CONFLICT (user_id) DO UPDATE SET status = 'pending';

  BEGIN
    v_res := public.commit_account_deletion(v_a);
    RAISE EXCEPTION 'TEST 3 FAIL: expected FK failure, got %', v_res;
  EXCEPTION
    WHEN foreign_key_violation OR raise_exception THEN
      v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'TEST 3 FAIL: blocker did not fire';
  END IF;
  SELECT EXISTS(SELECT 1 FROM auth.users u WHERE u.id = v_a) INTO v_auth_left;
  SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id = v_a) INTO v_prof_left;
  IF NOT v_auth_left OR NOT v_prof_left THEN
    RAISE EXCEPTION 'TEST 3 FAIL: partial delete auth=% profile=%', v_auth_left, v_prof_left;
  END IF;
  IF (SELECT s.profile_id FROM public.subscriptions s WHERE s.id = v_sub) IS DISTINCT FROM v_a THEN
    RAISE EXCEPTION 'TEST 3 FAIL: Apple detached on rollback';
  END IF;
  IF (SELECT d.status FROM public.account_deletion_requests d WHERE d.user_id = v_a) IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'TEST 3 FAIL: tombstone status changed on rollback';
  END IF;
  DROP TABLE public._157_auth_block;
  RAISE NOTICE 'TEST 3 OK: auth failure rolls back';

  -- 4) SET NULL conserve OTID
  v_res := public.commit_account_deletion(v_a);
  IF COALESCE((v_res->>'ok')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST 4 FAIL: commit %', v_res;
  END IF;
  SELECT EXISTS(SELECT 1 FROM auth.users u WHERE u.id = v_a) INTO v_auth_left;
  SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id = v_a) INTO v_prof_left;
  IF v_auth_left OR v_prof_left THEN
    RAISE EXCEPTION 'TEST 4 FAIL: leftovers auth=% profile=%', v_auth_left, v_prof_left;
  END IF;
  SELECT s.profile_id IS NULL, s.external_id, s.provider
    INTO v_detached, v_ext, v_prov
  FROM public.subscriptions s WHERE s.id = v_sub;
  IF v_detached IS NOT TRUE OR v_ext IS DISTINCT FROM v_otid OR v_prov IS DISTINCT FROM 'apple' THEN
    RAISE EXCEPTION 'TEST 4 FAIL: apple row mutated detached=% ext=% prov=%', v_detached, v_ext, v_prov;
  END IF;
  IF EXISTS (SELECT 1 FROM public.profile_boosts b WHERE b.profile_id = v_a) THEN
    RAISE EXCEPTION 'TEST 4 FAIL: boosts not cascaded';
  END IF;
  RAISE NOTICE 'TEST 4 OK: Apple preserved, boosts cascaded';

  -- 6) Idempotence commit
  v_res := public.commit_account_deletion(v_a);
  IF COALESCE((v_res->>'ok')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST 6a FAIL: second commit %', v_res;
  END IF;
  UPDATE public.account_deletion_requests SET status = 'completed' WHERE user_id = v_a;
  v_res := public.commit_account_deletion(v_a);
  IF COALESCE((v_res->>'already_completed')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST 6b FAIL: completed path %', v_res;
  END IF;
  RAISE NOTICE 'TEST 6 OK: commit idempotent';

  -- 5) Refus réattribution OTID
  BEGIN
    UPDATE public.subscriptions
    SET profile_id = v_b
    WHERE id = v_sub;
    RAISE EXCEPTION 'TEST 5 FAIL: rebind UPDATE succeeded';
  EXCEPTION
    WHEN check_violation OR integrity_constraint_violation THEN
      NULL;
  END;
  BEGIN
    INSERT INTO public.subscriptions (profile_id, plan, status, provider, external_id)
    VALUES (v_b, 'plus', 'active', 'apple', v_otid);
    RAISE EXCEPTION 'TEST 5 FAIL: duplicate OTID insert succeeded';
  EXCEPTION
    WHEN unique_violation THEN
      NULL;
  END;
  IF (SELECT s.profile_id FROM public.subscriptions s WHERE s.id = v_sub) IS NOT NULL THEN
    RAISE EXCEPTION 'TEST 5 FAIL: profile_id rebound';
  END IF;
  BEGIN
    UPDATE public.subscriptions
    SET provider = 'other',
        external_id = 'otid-stolen-157',
        profile_id = v_b
    WHERE id = v_sub;
    RAISE EXCEPTION 'TEST 5 FAIL: scramble rebind UPDATE succeeded';
  EXCEPTION
    WHEN check_violation OR integrity_constraint_violation THEN
      NULL;
  END;
  IF (SELECT s.external_id FROM public.subscriptions s WHERE s.id = v_sub) IS DISTINCT FROM v_otid THEN
    RAISE EXCEPTION 'TEST 5 FAIL: external_id mutated via scramble';
  END IF;
  RAISE NOTICE 'TEST 5 OK: Apple rebind refused';

  -- 8) Reprise Storage (claim / lease / retry)
  UPDATE public.account_deletion_requests
  SET status = 'storage_pending',
      storage_attempts = 2,
      next_retry_at = NULL,
      alerted_at = NULL
  WHERE user_id = v_a;

  SELECT count(*) INTO v_claim_n
  FROM public.claim_account_deletion_storage_jobs(20)
  WHERE user_id = v_a;
  IF v_claim_n <> 1 THEN
    RAISE EXCEPTION 'TEST 8a FAIL: first claim n=%', v_claim_n;
  END IF;
  SELECT count(*) INTO v_claim_n2
  FROM public.claim_account_deletion_storage_jobs(20)
  WHERE user_id = v_a;
  IF v_claim_n2 <> 0 THEN
    RAISE EXCEPTION 'TEST 8b FAIL: lease not held n=%', v_claim_n2;
  END IF;
  UPDATE public.account_deletion_requests
  SET next_retry_at = now() - interval '1 second'
  WHERE user_id = v_a;
  SELECT count(*) INTO v_claim_n
  FROM public.claim_account_deletion_storage_jobs(20)
  WHERE user_id = v_a;
  IF v_claim_n <> 1 THEN
    RAISE EXCEPTION 'TEST 8c FAIL: retry claim n=%', v_claim_n;
  END IF;
  UPDATE public.account_deletion_requests
  SET status = 'completed',
      storage_attempts = 3,
      next_retry_at = NULL,
      last_error = NULL
  WHERE user_id = v_a;
  SELECT count(*) INTO v_claim_n
  FROM public.claim_account_deletion_storage_jobs(20)
  WHERE user_id = v_a;
  IF v_claim_n <> 0 THEN
    RAISE EXCEPTION 'TEST 8d FAIL: completed still claimed';
  END IF;
  RAISE NOTICE 'TEST 8 OK: storage claim retry';
END;
$$;

DROP FUNCTION IF EXISTS public._test_insert_auth_user(text);
