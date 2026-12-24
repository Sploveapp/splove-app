-- Contrôles en lecture seule après la migration 167.
-- Ne modifie rien. Ne pas placer ce fichier dans supabase/migrations.

SELECT
  has_column_privilege('authenticated', 'public.likes', 'play_type', 'SELECT') AS authenticated_can_select_play_type,
  has_column_privilege('anon', 'public.likes', 'play_type', 'SELECT') AS anon_can_select_play_type,
  has_column_privilege('authenticated', 'public.likes', 'liker_id', 'SELECT') AS authenticated_can_select_liker,
  has_column_privilege('authenticated', 'public.likes', 'liked_id', 'SELECT') AS authenticated_can_select_liked;

SELECT
  has_function_privilege('authenticated', 'public.splove_can_read_received_plays(uuid)', 'EXECUTE') AS client_can_probe_other_uid,
  has_function_privilege('service_role', 'public.splove_can_read_received_plays(uuid)', 'EXECUTE') AS service_can_read_right,
  has_function_privilege('authenticated', 'public.splove_i_can_read_received_plays()', 'EXECUTE') AS client_can_read_own_right,
  has_function_privilege('anon', 'public.splove_visible_play_types(uuid[])', 'EXECUTE') AS anon_can_list_types;

SELECT
  COUNT(*) FILTER (WHERE payload ? 'play_type') AS notifications_with_play_type,
  COUNT(*) FILTER (
    WHERE COALESCE(dedupe_key, '') ~ '^play_sent:[0-9a-f-]{36}:(warmup|training|match|victory)$'
  ) AS typed_play_dedupe_keys
FROM public.in_app_notifications;

SELECT EXISTS (
  SELECT 1
  FROM pg_publication_tables
  WHERE pubname = 'supabase_realtime'
    AND schemaname = 'public'
    AND tablename = 'likes'
) AS likes_still_in_realtime;
