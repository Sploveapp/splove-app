-- =============================================================================
-- SPLove — restauration minimale : public.splove_conversation_peer(uuid, uuid)
-- =============================================================================
-- Source : supabase/migrations/106_splove_social_notifications.sql (définition exacte)
--
-- Contexte diagnostic phase 3 :
--   tr_splove_push_new_message (137) appelle cette fonction sur INSERT messages ;
--   absence → échec transaction respond_second_chance_request (acceptation Coup franc).
--
-- Périmètre :
--   ✓ CREATE OR REPLACE de splove_conversation_peer uniquement
--   ✓ REVOKE ALL … FROM PUBLIC (comme 106)
--   ✗ Pas de triggers, notif, 152, données, vue coup_franc_messages
--
-- ⚠️  NE PAS EXÉCUTER en production sans :
--     1) sauvegarde / snapshot confirmée
--     2) autorisation explicite du responsable prod
-- =============================================================================

CREATE OR REPLACE FUNCTION public.splove_conversation_peer(
  p_conversation_id uuid,
  p_user_id uuid
)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN m.user_a = p_user_id THEN m.user_b
    WHEN m.user_b = p_user_id THEN m.user_a
    ELSE NULL::uuid
  END
  FROM public.conversations c
  JOIN public.matches m ON m.id = c.match_id
  WHERE c.id = p_conversation_id
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.splove_conversation_peer(uuid, uuid) FROM PUBLIC;

-- =============================================================================
-- Vérification POST-APPLICATION (lecture seule — exécuter séparément après le fix)
-- Copier uniquement le bloc ci-dessous dans le SQL Editor si besoin.
-- =============================================================================
/*
WITH peer AS (
  SELECT to_regprocedure('public.splove_conversation_peer(uuid, uuid)') AS reg
)
SELECT
  1 AS ord,
  'existence'::text AS controle,
  CASE WHEN (SELECT reg FROM peer) IS NOT NULL THEN 'OK' ELSE 'KO' END AS statut,
  coalesce((SELECT reg::text FROM peer), 'fonction absente') AS detail

UNION ALL
SELECT
  2,
  'SECURITY DEFINER',
  CASE WHEN p.prosecdef THEN 'OK' ELSE 'KO' END,
  format('owner=%s', pg_catalog.pg_get_userbyid(p.proowner))
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'splove_conversation_peer'
  AND pg_get_function_identity_arguments(p.oid) = 'p_conversation_id uuid, p_user_id uuid'

UNION ALL
SELECT
  3,
  'search_path',
  CASE WHEN array_to_string(p.proconfig, ', ') LIKE '%search_path=public%' THEN 'OK (public)' ELSE coalesce(array_to_string(p.proconfig, ', '), ' défaut') END,
  'Attendu : search_path=public (106)'
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'splove_conversation_peer'
  AND pg_get_function_identity_arguments(p.oid) = 'p_conversation_id uuid, p_user_id uuid'

UNION ALL
SELECT
  4,
  'GRANT PUBLIC',
  CASE
    WHEN has_function_privilege('PUBLIC', (SELECT reg FROM peer), 'EXECUTE') THEN 'EXECUTE accordé à PUBLIC'
    ELSE 'OK — pas EXECUTE PUBLIC (106 : REVOKE ALL FROM PUBLIC)'
  END,
  'Appel attendu via triggers SECURITY DEFINER, pas PostgREST client.'

UNION ALL
SELECT
  5,
  'corps = migration 106',
  CASE
    WHEN position('JOIN public.matches m ON m.id = c.match_id' IN pg_get_functiondef(p.oid)) > 0
      AND position('WHEN m.user_a = p_user_id THEN m.user_b' IN pg_get_functiondef(p.oid)) > 0
      THEN 'OK (marqueurs 106)'
    ELSE 'KO — comparer pg_get_functiondef'
  END,
  left(pg_get_functiondef(p.oid), 600)
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'splove_conversation_peer'
  AND pg_get_function_identity_arguments(p.oid) = 'p_conversation_id uuid, p_user_id uuid'

UNION ALL
SELECT
  6,
  'trigger push messages',
  CASE
    WHEN to_regprocedure('public.splove_conversation_peer(uuid, uuid)') IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM pg_class c
        JOIN pg_namespace ns ON ns.oid = c.relnamespace
        JOIN pg_trigger t ON t.tgrelid = c.oid AND NOT t.tgisinternal
        JOIN pg_proc tp ON tp.oid = t.tgfoid
        WHERE ns.nspname = 'public'
          AND c.relname = 'messages'
          AND tp.proname = 'tr_splove_push_new_message'
          AND t.tgenabled = 'O'
      )
      THEN 'OK — peer + trigger actif (accept Coup franc débloquable)'
    ELSE 'INCERTAIN'
  END,
  'Test fonctionnel : accepter un Coup franc en app après fix.'

ORDER BY ord;
*/
