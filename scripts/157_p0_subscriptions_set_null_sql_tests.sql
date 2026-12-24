-- Tests P0 — Docker local uniquement.
-- DELETE auth.users (chemin GoTrue) : SET NULL, OTID conservé, rébind refusé.
-- Ne crée / ne supprime aucun profil orphelin de production.
\set ON_ERROR_STOP on

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION public._test_p0_insert_auth_user(p_email text)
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

DO $$
DECLARE
  v_a uuid;
  v_b uuid;
  v_sub uuid;
  v_otid text := 'otid-local-p0-test';
  v_fk text;
  v_del integer;
  v_detached boolean;
  v_ext text;
  v_prov text;
  v_auth_left boolean;
  v_row_left boolean;
  v_other_blockers text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_fk
  FROM pg_constraint
  WHERE conname = 'subscriptions_profile_id_auth_users_fkey';
  IF v_fk IS NULL OR v_fk NOT ILIKE '%ON DELETE SET NULL%' THEN
    RAISE EXCEPTION 'P0-1 FAIL: SET NULL FK missing: %', v_fk;
  END IF;

  SELECT string_agg(format('%I.%I %I', n.nspname, c.relname, con.conname), ', ')
  INTO v_other_blockers
  FROM pg_constraint con
  JOIN pg_class c ON c.oid = con.conrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE con.contype = 'f'
    AND con.confrelid = 'auth.users'::regclass
    AND con.confdeltype IN ('a', 'r')
    AND n.nspname NOT IN ('auth', 'pg_catalog', 'information_schema')
    AND NOT (n.nspname = 'public' AND c.relname = 'profile_boosts');
  IF v_other_blockers IS NOT NULL THEN
    RAISE EXCEPTION 'P0-1 FAIL: remaining NO ACTION besides boosts: %', v_other_blockers;
  END IF;
  RAISE NOTICE 'P0-1 OK: subscriptions ON DELETE SET NULL';

  DELETE FROM public.subscriptions WHERE external_id = v_otid AND provider = 'apple';
  DELETE FROM auth.users WHERE email LIKE 'del.%.p0@test.local';

  v_a := public._test_p0_insert_auth_user('del.a.p0@test.local');
  v_b := public._test_p0_insert_auth_user('del.b.p0@test.local');

  INSERT INTO public.subscriptions (profile_id, plan, status, provider, external_id)
  VALUES (v_a, 'plus', 'active', 'apple', v_otid)
  RETURNING id INTO v_sub;

  -- P0-1b : renouvellement même compte (profile_id inchangé) autorisé
  UPDATE public.subscriptions
  SET status = 'active',
      ends_at = now() + interval '30 days',
      provider = 'apple',
      external_id = v_otid,
      profile_id = v_a
  WHERE id = v_sub;
  IF (SELECT s.profile_id FROM public.subscriptions s WHERE s.id = v_sub) IS DISTINCT FROM v_a THEN
    RAISE EXCEPTION 'P0-1b FAIL: same-account renewal mutated profile_id';
  END IF;
  RAISE NOTICE 'P0-1b OK: same-account renewal allowed';

  -- P0-2 : DELETE Auth (comme GoTrue), pas de DELETE subscriptions
  DELETE FROM auth.users WHERE id = v_a;
  GET DIAGNOSTICS v_del = ROW_COUNT;
  IF v_del <> 1 THEN
    RAISE EXCEPTION 'P0-2 FAIL: auth delete row_count=%', v_del;
  END IF;

  SELECT EXISTS(SELECT 1 FROM auth.users u WHERE u.id = v_a) INTO v_auth_left;
  SELECT EXISTS(SELECT 1 FROM public.subscriptions s WHERE s.id = v_sub) INTO v_row_left;
  SELECT s.profile_id IS NULL, s.external_id, s.provider
    INTO v_detached, v_ext, v_prov
  FROM public.subscriptions s WHERE s.id = v_sub;
  IF v_auth_left THEN
    RAISE EXCEPTION 'P0-2 FAIL: auth user still present';
  END IF;
  IF v_row_left IS NOT TRUE OR v_detached IS NOT TRUE
     OR v_ext IS DISTINCT FROM v_otid OR v_prov IS DISTINCT FROM 'apple' THEN
    RAISE EXCEPTION 'P0-2 FAIL: apple not preserved row=% detached=% ext=% prov=%',
      v_row_left, v_detached, v_ext, v_prov;
  END IF;
  RAISE NOTICE 'P0-2 OK: auth deleted, Apple row+OTID kept, profile_id NULL';

  -- P0-3 : UPDATE vers un autre compte interdit
  BEGIN
    UPDATE public.subscriptions SET profile_id = v_b WHERE id = v_sub;
    RAISE EXCEPTION 'P0-3 FAIL: rebind UPDATE succeeded';
  EXCEPTION
    WHEN check_violation OR integrity_constraint_violation THEN
      NULL;
  END;
  BEGIN
    INSERT INTO public.subscriptions (profile_id, plan, status, provider, external_id)
    VALUES (v_b, 'plus', 'active', 'apple', v_otid);
    RAISE EXCEPTION 'P0-3 FAIL: duplicate OTID insert succeeded';
  EXCEPTION
    WHEN unique_violation THEN
      NULL;
  END;
  IF (SELECT s.profile_id FROM public.subscriptions s WHERE s.id = v_sub) IS NOT NULL THEN
    RAISE EXCEPTION 'P0-3 FAIL: profile_id rebound';
  END IF;
  IF (SELECT s.id FROM public.subscriptions s WHERE s.id = v_sub) IS DISTINCT FROM v_sub THEN
    RAISE EXCEPTION 'P0-3 FAIL: apple id changed';
  END IF;
  RAISE NOTICE 'P0-3 OK: Apple rebind refused, same row id';

  -- P0-4 : UPDATE simultané provider + external_id + profile_id interdit
  BEGIN
    UPDATE public.subscriptions
    SET provider = 'other',
        external_id = 'otid-stolen-p0',
        profile_id = v_b
    WHERE id = v_sub;
    RAISE EXCEPTION 'P0-4 FAIL: scramble rebind UPDATE succeeded';
  EXCEPTION
    WHEN check_violation OR integrity_constraint_violation THEN
      NULL;
  END;
  IF (SELECT s.profile_id FROM public.subscriptions s WHERE s.id = v_sub) IS NOT NULL THEN
    RAISE EXCEPTION 'P0-4 FAIL: profile_id rebound via scramble';
  END IF;
  IF (SELECT s.external_id FROM public.subscriptions s WHERE s.id = v_sub) IS DISTINCT FROM v_otid THEN
    RAISE EXCEPTION 'P0-4 FAIL: external_id mutated';
  END IF;
  IF (SELECT s.provider FROM public.subscriptions s WHERE s.id = v_sub) IS DISTINCT FROM 'apple' THEN
    RAISE EXCEPTION 'P0-4 FAIL: provider mutated';
  END IF;
  RAISE NOTICE 'P0-4 OK: scramble rebind refused, Apple identity kept';

  DELETE FROM public.subscriptions WHERE id = v_sub;
  DELETE FROM auth.users WHERE email LIKE 'del.%.p0@test.local';
END;
$$;

DROP FUNCTION IF EXISTS public._test_p0_insert_auth_user(text);
