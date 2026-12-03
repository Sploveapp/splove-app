-- Lecture seule. À lancer avant la migration 156, puis de nouveau après.
-- Ne décommente aucune autre section. N'applique pas 154, 155 ni 156 depuis ce fichier.
--
-- Après l'échec sur supabase_admin : si la requête 3 montre encore
-- can_insert, can_update, can_delete et can_truncate à true pour anon
-- et authenticated, la transaction a bien été annulée.

-- 1. Privilèges d'écriture encore accordés.
-- Après 156 : aucune ligne pour PUBLIC, anon ou authenticated.
-- Une ligne service_role peut rester.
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
    'feature_activations',
    'user_credits',
    'user_entitlements',
    'feature_purchases',
    'purchases',
    'subscriptions',
    'credit_ledger'
  )
  AND a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
  AND (
    a.grantee = 0
    OR r.rolname IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
  )
ORDER BY table_name, grantee, privilege_type;

-- 2. RLS et politiques. Une politique INSERT, UPDATE, DELETE ou ALL pour
-- anon, authenticated ou public signifie que l'écriture est déjà ouverte
-- tant que le GRANT existe.
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'feature_activations',
    'user_credits',
    'user_entitlements',
    'feature_purchases',
    'purchases',
    'subscriptions',
    'credit_ledger'
  )
ORDER BY table_name;

SELECT schemaname, tablename, policyname, roles, cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'feature_activations',
    'user_credits',
    'user_entitlements',
    'feature_purchases',
    'purchases',
    'subscriptions',
    'credit_ledger'
  )
ORDER BY tablename, policyname;

-- 3. Décision effective pour anon, authenticated et service_role.
-- Une table absente, notamment credit_ledger, est omise : has_table_privilege
-- échoue sur une relation inexistante et annulerait tout le contrôle.
SELECT
  t.table_name,
  t.role_name,
  has_table_privilege(t.role_name, t.table_name, 'SELECT') AS can_select,
  has_table_privilege(t.role_name, t.table_name, 'INSERT') AS can_insert,
  has_table_privilege(t.role_name, t.table_name, 'UPDATE') AS can_update,
  has_table_privilege(t.role_name, t.table_name, 'DELETE') AS can_delete,
  has_table_privilege(t.role_name, t.table_name, 'TRUNCATE') AS can_truncate
FROM (
  SELECT format('public.%I', c.relname) AS table_name, role_name
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  CROSS JOIN unnest(ARRAY['anon', 'authenticated', 'service_role']) AS role_name
  WHERE n.nspname = 'public'
    AND c.relkind = 'r'
    AND c.relname IN (
      'feature_activations',
      'user_credits',
      'user_entitlements',
      'feature_purchases',
      'purchases',
      'subscriptions',
      'credit_ledger'
    )
) t
ORDER BY table_name, role_name;

-- 4. Rôles qui ont défini des privilèges par défaut sur les futures tables
-- public. session_can_change = false : la migration corrigée les ignore.
SELECT
  pg_get_userbyid(d.defaclrole) AS grantor,
  pg_has_role(d.defaclrole, 'MEMBER') AS session_can_change,
  current_user AS session_role
FROM pg_default_acl d
JOIN pg_namespace n ON n.oid = d.defaclnamespace
WHERE n.nspname = 'public'
  AND d.defaclobjtype = 'r'
ORDER BY grantor;
