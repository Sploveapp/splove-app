-- Lecture seule. À coller dans l'éditeur SQL Supabase PRODUCTION.
-- Ne modifie aucune donnée. N'applique pas 154, 155 ni 156.

-- 1. Définition, commentaire et propriétaire de user_has_feature(text).
SELECT
  pg_get_function_identity_arguments(p.oid) AS args,
  pg_get_userbyid(p.proowner) AS owner,
  p.prosecdef AS security_definer,
  obj_description(p.oid, 'pg_proc') AS comment,
  pg_get_functiondef(p.oid) AS definition
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'user_has_feature'
  AND pg_get_function_identity_arguments(p.oid) = 'p_feature_key text';

-- 2. Droits EXECUTE de cette signature seule.
SELECT
  pg_get_function_identity_arguments(p.oid) AS args,
  CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END AS grantee,
  a.privilege_type
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
LEFT JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a ON true
LEFT JOIN pg_roles r ON r.oid = a.grantee
WHERE n.nspname = 'public'
  AND p.proname = 'user_has_feature'
  AND pg_get_function_identity_arguments(p.oid) = 'p_feature_key text'
  AND (
    a.grantee = 0
    OR r.rolname IN ('anon', 'authenticated', 'service_role', 'postgres')
  )
ORDER BY grantee;
