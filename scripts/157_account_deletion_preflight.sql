-- =============================================================================
-- Préflight lecture seule — AVANT P0 (157) / pack complet (158)
-- Coller dans SQL Editor. Aucun DELETE / ALTER / INSERT.
-- Ne pas coller d’e-mail, d’OTID, ni d’UUID nominatif dans un ticket.
-- P0 (157) : uniquement subscriptions SET NULL. Les 6 profils orphelins
-- n’empêchent PAS P0. 158 ne les supprime pas (skip FK si count > 0).
-- =============================================================================

-- A) FK vers auth.users hors schéma auth interne (toutes actions ON DELETE)
SELECT n.nspname AS schema_name,
       c.relname AS table_name,
       con.conname,
       CASE con.confdeltype
         WHEN 'a' THEN 'NO ACTION'
         WHEN 'r' THEN 'RESTRICT'
         WHEN 'c' THEN 'CASCADE'
         WHEN 'n' THEN 'SET NULL'
         WHEN 'd' THEN 'SET DEFAULT'
       END AS on_delete,
       pg_get_constraintdef(con.oid) AS def
FROM pg_constraint con
JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE con.contype = 'f'
  AND con.confrelid = 'auth.users'::regclass
  AND n.nspname NOT IN ('auth', 'pg_catalog', 'information_schema')
ORDER BY 1, 2, 3;

-- A2) Bloqueurs P0 : NO ACTION / RESTRICT hors subscriptions (traitée) et
-- profile_boosts (reportée hors P0). Attendu : 0 ligne. Toute ligne = NO-GO P0.
SELECT n.nspname AS schema_name,
       c.relname AS table_name,
       con.conname,
       CASE con.confdeltype WHEN 'a' THEN 'NO ACTION' WHEN 'r' THEN 'RESTRICT' END AS on_delete
FROM pg_constraint con
JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE con.contype = 'f'
  AND con.confrelid = 'auth.users'::regclass
  AND con.confdeltype IN ('a', 'r')
  AND n.nspname NOT IN ('auth', 'pg_catalog', 'information_schema')
  AND NOT (n.nspname = 'public' AND c.relname IN ('subscriptions', 'profile_boosts'));

-- B) Orphelins — informatif pour P0 (ne bloque pas 157).
-- profile_boosts : prod = user_id ; certaines bases locales = profile_id.
-- via to_jsonb pour ne pas casser si une colonne manque.
SELECT column_name AS profile_boosts_owner_column
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'profile_boosts'
  AND column_name IN ('user_id', 'profile_id')
ORDER BY 1;

SELECT
  (SELECT count(*) FROM public.profiles p
   WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.id)) AS profile_orphans,
  (SELECT count(*) FROM public.profile_boosts b
   WHERE CASE
     WHEN (to_jsonb(b)->>'user_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     THEN NOT EXISTS (
       SELECT 1 FROM auth.users u
       WHERE u.id = (to_jsonb(b)->>'user_id')::uuid
     )
     ELSE false
   END) AS boost_orphans_user_id,
  (SELECT count(*) FROM public.profile_boosts b
   WHERE CASE
     WHEN (to_jsonb(b)->>'profile_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     THEN NOT EXISTS (
       SELECT 1 FROM auth.users u
       WHERE u.id = (to_jsonb(b)->>'profile_id')::uuid
     )
     ELSE false
   END) AS boost_orphans_profile_id,
  EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'profiles'
      AND con.contype = 'f'
      AND con.confrelid = 'auth.users'::regclass
  ) AS profiles_fk_to_auth_users;

-- C) Apple : unicité OTID, nullabilité, pas de listing d’identifiants
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename = 'subscriptions'
  AND indexname IN ('idx_subscriptions_apple_external_id', 'idx_subscriptions_profile_active');

SELECT
  is_nullable AS profile_id_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'subscriptions'
  AND column_name = 'profile_id';

SELECT
  count(*) AS apple_rows,
  count(*) FILTER (WHERE profile_id IS NULL) AS apple_detached_rows,
  count(*) FILTER (WHERE status = 'active') AS apple_active_rows,
  count(DISTINCT external_id) AS distinct_external_ids
FROM public.subscriptions
WHERE provider = 'apple'
  AND external_id IS NOT NULL;

-- Doublons OTID (surplus seulement, sans identifiant)
SELECT count(*) AS apple_otid_duplicate_groups
FROM (
  SELECT 1
  FROM public.subscriptions
  WHERE provider = 'apple'
    AND external_id IS NOT NULL
  GROUP BY provider, external_id
  HAVING count(*) > 1
) d;

-- Triggers sur subscriptions (réattribution possible ?)
SELECT t.tgname,
       pg_get_triggerdef(t.oid) AS def
FROM pg_trigger t
WHERE t.tgrelid = 'public.subscriptions'::regclass
  AND NOT t.tgisinternal;

-- D) RPC commit_account_deletion — avant 158 : 0 ligne (normal, hors P0)
-- Après 158 : owner, security_definer, search_path, grantees
SELECT
  n.nspname AS schema_name,
  p.proname,
  pg_get_userbyid(p.proowner) AS owner,
  p.prosecdef AS security_definer,
  p.proconfig AS proconfig,
  pg_get_function_identity_arguments(p.oid) AS args
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'commit_account_deletion';

SELECT
  grantee,
  privilege_type
FROM information_schema.routine_privileges
WHERE routine_schema = 'public'
  AND routine_name = 'commit_account_deletion';

-- E) Photos : FK Storage → auth.users (attendu : 0) + objets orphelins non listés par path
SELECT n.nspname AS schema_name,
       c.relname AS table_name,
       con.conname,
       pg_get_constraintdef(con.oid) AS def
FROM pg_constraint con
JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE con.contype = 'f'
  AND con.confrelid = 'auth.users'::regclass
  AND n.nspname = 'storage';

SELECT EXISTS (
  SELECT 1 FROM information_schema.tables
  WHERE table_schema = 'storage' AND table_name = 'objects'
) AS storage_objects_exists;

-- F) user_entitlements — inventaire des colonnes réelles.
-- Le dépôt (080) déclare metadata jsonb, mais CREATE TABLE IF NOT EXISTS
-- ne l’ajoute pas si la table existait déjà. Production : colonne absente.
-- Aucune colonne métier n’est lue tant que cet inventaire n’est pas confirmé.
SELECT
  c.ordinal_position,
  c.column_name,
  c.data_type,
  c.is_nullable
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND c.table_name = 'user_entitlements'
ORDER BY c.ordinal_position;

-- G) Google Play Billing (provider) — attendu : 0 ou hors plus
SELECT provider, count(*) AS rows
FROM public.subscriptions
GROUP BY provider;

-- H) Table tombstone — avant 158 : false (P0 ne la crée pas)
SELECT to_regclass('public.account_deletion_requests') IS NOT NULL AS deletion_requests_exists;

-- I) Compte partiel (décommenter, remplacer l’UUID, ne pas coller l’e-mail)
-- SELECT
--   EXISTS (SELECT 1 FROM auth.users u WHERE u.id = :user_id) AS auth_exists,
--   EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = :user_id) AS profile_exists,
--   (SELECT p.profile_completed FROM public.profiles p WHERE p.id = :user_id) AS profile_completed,
--   (SELECT count(*) FROM public.subscriptions s WHERE s.profile_id = :user_id) AS live_sub_rows,
--   (SELECT count(*) FROM public.profile_boosts b
--     WHERE coalesce(to_jsonb(b)->>'user_id', to_jsonb(b)->>'profile_id') = :user_id::text) AS boost_rows;
