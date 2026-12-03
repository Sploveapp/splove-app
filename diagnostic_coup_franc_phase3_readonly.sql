-- =============================================================================
-- SPLove — diagnostic Coup franc acceptation PHASE 3 (LECTURE SEULE)
-- Une seule instruction SQL → un jeu de résultats (ord 1–9 + 100).
-- Confirme : splove_conversation_peer absente + trigger push actif sur messages.
-- =============================================================================

WITH
peer_reg AS (
  SELECT to_regprocedure('public.splove_conversation_peer(uuid, uuid)') AS reg
),
peer_exists AS (
  SELECT reg IS NOT NULL AS ok FROM peer_reg
),
push_msg AS (
  SELECT pg_get_functiondef(p.oid) AS def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'tr_splove_push_new_message'
  ORDER BY p.oid
  LIMIT 1
),
push_match AS (
  SELECT pg_get_functiondef(p.oid) AS def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'tr_splove_push_new_match'
  LIMIT 1
),
dispatch_exists AS (
  SELECT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'splove_dispatch_push_notification'
  ) AS ok
),
msg_trigger_push AS (
  SELECT
    t.tgname,
    t.tgenabled,
    pg_get_triggerdef(t.oid, true) AS ddl
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_trigger t ON t.tgrelid = c.oid AND NOT t.tgisinternal
  JOIN pg_proc p ON p.oid = t.tgfoid
  WHERE n.nspname = 'public'
    AND c.relname = 'messages'
    AND p.proname = 'tr_splove_push_new_message'
  LIMIT 1
),
view_ok AS (
  SELECT
    EXISTS (
      SELECT 1
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
      WHERE ns.nspname = 'public'
        AND c.relname = 'coup_franc_messages'
        AND c.relkind = 'v'
    ) AS view_exists,
    EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'second_chance_requests'
        AND column_name = 'converted_to_match_at'
    ) AS col_exists
),
view_def AS (
  SELECT vd.def
  FROM pg_class c
  JOIN pg_namespace ns ON ns.oid = c.relnamespace
  CROSS JOIN LATERAL (SELECT pg_get_viewdef(c.oid, true) AS def) vd
  WHERE ns.nspname = 'public'
    AND c.relname = 'coup_franc_messages'
    AND c.relkind = 'v'
  LIMIT 1
),
push_analysis AS (
  SELECT
    def,
    position('splove_conversation_peer' IN coalesce(def, '')) > 0 AS calls_peer,
    position('activity_proposal' IN coalesce(def, '')) > 0 AS skips_activity_proposal
  FROM push_msg
),
checks AS (
  SELECT
    1 AS ord,
    'CHECK'::text AS row_type,
    'splove_conversation_peer'::text AS objet,
    'existence to_regprocedure(uuid,uuid)'::text AS controle,
    CASE WHEN (SELECT ok FROM peer_exists) THEN 'PRÉSENTE' ELSE 'ABSENTE' END AS statut,
    CASE
      WHEN (SELECT ok FROM peer_exists) THEN 'Fonction résolvable.'
      ELSE '42883 probable si tr_splove_push_new_message appelle peer sur INSERT messages.'
    END AS detail

  UNION ALL
  SELECT
    2, 'CHECK',
    'tr_splove_push_new_message (corps déployé)',
    'appelle splove_conversation_peer',
    CASE WHEN (SELECT calls_peer FROM push_analysis) THEN 'OUI' ELSE 'NON / corps absent' END,
    '137 : appel peer avant RETURN ; absence peer = exception SQL, transaction respond annulée.'

  UNION ALL
  SELECT
    3, 'CHECK',
    'coup_franc et trigger push',
    'message_type coup_franc passe par le chemin peer',
    CASE
      WHEN NOT coalesce((SELECT calls_peer FROM push_analysis), false) THEN 'N/A'
      WHEN coalesce((SELECT skips_activity_proposal FROM push_analysis), false) THEN 'OUI (coup_franc non exclu comme activity_proposal)'
      ELSE 'INCERTAIN — lire row_type DEFINITION ord 100'
    END,
    'INSERT acceptation (splove_link) → AFTER INSERT tr_splove_push_new_message sur messages.'

  UNION ALL
  SELECT
    4, 'CHECK',
    'Trigger messages.push',
    'tr_splove_push_new_message',
    CASE
      WHEN (SELECT tgname FROM msg_trigger_push) IS NULL THEN 'ABSENT'
      WHEN (SELECT tgenabled FROM msg_trigger_push) = 'O' THEN 'ACTIF (enabled=O)'
      WHEN (SELECT tgenabled FROM msg_trigger_push) = 'D' THEN 'DÉSACTIVÉ'
      ELSE format('enabled=%s', (SELECT tgenabled FROM msg_trigger_push))
    END,
    coalesce((SELECT left(ddl, 700) FROM msg_trigger_push), '—')

  UNION ALL
  SELECT
    5, 'CHECK',
    'tr_splove_push_new_match',
    'utilise splove_conversation_peer',
    CASE
      WHEN position('splove_conversation_peer' IN coalesce((SELECT def FROM push_match), '')) > 0 THEN 'OUI'
      ELSE 'NON'
    END,
    'INSERT match à l''accept : push match sans peer ; échec attendu plutôt à l''INSERT message.'

  UNION ALL
  SELECT
    6, 'CHECK',
    'splove_dispatch_push_notification',
    'présence',
    CASE WHEN (SELECT ok FROM dispatch_exists) THEN 'OK' ELSE 'ABSENTE' END,
    'Appelée après résolution peer ; dispatch 137 catch OTHERS — n''empêche pas l''erreur peer absente.'

  UNION ALL
  SELECT
    7, 'CHECK',
    'Chaîne accept (152)',
    'point de rupture probable',
    CASE
      WHEN NOT (SELECT ok FROM peer_exists)
        AND (SELECT tgname FROM msg_trigger_push) IS NOT NULL
        AND (SELECT tgenabled FROM msg_trigger_push) = 'O'
        AND coalesce((SELECT calls_peer FROM push_analysis), false)
        THEN 'KO — INSERT messages (coup_franc) → splove_conversation_peer absente'
      WHEN (SELECT ok FROM peer_exists) THEN 'Peer présente — autre cause (message Network RPC)'
      ELSE 'INCERTAIN — voir ord 1–4'
    END,
    'Transaction atomique : likes/match/conversation/message tous annulés si trigger échoue.'

  UNION ALL
  SELECT
    8, 'CHECK',
    'Vue coup_franc_messages',
    'validité schéma (hors RPC accept)',
    CASE
      WHEN NOT (SELECT view_exists FROM view_ok) THEN 'N/A (vue absente)'
      WHEN (SELECT view_exists FROM view_ok) AND NOT (SELECT col_exists FROM view_ok)
        THEN 'INVALIDE (139 référence converted_to_match_at, colonne absente)'
      ELSE 'OK'
    END,
    coalesce(
      left((SELECT def FROM view_def), 500),
      CASE
        WHEN (SELECT view_exists FROM view_ok) THEN '(définition non lue)'
        ELSE '—'
      END
    )

  UNION ALL
  SELECT
    9, 'CHECK',
    'Confirmation app',
    'message PostgREST attendu si hypothèse peer',
    'À comparer côté Network',
    'respond_second_chance_request : chercher splove_conversation_peer, undefined_function, 42883.'

  UNION ALL
  SELECT
    100,
    'DEFINITION',
    'tr_splove_push_new_message',
    'pg_get_functiondef (lecture seule)',
    CASE WHEN (SELECT def FROM push_msg) IS NOT NULL THEN 'corps présent' ELSE 'absente' END,
    coalesce((SELECT def FROM push_msg), '(fonction absente)')
)
SELECT ord, row_type, objet, controle, statut, detail
FROM checks
ORDER BY ord;
