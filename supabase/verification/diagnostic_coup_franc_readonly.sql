-- =============================================================================
-- SPLove — diagnostic Coup franc / acceptation (LECTURE SEULE)
-- =============================================================================
-- Usage : SQL Editor Supabase — exécuter ce script en une seule fois.
-- Une seule instruction SQL (un jeu de résultats) : SELECT + catalogues système.
-- Compare le déploiement aux marqueurs de :
--   supabase/migrations/152_restore_second_chance_accept_rpc.sql
--
-- Colonnes :
--   row_type = CHECK       → contrôles (ord 1–12)
--   row_type = DEFINITION  → corps SQL (ord 101–104)
-- =============================================================================

WITH
all_respond AS (
  SELECT
    p.oid,
    pg_get_function_identity_arguments(p.oid) AS args
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'respond_second_chance_request'
),
target_respond AS (
  SELECT oid, args
  FROM all_respond
  WHERE args = 'p_request_id uuid, p_accept boolean'
  LIMIT 1
),
all_link AS (
  SELECT
    p.oid,
    pg_get_function_identity_arguments(p.oid) AS args
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'splove_link_coup_franc_on_match'
),
target_link AS (
  SELECT oid, args
  FROM all_link
  WHERE args = 'p_user_a uuid, p_user_b uuid, p_match_id uuid, p_conversation_id uuid'
  LIMIT 1
),
all_notif AS (
  SELECT
    p.oid,
    pg_get_function_identity_arguments(p.oid) AS args
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'splove_upsert_notification_internal'
),
target_notif AS (
  SELECT oid, args
  FROM all_notif
  WHERE args =
    'p_user_id uuid, p_kind text, p_dedupe_key text, p_payload jsonb, p_exempt_daily_cap boolean, p_event_at timestamp with time zone'
  LIMIT 1
),
respond_def AS (
  SELECT pg_get_functiondef(t.oid) AS def
  FROM target_respond t
  UNION ALL
  SELECT NULL::text
  WHERE NOT EXISTS (SELECT 1 FROM target_respond)
),
link_def AS (
  SELECT pg_get_functiondef(t.oid) AS def
  FROM target_link t
  UNION ALL
  SELECT NULL::text
  WHERE NOT EXISTS (SELECT 1 FROM target_link)
),
notif_def AS (
  SELECT pg_get_functiondef(t.oid) AS def
  FROM target_notif t
  UNION ALL
  SELECT NULL::text
  WHERE NOT EXISTS (SELECT 1 FROM target_notif)
),
msg_trigger AS (
  SELECT d.def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  CROSS JOIN LATERAL (SELECT pg_get_functiondef(p.oid) AS def) d
  WHERE n.nspname = 'public'
    AND p.proname = 'tr_splove_notify_new_message'
  LIMIT 1
),
respond_raw AS (
  SELECT
    COALESCE(def, '') AS def,
    (def IS NOT NULL AND btrim(def) <> '') AS has_def,
    position('PERFORM public.splove_link_coup_franc_on_match' IN COALESCE(def, '')) AS pos_perform_any,
    position(
      'PERFORM public.splove_link_coup_franc_on_match(r.sender_id, r.recipient_id, mid, cid)'
      IN COALESCE(def, '')
    ) AS pos_perform_accept,
    position('converted_to_match_at' IN COALESCE(def, '')) AS pos_converted
  FROM respond_def
  LIMIT 1
),
respond_tail AS (
  SELECT
    r.*,
    CASE
      WHEN r.pos_perform_accept > 0 THEN substring(r.def FROM r.pos_perform_accept)
      ELSE ''::text
    END AS tail_after_accept_perform
  FROM respond_raw r
),
respond_m AS (
  SELECT
    def,
    has_def,
    (pos_perform_any > 0) AS calls_splove_link,
    (pos_converted > 0) AS has_converted_in_respond,
    (
      pos_perform_accept > 0
      AND position('UPDATE public.second_chance_requests' IN tail_after_accept_perform) > 0
      AND position('result_conversation_id = cid' IN tail_after_accept_perform) > 0
      AND position('WHERE id = p_request_id' IN tail_after_accept_perform) > 0
      AND position('UPDATE public.second_chance_requests' IN tail_after_accept_perform)
        < position('result_conversation_id = cid' IN tail_after_accept_perform)
      AND position('result_conversation_id = cid' IN tail_after_accept_perform)
        < position('WHERE id = p_request_id' IN tail_after_accept_perform)
    ) AS accept_path_order_matches_152,
    (
      pos_perform_any > 0
      AND pos_converted > 0
      AND pos_perform_accept > 0
      AND pos_converted < pos_perform_accept
    ) AS accept_path_order_matches_129
  FROM respond_tail
),
link_m AS (
  SELECT
    COALESCE(def, '') AS def,
    position('IF r.result_conversation_id IS NOT NULL THEN' IN COALESCE(def, '')) > 0 AS has_early_return_129,
    position('coup_franc_request_id' IN COALESCE(def, '')) > 0 AS has_idempotent_marker,
    position('converted_to_match_at' IN COALESCE(def, '')) > 0 AS has_converted_in_link,
    (
      position('INSERT INTO public.messages' IN COALESCE(def, '')) > 0
      AND position('coup_franc_request_id' IN COALESCE(def, '')) > 0
      AND (
        position('message_type' IN COALESCE(def, '')) > 0
        AND position('coup_franc' IN COALESCE(def, '')) > 0
      )
    ) AS inserts_coup_franc_message
  FROM link_def
  LIMIT 1
),
msg_trigger_m AS (
  SELECT
    def,
    def IS NOT NULL AS has_def,
    (
      def IS NOT NULL
      AND position('v_mt' IN def) > 0
      AND substring(def, position('v_mt' IN def), 160) LIKE '%IN%(%coup_franc%'
    ) AS skips_coup_franc_in_bell_trigger
  FROM msg_trigger
),
col_converted AS (
  SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'second_chance_requests'
      AND column_name = 'converted_to_match_at'
  ) AS present
),
respond_sigs_list AS (
  SELECT coalesce(string_agg(args, ' | ' ORDER BY args), '(aucune)') AS sigs
  FROM all_respond
),
link_sigs_list AS (
  SELECT coalesce(string_agg(args, ' | ' ORDER BY args), '(aucune)') AS sigs
  FROM all_link
),
notif_sigs_list AS (
  SELECT coalesce(string_agg(args, ' | ' ORDER BY args), '(aucune)') AS sigs
  FROM all_notif
),
checks AS (
  SELECT
    1 AS ord,
    'respond_second_chance_request'::text AS objet,
    'présence signature attendue'::text AS controle,
    CASE WHEN (SELECT oid FROM target_respond) IS NOT NULL THEN 'OK' ELSE 'MANQUANT' END AS statut,
    format(
      'Attendu : p_request_id uuid, p_accept boolean. Signatures vues : %s',
      (SELECT sigs FROM respond_sigs_list)
    ) AS detail

  UNION ALL
  SELECT
    2,
    'respond_second_chance_request',
    'GRANT EXECUTE → authenticated',
    CASE
      WHEN (SELECT oid FROM target_respond) IS NULL THEN 'N/A'
      WHEN has_function_privilege('authenticated', (SELECT oid FROM target_respond LIMIT 1), 'EXECUTE') THEN 'OK'
      ELSE 'KO'
    END,
    CASE
      WHEN (SELECT oid FROM target_respond) IS NULL THEN '—'
      WHEN has_function_privilege('authenticated', (SELECT oid FROM target_respond LIMIT 1), 'EXECUTE')
        THEN 'Le client authentifié peut appeler la RPC.'
      ELSE 'Permission denied probable à l''acceptation.'
    END

  UNION ALL
  SELECT
    3,
    'respond_second_chance_request',
    '152 : appelle splove_link_coup_franc_on_match',
    CASE
      WHEN NOT rm.has_def THEN 'N/A'
      WHEN rm.calls_splove_link THEN 'OK'
      ELSE 'KO (079 ou variante sans lien chat)'
    END,
    '079 crée match/conversation sans PERFORM splove_link — pas de message Coup franc dans le chat.'
  FROM respond_m rm

  UNION ALL
  SELECT
    4,
    'respond_second_chance_request',
    '152 : ordre acceptation (PERFORM splove_link puis UPDATE p_request_id)',
    CASE
      WHEN NOT rm.has_def THEN 'N/A'
      WHEN NOT rm.calls_splove_link THEN 'N/A'
      WHEN rm.accept_path_order_matches_152 THEN 'OK (152)'
      WHEN rm.accept_path_order_matches_129 THEN 'KO (129 : converted_to_match_at avant PERFORM accept)'
      ELSE 'INCERTAIN (variante — lire DEFINITION respond, ord 101)'
    END,
    CASE
      WHEN rm.has_converted_in_respond
        THEN 'converted_to_match_at présent dans respond (typique 129).'
      ELSE 'Pas de converted_to_match_at dans respond (typique 152).'
    END
  FROM respond_m rm

  UNION ALL
  SELECT
    5,
    'splove_link_coup_franc_on_match',
    'présence signature attendue (4× uuid)',
    CASE WHEN (SELECT oid FROM target_link) IS NOT NULL THEN 'OK' ELSE 'MANQUANT' END,
    format(
      'Attendu : p_user_a … p_conversation_id uuid. Signatures vues : %s',
      (SELECT sigs FROM link_sigs_list)
    )

  UNION ALL
  SELECT
    6,
    'splove_link_coup_franc_on_match',
    '152 : pas de early-return 129 sur result_conversation_id',
    CASE
      WHEN (SELECT oid FROM target_link) IS NULL THEN 'N/A'
      WHEN lm.has_early_return_129 THEN 'KO (129)'
      ELSE 'OK (152)'
    END,
    '129 : IF r.result_conversation_id IS NOT NULL THEN RETURN — message coup_franc souvent absent.'
  FROM link_m lm

  UNION ALL
  SELECT
    7,
    'splove_link_coup_franc_on_match',
    '152 : insert message coup_franc (type + metadata)',
    CASE
      WHEN (SELECT oid FROM target_link) IS NULL THEN 'N/A'
      WHEN lm.inserts_coup_franc_message AND lm.has_idempotent_marker THEN 'OK'
      WHEN lm.has_idempotent_marker THEN 'PARTIEL'
      ELSE 'KO / variante'
    END,
    'Attendu : INSERT messages + message_type coup_franc + metadata coup_franc_request_id.'
  FROM link_m lm

  UNION ALL
  SELECT
    8,
    'splove_link_coup_franc_on_match',
    '152 : pas de converted_to_match_at dans splove_link',
    CASE
      WHEN (SELECT oid FROM target_link) IS NULL THEN 'N/A'
      WHEN lm.has_converted_in_link THEN 'KO (129)'
      ELSE 'OK (152)'
    END,
    CASE
      WHEN lm.has_converted_in_link
        THEN 'Risque d''échec SQL si la colonne converted_to_match_at est absente.'
      ELSE 'Corps splove_link sans converted_to_match_at (152).'
    END
  FROM link_m lm

  UNION ALL
  SELECT
    9,
    'splove_upsert_notification_internal',
    'présence signature 6 paramètres (128/136)',
    CASE WHEN (SELECT oid FROM target_notif) IS NOT NULL THEN 'OK' ELSE 'MANQUANT' END,
    format(
      'Signatures vues : %s',
      (SELECT sigs FROM notif_sigs_list)
    )

  UNION ALL
  SELECT
    10,
    'tr_splove_notify_new_message',
    'coup_franc exclu de v_mt IN (…) du trigger cloche',
    CASE
      WHEN NOT mt.has_def THEN 'N/A'
      WHEN mt.skips_coup_franc_in_bell_trigger THEN 'OUI'
      ELSE 'NON'
    END,
    CASE
      WHEN NOT mt.has_def THEN 'Fonction trigger absente.'
      WHEN mt.skips_coup_franc_in_bell_trigger
        THEN 'INSERT coup_franc en chat ne déclenche pas la cloche new_message.'
      ELSE '131 typique : coup_franc déclenche splove_upsert_notification_internal — contrôle 9 requis à l''accept.'
    END
  FROM msg_trigger_m mt

  UNION ALL
  SELECT
    11,
    'second_chance_requests',
    'colonne converted_to_match_at',
    CASE WHEN (SELECT present FROM col_converted) THEN 'PRÉSENTE' ELSE 'ABSENTE' END,
    'Si ABSENTE et corps 129 avec converted_to_match_at → exception SQL possible à l''acceptation.'

  UNION ALL
  SELECT
    12,
    'Synthèse — causes probables échec accept UI',
    'heuristique (sans masquer les KO ci-dessus)',
    CASE
      WHEN (SELECT oid FROM target_respond) IS NULL THEN 'RPC respond absente / signature'
      WHEN (SELECT oid FROM target_link) IS NULL THEN 'splove_link absente / signature'
      WHEN NOT has_function_privilege('authenticated', (SELECT oid FROM target_respond LIMIT 1), 'EXECUTE')
        THEN 'GRANT authenticated'
      WHEN NOT (SELECT calls_splove_link FROM respond_m) THEN 'Corps sans splove_link (079?)'
      WHEN (SELECT has_converted_in_respond FROM respond_m)
        AND NOT (SELECT present FROM col_converted)
        THEN '129 + colonne converted_to_match_at ABSENTE'
      WHEN (SELECT oid FROM target_notif) IS NULL
        AND (SELECT has_def FROM msg_trigger_m)
        AND NOT (SELECT skips_coup_franc_in_bell_trigger FROM msg_trigger_m)
        THEN 'Helper notif MANQUANT + trigger cloche sur coup_franc'
      WHEN NOT (SELECT accept_path_order_matches_152 FROM respond_m)
        AND (SELECT calls_splove_link FROM respond_m)
        THEN 'Ordre respond ≠ 152 (voir contrôle 4)'
      WHEN (SELECT has_early_return_129 FROM link_m) THEN 'splove_link ≈ 129 (early return)'
      ELSE 'Voir contrôles 1–11 et DEFINITION 101–104 ; tester Network → respond_second_chance_request'
    END,
    'Message app « Une erreur est survenue » = souvent exception PostgREST (pas match_failed/blocked).'

  UNION ALL
  SELECT
    13,
    'Synthèse migration 152',
    'alignement global',
    CASE
      WHEN (SELECT oid FROM target_respond) IS NULL THEN 'NON'
      WHEN (SELECT oid FROM target_link) IS NULL THEN 'NON'
      WHEN NOT (SELECT accept_path_order_matches_152 FROM respond_m) THEN 'NON'
      WHEN (SELECT has_early_return_129 FROM link_m) THEN 'NON'
      WHEN NOT has_function_privilege('authenticated', (SELECT oid FROM target_respond LIMIT 1), 'EXECUTE')
        THEN 'NON'
      ELSE 'OUI (indicateurs position/LIKE — confirmer DEFINITION)'
    END,
    'Indépendant de la ligne 12 (causes d''échec).'
),
definition_rows AS (
  SELECT
    101 AS ord,
    'respond_second_chance_request'::text AS objet,
    COALESCE((SELECT def FROM respond_def LIMIT 1), '(fonction absente ou signature différente)') AS body
  UNION ALL
  SELECT
    102,
    'splove_link_coup_franc_on_match',
    COALESCE((SELECT def FROM link_def LIMIT 1), '(fonction absente ou signature différente)')
  UNION ALL
  SELECT
    103,
    'splove_upsert_notification_internal',
    COALESCE((SELECT def FROM notif_def LIMIT 1), '(fonction absente ou signature différente)')
  UNION ALL
  SELECT
    104,
    'tr_splove_notify_new_message',
    COALESCE((SELECT def FROM msg_trigger), '(trigger function absente)')
)
SELECT
  ord,
  row_type,
  objet,
  controle,
  statut,
  detail,
  body
FROM (
  SELECT
    ord,
    'CHECK'::text AS row_type,
    objet,
    controle,
    statut,
    detail,
    NULL::text AS body
  FROM checks

  UNION ALL

  SELECT
    ord,
    'DEFINITION',
    objet,
    NULL::text,
    NULL::text,
    'Corps pg_get_functiondef (lecture seule)'::text,
    body
  FROM definition_rows
) combined
ORDER BY ord;
