-- SPLove 150 (urgente) — verrouiller uniquement les 7 vues Security Advisor.
-- Transactionnelle (instruction unique côté supabase db). Idempotente.
-- Ne DROP aucune vue. Ne recrée aucune définition.
--
-- PÉRIMÈTRE :
--   auth.users + profiles_with_email, ab_test_engagement, ab_test_onboarding,
--   ab_test_winner, real_users, test_users, user_feature_access.
--
-- HORS PÉRIMÈTRE (migration ultérieure, après tests fonctionnels) :
--   feed_profiles, feed_profiles_ranked, coup_franc_messages, my_meetups
--   — ni RLS, ni GRANT, ni security_invoker, ni COMMENT.
--
-- Les 7 vues n’apparaissent dans aucune migration du dépôt (SQL Editor).
-- Client app : aucun .from() sur ces noms. Entitlements via user_has_feature.

-- ---------------------------------------------------------------------------
-- 1) auth.users : jamais lisible par anon / authenticated
-- ---------------------------------------------------------------------------
REVOKE ALL ON TABLE auth.users FROM PUBLIC;
REVOKE ALL ON TABLE auth.users FROM anon;
REVOKE ALL ON TABLE auth.users FROM authenticated;

-- ---------------------------------------------------------------------------
-- 2) Helper (créé puis DROP dans la même transaction)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._splove_lock_admin_view(p_view text)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF to_regclass(format('public.%I', p_view)) IS NULL THEN
    RAISE NOTICE '150 skip missing view public.%', p_view;
    RETURN;
  END IF;

  -- Invoker : si un GRANT client est réintroduit, pas de bypass RLS / auth.users.
  EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', p_view);
  EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', p_view);
  EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', p_view);
  EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', p_view);
  EXECUTE format('GRANT SELECT ON TABLE public.%I TO service_role', p_view);

  EXECUTE format(
    'COMMENT ON VIEW public.%I IS %L',
    p_view,
    'Accès réservé service_role / backend. Pas d’API anon ni authenticated. (migration 150)'
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 3) Les 7 vues Advisor
-- ---------------------------------------------------------------------------
SELECT public._splove_lock_admin_view(v)
FROM unnest(ARRAY[
  'profiles_with_email',
  'ab_test_engagement',
  'ab_test_onboarding',
  'ab_test_winner',
  'real_users',
  'test_users',
  'user_feature_access'
]) AS v;

DROP FUNCTION IF EXISTS public._splove_lock_admin_view(text);

-- ---------------------------------------------------------------------------
-- 4) Contrôle NOTICE — uniquement ces 7 noms
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_name text;
  v_oid oid;
  v_has_anon boolean;
  v_has_auth boolean;
  v_has_sr boolean;
  v_anon_sel boolean;
  v_auth_sel boolean;
  v_sr_sel boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') INTO v_has_anon;
  SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') INTO v_has_auth;
  SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') INTO v_has_sr;

  FOREACH v_name IN ARRAY ARRAY[
    'profiles_with_email',
    'ab_test_engagement',
    'ab_test_onboarding',
    'ab_test_winner',
    'real_users',
    'test_users',
    'user_feature_access'
  ]
  LOOP
    v_oid := to_regclass(format('public.%I', v_name));
    IF v_oid IS NULL THEN
      RAISE NOTICE '150 OK missing (noop): public.%', v_name;
      CONTINUE;
    END IF;

    v_anon_sel := v_has_anon AND has_table_privilege('anon', v_oid, 'SELECT');
    v_auth_sel := v_has_auth AND has_table_privilege('authenticated', v_oid, 'SELECT');
    v_sr_sel := (NOT v_has_sr) OR has_table_privilege('service_role', v_oid, 'SELECT');

    IF v_anon_sel OR v_auth_sel THEN
      RAISE WARNING '150 still client-visible: public.% (anon=% authenticated=%)',
        v_name, v_anon_sel, v_auth_sel;
    ELSIF NOT v_sr_sel THEN
      RAISE WARNING '150 service_role cannot SELECT public.%', v_name;
    ELSE
      RAISE NOTICE '150 locked: public.%', v_name;
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- ROLLBACK (urgence uniquement — rétablit l’exposition client)
-- ---------------------------------------------------------------------------
-- ALTER VIEW public.profiles_with_email RESET (security_invoker);
-- GRANT SELECT ON TABLE public.profiles_with_email TO anon, authenticated;
-- (répéter pour ab_test_engagement, ab_test_onboarding, ab_test_winner,
--  real_users, test_users, user_feature_access)
-- Les REVOKE sur auth.users n’ont pas besoin d’être annulés.
