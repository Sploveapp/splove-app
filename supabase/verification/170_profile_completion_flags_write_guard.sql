-- Tests d'écriture de la migration 170.
-- À exécuter seulement APRÈS application de 170, en LOCAL.
-- Toute la session est annulée : aucune donnée n'est conservée.
-- Ne pas lancer contre staging / production.
--
-- Chaque écriture frauduleuse prépare d'abord les contraintes préexistantes
-- (date de naissance adulte, champs NOT NULL, identité JWT). Le refus attendu
-- est uniquement profile_not_ready_for_completion.

BEGIN;

DO $$
DECLARE
  v_incomplete uuid;
  v_historical uuid;
  v_ready uuid;
  v_insert uuid := gen_random_uuid();
  v_err text;
  v_flags record;
  v_definer boolean;
  v_search_path text;
  v_done boolean;
  v_birth date := DATE '1990-01-01';
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    WHERE c.relname = 'profiles'
      AND t.tgname = 'trg_profiles_z_enforce_completion_flags'
  ) THEN
    RAISE EXCEPTION '170_not_applied';
  END IF;

  SELECT p.id INTO v_incomplete
  FROM public.profiles p
  WHERE COALESCE(p.profile_completed, false) = false
    AND COALESCE(p.onboarding_completed, false) = false
    AND COALESCE(p.onboarding_done, false) = false
  ORDER BY p.updated_at DESC NULLS LAST
  LIMIT 1;

  SELECT p.id INTO v_historical
  FROM public.profiles p
  WHERE COALESCE(p.profile_completed, false) = true
    AND (
      lower(btrim(COALESCE(p.photo1_status, ''))) IS DISTINCT FROM 'approved'
      OR lower(btrim(COALESCE(p.photo2_status, ''))) IS DISTINCT FROM 'approved'
    )
  LIMIT 1;

  IF v_incomplete IS NULL THEN
    RAISE EXCEPTION 'fixture_incomplete_profile_missing';
  END IF;

  -- Fixture locale, annulée ensuite : champs hors 170 valides, photos encore pending.
  UPDATE public.profiles
     SET first_name = COALESCE(NULLIF(btrim(first_name), ''), 'Ada'),
         birth_date = COALESCE(birth_date, v_birth),
         gender = COALESCE(NULLIF(btrim(gender), ''), 'female'),
         looking_for = COALESCE(NULLIF(btrim(looking_for), ''), 'men'),
         city = COALESCE(NULLIF(btrim(city), ''), 'Lyon'),
         latitude = COALESCE(latitude, 45.764),
         longitude = COALESCE(longitude, 4.835),
         discovery_radius_km = COALESCE(discovery_radius_km, 25),
         portrait_url = COALESCE(NULLIF(btrim(portrait_url), ''), 'http://127.0.0.1:54321/storage/v1/object/public/profile-photos/' || v_incomplete::text || '/portrait_test.jpg'),
         main_photo_url = COALESCE(NULLIF(btrim(main_photo_url), ''), 'http://127.0.0.1:54321/storage/v1/object/public/profile-photos/' || v_incomplete::text || '/portrait_test.jpg'),
         fullbody_url = COALESCE(NULLIF(btrim(fullbody_url), ''), 'http://127.0.0.1:54321/storage/v1/object/public/profile-photos/' || v_incomplete::text || '/activity_test.jpg')
   WHERE id = v_incomplete;

  INSERT INTO public.profile_sports (profile_id, sport_id, level)
  SELECT v_incomplete, s.id, 'beginner'
  FROM public.sports s
  WHERE NOT EXISTS (
    SELECT 1 FROM public.profile_sports ps WHERE ps.profile_id = v_incomplete
  )
  ORDER BY s.id
  LIMIT 1;

  UPDATE public.profile_sports
     SET level = COALESCE(NULLIF(btrim(level), ''), 'beginner')
   WHERE profile_id = v_incomplete;

  IF EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_incomplete
      AND (
        p.birth_date IS NULL
        OR p.birth_date > (CURRENT_DATE - INTERVAL '18 years')
        OR lower(btrim(COALESCE(p.photo1_status, ''))) = 'approved'
           AND lower(btrim(COALESCE(p.photo2_status, ''))) = 'approved'
      )
  ) THEN
    RAISE EXCEPTION 'fixture_incomplete_profile_invalid';
  END IF;

  -- JWT authenticated du profil incomplet.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_incomplete, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_incomplete::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  IF auth.uid() IS DISTINCT FROM v_incomplete OR auth.role() IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION 'jwt_simulation_failed';
  END IF;

  -- 1) Les trois flags d'un coup, photos non approved.
  v_err := NULL;
  BEGIN
    UPDATE public.profiles
       SET birth_date = COALESCE(birth_date, v_birth),
           profile_completed = true,
           onboarding_completed = true,
           onboarding_done = true
     WHERE id = v_incomplete;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  IF v_err IS NULL THEN
    RAISE EXCEPTION 'bypass_all_flags_succeeded';
  END IF;
  IF v_err NOT LIKE '%profile_not_ready_for_completion%' THEN
    RAISE EXCEPTION 'bypass_all_flags_unexpected:%', v_err;
  END IF;
  RAISE NOTICE 'PASS bypass_all_flags';

  -- 2) Un seul flag.
  v_err := NULL;
  BEGIN
    UPDATE public.profiles
       SET onboarding_done = true
     WHERE id = v_incomplete;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  IF v_err IS NULL THEN
    RAISE EXCEPTION 'bypass_single_flag_succeeded';
  END IF;
  IF v_err NOT LIKE '%profile_not_ready_for_completion%' THEN
    RAISE EXCEPTION 'bypass_single_flag_unexpected:%', v_err;
  END IF;
  RAISE NOTICE 'PASS bypass_single_flag';

  -- 3) Tentative d'auto-approbation photo + flags dans le même UPDATE.
  v_err := NULL;
  BEGIN
    UPDATE public.profiles
       SET birth_date = COALESCE(birth_date, v_birth),
           photo1_status = 'approved',
           photo2_status = 'approved',
           profile_completed = true,
           onboarding_completed = true,
           onboarding_done = true
     WHERE id = v_incomplete;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  IF v_err IS NULL THEN
    RAISE EXCEPTION 'bypass_spoof_approved_succeeded';
  END IF;
  IF v_err NOT LIKE '%profile_not_ready_for_completion%' THEN
    RAISE EXCEPTION 'bypass_spoof_approved_unexpected:%', v_err;
  END IF;
  RAISE NOTICE 'PASS bypass_spoof_approved';

  SELECT photo1_status, photo2_status, profile_completed, onboarding_completed, onboarding_done
    INTO v_flags
  FROM public.profiles
  WHERE id = v_incomplete;

  IF v_flags.profile_completed IS TRUE
     OR v_flags.onboarding_completed IS TRUE
     OR v_flags.onboarding_done IS TRUE THEN
    RAISE EXCEPTION 'flags_were_written';
  END IF;
  IF lower(btrim(COALESCE(v_flags.photo1_status, ''))) = 'approved'
     AND lower(btrim(COALESCE(v_flags.photo2_status, ''))) = 'approved' THEN
    RAISE EXCEPTION 'client_approved_photos';
  END IF;
  RAISE NOTICE 'PASS flags_and_photos_unchanged_after_bypass';

  RESET ROLE;

  -- 4) Statuts traités comme non approved s'ils ne valent pas approved.
  IF public.profile_photo_status_is_approved(NULL)
     OR public.profile_photo_status_is_approved('')
     OR public.profile_photo_status_is_approved('pending')
     OR public.profile_photo_status_is_approved('pending_review') THEN
    RAISE EXCEPTION 'null_or_pending_treated_as_approved';
  END IF;
  RAISE NOTICE 'PASS null_or_pending_not_approved';

  -- 4b) Le trigger couvre INSERT et UPDATE (donc UPSERT).
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    WHERE c.relname = 'profiles'
      AND t.tgname = 'trg_profiles_z_enforce_completion_flags'
      AND pg_get_triggerdef(t.oid) ILIKE '%BEFORE INSERT OR UPDATE%'
  ) THEN
    RAISE EXCEPTION 'trigger_must_cover_insert_and_update';
  END IF;

  SELECT p.prosecdef, COALESCE((
    SELECT option_value
    FROM pg_options_to_table(p.proconfig)
    WHERE option_name = 'search_path'
  ), '')
  INTO v_definer, v_search_path
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'enforce_profile_completion_flags';

  IF v_definer IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'definer_missing';
  END IF;
  IF v_search_path NOT LIKE '%pg_catalog%' OR v_search_path NOT LIKE '%public%' THEN
    RAISE EXCEPTION 'search_path_unlocked';
  END IF;
  IF pg_get_functiondef('public.enforce_profile_completion_flags()'::regprocedure) LIKE '%current_user%' THEN
    RAISE EXCEPTION 'caller_identified_via_current_user';
  END IF;
  IF has_function_privilege('authenticated', 'public.enforce_profile_completion_flags()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.enforce_profile_completion_flags()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.profile_is_ready_for_completion_flags(public.profiles)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.profile_is_ready_for_completion_flags(public.profiles)', 'EXECUTE') THEN
    RAISE EXCEPTION 'client_can_execute_guard_functions';
  END IF;
  RAISE NOTICE 'PASS trigger_definer_search_path_privileges';

  -- 4c) UPSERT frauduleux sur le profil incomplet.
  -- L'INSERT proposé porte une birth_date adulte pour que le trigger d'âge
  -- ne masque pas 170, y compris pendant la phase BEFORE INSERT de l'UPSERT.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_incomplete, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_incomplete::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  v_err := NULL;
  BEGIN
    INSERT INTO public.profiles (
      id, birth_date, first_name, gender, looking_for, city,
      latitude, longitude, discovery_radius_km,
      portrait_url, main_photo_url, fullbody_url,
      profile_completed, onboarding_completed, onboarding_done
    )
    VALUES (
      v_incomplete, v_birth, 'Ada', 'female', 'men', 'Lyon',
      45.764, 4.835, 25,
      'http://127.0.0.1:54321/storage/v1/object/public/profile-photos/' || v_incomplete::text || '/portrait_test.jpg',
      'http://127.0.0.1:54321/storage/v1/object/public/profile-photos/' || v_incomplete::text || '/portrait_test.jpg',
      'http://127.0.0.1:54321/storage/v1/object/public/profile-photos/' || v_incomplete::text || '/activity_test.jpg',
      true, true, true
    )
    ON CONFLICT (id) DO UPDATE
      SET birth_date = EXCLUDED.birth_date,
          profile_completed = EXCLUDED.profile_completed,
          onboarding_completed = EXCLUDED.onboarding_completed,
          onboarding_done = EXCLUDED.onboarding_done;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  IF v_err IS NULL THEN
    RAISE EXCEPTION 'bypass_upsert_succeeded';
  END IF;
  IF v_err NOT LIKE '%profile_not_ready_for_completion%' THEN
    RAISE EXCEPTION 'bypass_upsert_unexpected:%', v_err;
  END IF;
  RAISE NOTICE 'PASS bypass_upsert';

  v_err := NULL;
  BEGIN
    INSERT INTO public.profiles (id, birth_date, onboarding_done)
    VALUES (v_incomplete, v_birth, true)
    ON CONFLICT (id) DO UPDATE
      SET birth_date = COALESCE(public.profiles.birth_date, EXCLUDED.birth_date),
          onboarding_done = EXCLUDED.onboarding_done;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  IF v_err IS NULL THEN
    RAISE EXCEPTION 'bypass_upsert_single_flag_succeeded';
  END IF;
  IF v_err NOT LIKE '%profile_not_ready_for_completion%' THEN
    RAISE EXCEPTION 'bypass_upsert_single_flag_unexpected:%', v_err;
  END IF;
  RAISE NOTICE 'PASS bypass_upsert_single_flag';
  RESET ROLE;

  -- 4d) INSERT frauduleux d'une nouvelle ligne.
  INSERT INTO auth.users (id, email, role, aud)
  VALUES (v_insert, '170-test-' || v_insert::text || '@local.invalid', 'authenticated', 'authenticated');
  DELETE FROM public.profiles WHERE id = v_insert;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_insert, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_insert::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  v_err := NULL;
  BEGIN
    INSERT INTO public.profiles (
      id, birth_date, first_name, gender, looking_for, city,
      latitude, longitude, discovery_radius_km,
      portrait_url, main_photo_url, fullbody_url,
      profile_completed, onboarding_completed, onboarding_done
    )
    VALUES (
      v_insert, v_birth, 'Ada', 'female', 'men', 'Lyon',
      45.764, 4.835, 25,
      'http://127.0.0.1:54321/storage/v1/object/public/profile-photos/' || v_insert::text || '/portrait_test.jpg',
      'http://127.0.0.1:54321/storage/v1/object/public/profile-photos/' || v_insert::text || '/portrait_test.jpg',
      'http://127.0.0.1:54321/storage/v1/object/public/profile-photos/' || v_insert::text || '/activity_test.jpg',
      true, true, true
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  IF v_err IS NULL THEN
    RAISE EXCEPTION 'bypass_insert_succeeded';
  END IF;
  IF v_err NOT LIKE '%profile_not_ready_for_completion%' THEN
    RAISE EXCEPTION 'bypass_insert_unexpected:%', v_err;
  END IF;
  RAISE NOTICE 'PASS bypass_insert';

  v_err := NULL;
  BEGIN
    INSERT INTO public.profiles (
      id, birth_date, first_name, gender, looking_for, city,
      latitude, longitude, discovery_radius_km,
      portrait_url, main_photo_url, fullbody_url,
      onboarding_completed
    )
    VALUES (
      v_insert, v_birth, 'Ada', 'female', 'men', 'Lyon',
      45.764, 4.835, 25,
      'http://127.0.0.1:54321/storage/v1/object/public/profile-photos/' || v_insert::text || '/portrait_test.jpg',
      'http://127.0.0.1:54321/storage/v1/object/public/profile-photos/' || v_insert::text || '/portrait_test.jpg',
      'http://127.0.0.1:54321/storage/v1/object/public/profile-photos/' || v_insert::text || '/activity_test.jpg',
      true
    );
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  IF v_err IS NULL THEN
    RAISE EXCEPTION 'bypass_insert_single_flag_succeeded';
  END IF;
  IF v_err NOT LIKE '%profile_not_ready_for_completion%' THEN
    RAISE EXCEPTION 'bypass_insert_single_flag_unexpected:%', v_err;
  END IF;
  RAISE NOTICE 'PASS bypass_insert_single_flag';
  RESET ROLE;

  -- 4e) anon : payload valide hors 170. Un refus d'âge ne compte pas.
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', 'anon', true);
  SET LOCAL ROLE anon;
  v_err := NULL;
  BEGIN
    UPDATE public.profiles
       SET birth_date = COALESCE(birth_date, v_birth),
           profile_completed = true
     WHERE id = v_incomplete;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  RESET ROLE;

  SELECT profile_completed, onboarding_completed, onboarding_done
    INTO v_flags
  FROM public.profiles
  WHERE id = v_incomplete;

  IF v_flags.profile_completed IS TRUE
     OR v_flags.onboarding_completed IS TRUE
     OR v_flags.onboarding_done IS TRUE THEN
    RAISE EXCEPTION 'bypass_anon_wrote_flags';
  END IF;
  IF v_err LIKE '%date de naissance%' OR v_err LIKE '%18 ans%' THEN
    RAISE EXCEPTION 'bypass_anon_masked_by_age:%', v_err;
  END IF;
  IF v_err IS NOT NULL
     AND v_err NOT LIKE '%profile_not_ready_for_completion%'
     AND v_err NOT ILIKE '%permission denied%' THEN
    RAISE EXCEPTION 'bypass_anon_unexpected:%', v_err;
  END IF;
  RAISE NOTICE 'PASS bypass_anon refusal=%', COALESCE(v_err, 'rls_or_zero_rows');

  -- 5) Profil historique déjà validé : mise à jour anodine autorisée, flags conservés.
  IF v_historical IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_historical, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_historical::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    SET LOCAL ROLE authenticated;

    UPDATE public.profiles
       SET updated_at = now()
     WHERE id = v_historical;

    SELECT profile_completed, onboarding_completed, onboarding_done
      INTO v_flags
    FROM public.profiles
    WHERE id = v_historical;

    IF v_flags.profile_completed IS NOT TRUE THEN
      RAISE EXCEPTION 'historical_profile_lost_completion';
    END IF;

    IF EXISTS (SELECT 1 FROM public.feed_profiles f WHERE f.id = v_historical) THEN
      RAISE EXCEPTION 'historical_inconsistent_profile_visible_in_move';
    END IF;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    PERFORM set_config('request.jwt.claim.role', '', true);
    RAISE NOTICE 'PASS historical_benign_update_and_move_hidden';

    -- Un flag déjà false ne peut pas passer à true sans validation, même si un autre flag est déjà true.
    UPDATE public.profiles
       SET onboarding_done = false,
           birth_date = COALESCE(birth_date, v_birth)
     WHERE id = v_historical;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_historical, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_historical::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    SET LOCAL ROLE authenticated;
    v_err := NULL;
    BEGIN
      UPDATE public.profiles
         SET onboarding_done = true
       WHERE id = v_historical;
    EXCEPTION WHEN OTHERS THEN
      v_err := SQLERRM;
    END;
    IF v_err IS NULL THEN
      RAISE EXCEPTION 'historical_flag_raise_succeeded';
    END IF;
    IF v_err NOT LIKE '%profile_not_ready_for_completion%' THEN
      RAISE EXCEPTION 'historical_flag_raise_unexpected:%', v_err;
    END IF;
    RESET ROLE;

    SELECT onboarding_done INTO v_done
    FROM public.profiles
    WHERE id = v_historical;
    IF v_done IS TRUE THEN
      RAISE EXCEPTION 'historical_flag_was_raised';
    END IF;
    RAISE NOTICE 'PASS historical_flag_raise_blocked';
  END IF;

  -- 6) Chemin légitime : postgres simule moderate-photo puis le client pose les flags.
  -- Le JWT authenticated résiduel doit être vidé, sinon 168 gèle encore les statuts.
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);

  SELECT p.id INTO v_ready
  FROM public.profiles p
  WHERE p.id = v_incomplete;

  UPDATE public.profiles
     SET first_name = COALESCE(NULLIF(btrim(first_name), ''), 'Ada'),
         birth_date = COALESCE(birth_date, v_birth),
         gender = COALESCE(NULLIF(btrim(gender), ''), 'female'),
         looking_for = COALESCE(NULLIF(btrim(looking_for), ''), 'men'),
         city = COALESCE(NULLIF(btrim(city), ''), 'Lyon'),
         latitude = COALESCE(latitude, 45.764),
         longitude = COALESCE(longitude, 4.835),
         discovery_radius_km = COALESCE(discovery_radius_km, 25),
         portrait_url = COALESCE(NULLIF(btrim(portrait_url), ''), 'http://127.0.0.1:54321/storage/v1/object/public/profile-photos/' || v_ready::text || '/portrait_test.jpg'),
         main_photo_url = COALESCE(NULLIF(btrim(main_photo_url), ''), 'http://127.0.0.1:54321/storage/v1/object/public/profile-photos/' || v_ready::text || '/portrait_test.jpg'),
         fullbody_url = COALESCE(NULLIF(btrim(fullbody_url), ''), 'http://127.0.0.1:54321/storage/v1/object/public/profile-photos/' || v_ready::text || '/activity_test.jpg'),
         photo1_status = 'approved',
         photo2_status = 'approved'
   WHERE id = v_ready;

  INSERT INTO public.profile_sports (profile_id, sport_id, level)
  SELECT v_ready, s.id, 'beginner'
  FROM public.sports s
  WHERE NOT EXISTS (
    SELECT 1 FROM public.profile_sports ps WHERE ps.profile_id = v_ready
  )
  ORDER BY s.id
  LIMIT 1;

  UPDATE public.profile_sports
     SET level = COALESCE(NULLIF(btrim(level), ''), 'beginner')
   WHERE profile_id = v_ready;

  IF NOT public.profile_is_ready_for_completion_flags(
    (SELECT p FROM public.profiles p WHERE p.id = v_ready)
  ) THEN
    RAISE EXCEPTION 'legitimate_fixture_not_ready';
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_ready, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_ready::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  v_err := NULL;
  BEGIN
    UPDATE public.profiles
       SET profile_completed = true,
           onboarding_completed = true,
           onboarding_done = true
     WHERE id = v_ready;
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
  END;
  IF v_err IS NOT NULL THEN
    RAISE EXCEPTION 'legitimate_completion_failed:%', v_err;
  END IF;

  SELECT profile_completed, onboarding_completed, onboarding_done, photo1_status, photo2_status
    INTO v_flags
  FROM public.profiles
  WHERE id = v_ready;

  IF v_flags.profile_completed IS NOT TRUE
     OR v_flags.onboarding_completed IS NOT TRUE
     OR v_flags.onboarding_done IS NOT TRUE THEN
    RAISE EXCEPTION 'legitimate_completion_failed';
  END IF;
  IF lower(btrim(COALESCE(v_flags.photo1_status, ''))) IS DISTINCT FROM 'approved'
     OR lower(btrim(COALESCE(v_flags.photo2_status, ''))) IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'legitimate_photos_not_approved';
  END IF;

  RESET ROLE;
  RAISE NOTICE 'PASS legitimate_completion';
  RAISE NOTICE '170_write_guard_tests_ok';
END $$;

ROLLBACK;
