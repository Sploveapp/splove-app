-- Contrôles en lecture seule après la migration 169.
-- Ne modifie rien. Ne pas placer ce fichier dans supabase/migrations.

SELECT EXISTS (
  SELECT 1
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'splove_can_send_premium_play'
) AS has_send_right_function;

SELECT
  has_function_privilege('authenticated', 'public.splove_can_send_premium_play(uuid)', 'EXECUTE') AS client_can_probe_send_right,
  has_function_privilege('service_role', 'public.splove_can_send_premium_play(uuid)', 'EXECUTE') AS service_can_send_right,
  has_function_privilege('authenticated', 'public.splove_enforce_premium_play_entitlement_on_like()', 'EXECUTE') AS client_can_call_like_trigger_fn,
  has_function_privilege('authenticated', 'public.splove_like_play_type_is_premium(text)', 'EXECUTE') AS client_can_call_premium_predicate;

SELECT
  c.conname,
  pg_get_constraintdef(c.oid) AS check_def
FROM pg_constraint c
JOIN pg_class t ON t.oid = c.conrelid
JOIN pg_namespace ns ON ns.oid = t.relnamespace
WHERE ns.nspname = 'public'
  AND t.relname = 'likes'
  AND c.conname = 'likes_play_type_check';

SELECT
  t.tgname,
  pg_get_triggerdef(t.oid) AS trigger_def
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace ns ON ns.oid = c.relnamespace
WHERE ns.nspname = 'public'
  AND c.relname = 'likes'
  AND t.tgname = 'trg_splove_enforce_premium_play_entitlement'
  AND NOT t.tgisinternal;

SELECT
  p.proname,
  pg_get_function_identity_arguments(p.oid) AS args,
  prosecdef AS security_definer,
  (
    SELECT string_agg(option_name || '=' || option_value, ', ')
    FROM pg_options_to_table(p.proconfig)
  ) AS config
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'splove_can_send_premium_play',
    'splove_enforce_premium_play_entitlement_on_like',
    'splove_like_play_type_is_premium'
  );

SELECT
  strpos(pg_get_functiondef(p.oid), 'PLAY_ENTITLEMENT_REQUIRED') > 0 AS create_like_checks_entitlement,
  strpos(pg_get_functiondef(p.oid), 'splove_can_send_premium_play(me)') > 0 AS create_like_uses_send_helper,
  strpos(pg_get_functiondef(p.oid), 'PLAY_LIKE_IDENTITY_IMMUTABLE') = 0 AS create_like_does_not_touch_identity_trigger
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'create_like_and_get_result'
ORDER BY p.oid DESC
LIMIT 1;