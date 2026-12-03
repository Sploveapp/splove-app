-- Tests RPC Coup franc — LOCAL uniquement (après seed coup_franc_local_test.sql).
\set ON_ERROR_STOP on

DO $$
DECLARE
  v_a uuid;
  v_b uuid;
  v_res jsonb;
  v_cnt integer;
  v_credits integer;
BEGIN
  SELECT id INTO v_a FROM auth.users WHERE email = 'coupfranc.a@test.local';
  SELECT id INTO v_b FROM auth.users WHERE email = 'coupfranc.b@test.local';
  IF v_a IS NULL OR v_b IS NULL THEN
    RAISE EXCEPTION 'TEST SETUP: comptes test absents';
  END IF;

  -- Reset état A→B
  DELETE FROM public.second_chance_requests WHERE sender_id = v_a AND recipient_id = v_b;
  DELETE FROM public.in_app_notifications WHERE user_id = v_b AND kind = 'coup_franc_received';
  UPDATE public.profiles SET second_chance_credits = 1 WHERE id = v_a;
  UPDATE public.profiles SET second_chance_credits = 0 WHERE id = v_b;

  PERFORM set_config('request.jwt.claim.sub', v_a::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);

  -- 1) get_coup_franc_access A→B
  v_res := public.get_coup_franc_access(v_b);
  IF (v_res->>'canSend')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST 1 FAIL: get_coup_franc_access expected canSend=true, got %', v_res;
  END IF;
  RAISE NOTICE 'TEST 1 OK: get_coup_franc_access canSend=true';

  -- 2) envoi Coup franc A→B
  v_res := public.send_coup_franc(v_b, 'Salut Sam, partant pour un tennis ?');
  IF (v_res->>'ok')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST 2 FAIL: send_coup_franc expected ok=true, got %', v_res;
  END IF;
  RAISE NOTICE 'TEST 2 OK: send_coup_franc ok=true';

  -- 3) crédit A passe de 1 à 0
  SELECT second_chance_credits INTO v_credits FROM public.profiles WHERE id = v_a;
  IF v_credits <> 0 THEN
    RAISE EXCEPTION 'TEST 3 FAIL: credits expected 0, got %', v_credits;
  END IF;
  RAISE NOTICE 'TEST 3 OK: credits=0';

  -- 4) une seule ligne
  SELECT count(*) INTO v_cnt FROM public.second_chance_requests WHERE sender_id = v_a AND recipient_id = v_b;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'TEST 4 FAIL: expected 1 row, got %', v_cnt;
  END IF;
  RAISE NOTICE 'TEST 4 OK: single row';

  -- 5) second envoi → already_sent
  v_res := public.send_coup_franc(v_b, 'Second message');
  IF v_res->>'error' IS DISTINCT FROM 'already_sent' THEN
    RAISE EXCEPTION 'TEST 5 FAIL: expected already_sent, got %', v_res;
  END IF;
  RAISE NOTICE 'TEST 5 OK: already_sent';

  -- 6) sans crédit → no_credits (B → A, 0 crédit, pas encore envoyé)
  PERFORM set_config('request.jwt.claim.sub', v_b::text, true);
  v_res := public.send_coup_franc(v_a, 'Sans crédit');
  IF v_res->>'error' IS DISTINCT FROM 'no_credits' THEN
    RAISE EXCEPTION 'TEST 6 FAIL: expected no_credits, got %', v_res;
  END IF;
  RAISE NOTICE 'TEST 6 OK: no_credits';

  -- 7) auto-envoi → own_profile
  PERFORM set_config('request.jwt.claim.sub', v_a::text, true);
  v_res := public.send_coup_franc(v_a, 'Moi-même');
  IF v_res->>'error' IS DISTINCT FROM 'own_profile' THEN
    RAISE EXCEPTION 'TEST 7 FAIL: expected own_profile, got %', v_res;
  END IF;
  RAISE NOTICE 'TEST 7 OK: own_profile';

  -- 8) après match → already_matched
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.matches (user_a, user_b)
  VALUES (LEAST(v_a, v_b), GREATEST(v_a, v_b))
  ON CONFLICT DO NOTHING;
  SET LOCAL session_replication_role = DEFAULT;
  DELETE FROM public.second_chance_requests WHERE sender_id = v_b AND recipient_id = v_a;
  UPDATE public.profiles SET second_chance_credits = 1 WHERE id = v_b;
  PERFORM set_config('request.jwt.claim.sub', v_b::text, true);
  v_res := public.send_coup_franc(v_a, 'Après match');
  IF v_res->>'error' IS DISTINCT FROM 'already_matched' THEN
    RAISE EXCEPTION 'TEST 8 FAIL: expected already_matched, got %', v_res;
  END IF;
  RAISE NOTICE 'TEST 8 OK: already_matched';
  DELETE FROM public.matches WHERE user_a = LEAST(v_a, v_b) AND user_b = GREATEST(v_a, v_b);

  -- 9) blocage → blocked
  PERFORM set_config('request.jwt.claim.sub', v_b::text, true);
  INSERT INTO public.blocks (blocker_id, blocked_id) VALUES (v_a, v_b)
  ON CONFLICT DO NOTHING;
  v_res := public.send_coup_franc(v_a, 'Bloqué');
  IF v_res->>'error' IS DISTINCT FROM 'blocked' THEN
    RAISE EXCEPTION 'TEST 9 FAIL: expected blocked, got %', v_res;
  END IF;
  RAISE NOTICE 'TEST 9 OK: blocked';
  DELETE FROM public.blocks WHERE blocker_id = v_a AND blocked_id = v_b;

  -- 10) notification une seule fois
  PERFORM set_config('request.jwt.claim.sub', v_a::text, true);
  SELECT count(*) INTO v_cnt
  FROM public.in_app_notifications
  WHERE user_id = v_b AND kind = 'coup_franc_received';
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'TEST 10 FAIL: expected 1 notification, got %', v_cnt;
  END IF;
  RAISE NOTICE 'TEST 10 OK: single notification';

  -- Rollback : crédit insuffisant après verrou → aucune ligne résiduelle
  DELETE FROM public.second_chance_requests WHERE sender_id = v_b AND recipient_id = v_a;
  UPDATE public.profiles SET second_chance_credits = 0 WHERE id = v_b;
  PERFORM set_config('request.jwt.claim.sub', v_b::text, true);
  v_res := public.send_coup_franc(v_a, 'Rollback test');
  IF v_res->>'error' IS DISTINCT FROM 'no_credits' THEN
    RAISE EXCEPTION 'TEST 11 FAIL: rollback setup expected no_credits, got %', v_res;
  END IF;
  SELECT count(*) INTO v_cnt FROM public.second_chance_requests WHERE sender_id = v_b AND recipient_id = v_a;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'TEST 11 FAIL: partial row after no_credits, count=%', v_cnt;
  END IF;
  RAISE NOTICE 'TEST 11 OK: rollback / no partial insert';

  RAISE NOTICE 'ALL COUP FRANC SQL TESTS PASSED';
END $$;

-- Vérifications schéma 129
DO $$
BEGIN
  IF to_regprocedure('public.get_coup_franc_access(uuid)') IS NULL THEN
    RAISE EXCEPTION 'SCHEMA: get_coup_franc_access missing';
  END IF;
  IF to_regprocedure('public.send_coup_franc(uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'SCHEMA: send_coup_franc missing';
  END IF;
  IF to_regclass('public.coup_franc_messages') IS NULL THEN
    RAISE EXCEPTION 'SCHEMA: coup_franc_messages view missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'second_chance_credits'
  ) THEN
    RAISE EXCEPTION 'SCHEMA: profiles.second_chance_credits missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'second_chance_unique_pair'
  ) THEN
    RAISE EXCEPTION 'SCHEMA: second_chance_unique_pair missing';
  END IF;
  RAISE NOTICE 'SCHEMA 129 CHECK OK';
END $$;
