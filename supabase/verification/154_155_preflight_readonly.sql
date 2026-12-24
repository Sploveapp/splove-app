-- Relevé en lecture seule, avant et après les migrations 154 et 155.
-- À coller dans l'éditeur SQL Supabase PRODUCTION.
-- Aucune écriture : pas de INSERT, UPDATE, DELETE, CREATE, ALTER, DROP, GRANT.
-- Enregistrer chaque résultat (exporter le CSV) avant de passer à la section suivante.
-- Ne pas lancer 154 ni 155 depuis ce fichier.

-- ===========================================================================
-- A. AVANT TOUTE MODIFICATION
-- ===========================================================================

-- A1. Définitions des fonctions que 154 ou 155 remplacent ou doivent laisser intactes.
SELECT
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS security_definer,
  md5(pg_get_functiondef(p.oid)) AS definition_md5,
  pg_get_functiondef(p.oid) AS definition
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'user_has_feature',
    'splove_beta_simulate_feature_activation',
    'splove_beta_simulate_splove_plus_pack',
    'splove_beta_commerce_enabled',
    'splove_set_ghost_mode',
    'discover_user_has_splove_plus',
    'complete_referral',
    'claim_referral_invite',
    'send_coup_franc',
    'rewind_last_discover_swipe',
    'get_discover_feed_alive',
    'splove_set_travel_location',
    'purchase_discover_rewind_credit'
  )
ORDER BY function_name, args;

-- A2. Droits EXECUTE : PUBLIC, anon, authenticated, service_role.
-- Une ligne absente signifie que ce rôle n'a pas le droit.
SELECT
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END AS grantee,
  a.privilege_type
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
LEFT JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a ON true
LEFT JOIN pg_roles r ON r.oid = a.grantee
WHERE n.nspname = 'public'
  AND p.proname IN (
    'user_has_feature',
    'splove_beta_simulate_feature_activation',
    'splove_beta_simulate_splove_plus_pack',
    'splove_beta_commerce_enabled',
    'splove_set_ghost_mode',
    'commerce_feature_canon',
    'commerce_feature_is_suspended',
    'commerce_suspension_effective_at',
    'viewer_keeps_suspended_commerce',
    'protect_profile_premium_columns',
    'viewer_may_activate_ghost_mode',
    'purchase_discover_rewind_credit'
  )
  AND (
    a.grantee = 0
    OR r.rolname IN ('anon', 'authenticated', 'service_role', 'postgres')
  )
ORDER BY function_name, args, grantee;

-- A3. Droits d'écriture client sur les tables sensibles.
-- Attendu avant 154 : aucune ligne INSERT, UPDATE ou DELETE pour anon
-- ni authenticated sur feature_activations, user_credits, user_entitlements.
-- Si une ligne apparaît, s'arrêter : 154 et 155 ne ferment pas cet accès.
SELECT
  c.relname AS table_name,
  CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END AS grantee,
  a.privilege_type
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) a ON true
LEFT JOIN pg_roles r ON r.oid = a.grantee
WHERE n.nspname = 'public'
  AND c.relname IN (
    'profiles',
    'subscriptions',
    'user_credits',
    'user_entitlements',
    'feature_activations',
    'purchases',
    'feature_purchases',
    'commerce_suspensions'
  )
  AND a.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
  AND (
    a.grantee = 0
    OR r.rolname IN ('anon', 'authenticated', 'service_role')
  )
ORDER BY table_name, grantee, privilege_type;

-- A4. Policies RLS. commerce_suspensions ne doit pas encore exister.
SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles',
    'user_credits',
    'user_entitlements',
    'feature_activations',
    'purchases',
    'feature_purchases',
    'subscriptions',
    'commerce_suspensions'
  )
ORDER BY tablename, policyname;

-- A5. Empreinte des droits déjà acquis. Aucun e-mail, aucun code de parrainage.
-- Comparer ce résultat après 154 et après 155 : il doit être identique.
SELECT
  (SELECT count(*) FROM public.profiles) AS profiles_n,
  (SELECT count(*) FROM public.profiles WHERE beta_splove_plus_unlocked IS TRUE) AS beta_n,
  (SELECT count(*) FROM public.profiles WHERE referral_plus_until > now()) AS referral_live_n,
  (SELECT count(*) FROM public.subscriptions) AS subscriptions_n,
  (SELECT count(*) FROM public.subscriptions WHERE status = 'active') AS subscriptions_active_n,
  (SELECT count(*) FROM public.user_entitlements) AS entitlements_n,
  (SELECT count(*) FROM public.user_credits) AS credit_rows_n,
  (SELECT COALESCE(sum(quantity), 0) FROM public.user_credits) AS credit_qty_sum,
  (SELECT count(*) FROM public.feature_activations) AS activations_n,
  (SELECT count(*) FROM public.purchases) AS purchases_n,
  (SELECT md5(COALESCE(string_agg(
      id::text || '|' ||
      COALESCE(beta_splove_plus_unlocked::text, '') || '|' ||
      COALESCE(referral_plus_until::text, '') || '|' ||
      COALESCE(boost_credits::text, '') || '|' ||
      COALESCE(rewind_credits::text, '') || '|' ||
      COALESCE(undo_swipe_credits::text, '') || '|' ||
      COALESCE(second_chance_credits::text, '') || '|' ||
      COALESCE(travel_location_enabled::text, '') || '|' ||
      COALESCE(travel_latitude::text, '') || '|' ||
      COALESCE(travel_longitude::text, ''),
      ',' ORDER BY id
    ), ''))) AS profiles_rights_md5
FROM public.profiles;

-- A6. Comptes de test déjà identifiés. La date de parrainage ne doit pas changer.
SELECT
  id,
  beta_splove_plus_unlocked,
  referral_plus_until,
  boost_credits,
  undo_swipe_credits,
  second_chance_credits
FROM public.profiles
WHERE id = '98197128-9cfd-45de-bc1b-2dce8324f141'::uuid
   OR id::text LIKE 'ed780a92%';

-- ===========================================================================
-- B. APRÈS LA MIGRATION 154 SEULEMENT
-- ===========================================================================

-- B1. Trois lignes, suspended = true, effective_at rempli à l'instant d'application.
-- SELECT feature_key, suspended, effective_at FROM public.commerce_suspensions ORDER BY feature_key;

-- B2. Relancer A1, A2, A3, A5 et A6.
-- Attendu :
--   user_has_feature(text) : SECURITY DEFINER, appelle viewer_keeps puis user_has_feature(uuid, text)
--   user_has_feature(uuid, text) : definition_md5 identique à A1
--   user_has_feature(text) exécutable par authenticated et service_role, pas par PUBLIC ni anon
--   les deux RPC splove_beta_simulate_* : service_role seulement, plus PUBLIC, anon, authenticated
--   discover_user_has_splove_plus, splove_set_ghost_mode, feed, travel : md5 identiques à A1
--   A5 et A6 identiques à l'avant, sauf si un achat réel est arrivé pendant l'opération
--   profiles_rights_md5 identique

-- ===========================================================================
-- C. APRÈS LA MIGRATION 155
-- ===========================================================================

-- C1. Trigger présent.
-- SELECT tgname FROM pg_trigger
-- WHERE tgrelid = 'public.profiles'::regclass
--   AND tgname = 'trg_profiles_protect_premium_columns'
--   AND NOT tgisinternal;

-- C2. Relancer A1, A2, A5 et A6.
-- Attendu :
--   splove_set_ghost_mode contient viewer_may_activate_ghost_mode et FOR UPDATE
--   viewer_may_activate_ghost_mode : service_role seulement
--   protect_profile_premium_columns : aucun EXECUTE pour PUBLIC, anon, authenticated
--   les RPC de simulation bêta restent fermées aux clients
--   A5 et A6 identiques à l'avant
--   user_has_feature(uuid, text) toujours le même md5 qu'en A1
