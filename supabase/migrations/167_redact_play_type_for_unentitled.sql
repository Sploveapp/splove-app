-- Masque le type d'intention Play pour les destinataires sans Play ni SPLove+.
-- La table public.likes n'est pas renommée : les RPC de like, de match et les
-- triggers existants continuent d'écrire et de lire la colonne (propriétaire /
-- SECURITY DEFINER). Seuls les rôles client perdent le SELECT sur play_type.
--
-- Applications iOS / Android déjà installées :
-- elles demandent encore play_type. PostgREST répond 42501
-- « permission denied for column play_type ». Le client en magasin retombe
-- alors sur un SELECT sans cette colonne (isMissingPlayTypeColumn) : la liste
-- « Qui m'a liké », l'identité et la photo restent disponibles. Le libellé
-- d'intention revient avec la version qui appelle splove_visible_play_types.
-- Les matchs, messages et achats ne lisent pas cette colonne.
--
-- Realtime : likes n'est pas publié. in_app_notifications l'est ; le payload
-- et la clé d'idempotence ne doivent plus contenir le type, sinon la réplication
-- le redonne au client même après un REVOKE de colonne.

-- ---------------------------------------------------------------------------
-- 1. Droit unique Play / SPLove+ (découverte existante + entitlement play)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_can_read_received_plays(p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    COALESCE(public.discover_user_has_splove_plus(p_uid), false)
    OR EXISTS (
      SELECT 1
      FROM public.user_entitlements e
      WHERE e.user_id = p_uid
        AND e.feature_key = 'play'
        AND (e.expires_at IS NULL OR e.expires_at > now())
    );
$$;

COMMENT ON FUNCTION public.splove_can_read_received_plays(uuid) IS
  'Vrai si SPLove+ (discover_user_has_splove_plus : abo actif, bêta, parrainage non expiré) ou entitlement play non expiré. Réservé au service_role.';

REVOKE ALL ON FUNCTION public.splove_can_read_received_plays(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_can_read_received_plays(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.splove_can_read_received_plays(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.splove_can_read_received_plays(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.splove_i_can_read_received_plays()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN false
    ELSE public.splove_can_read_received_plays(auth.uid())
  END;
$$;

COMMENT ON FUNCTION public.splove_i_can_read_received_plays() IS
  'Même droit que splove_can_read_received_plays, limité à auth.uid().';

REVOKE ALL ON FUNCTION public.splove_i_can_read_received_plays() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_i_can_read_received_plays() FROM anon;
GRANT EXECUTE ON FUNCTION public.splove_i_can_read_received_plays() TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_i_can_read_received_plays() TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Lecture groupée du type (un appel, pas un RPC par like)
--    L'expéditeur voit son envoi. Le destinataire ne le voit que s'il a le droit.
--    notification_kind ne nomme pas l'intention.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_visible_play_types(p_like_ids uuid[])
RETURNS TABLE (
  like_id uuid,
  play_type text,
  notification_kind text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    l.id,
    CASE
      WHEN l.liker_id = auth.uid() THEN NULLIF(btrim(l.play_type), '')
      WHEN l.liked_id = auth.uid() AND public.splove_can_read_received_plays(auth.uid())
        THEN NULLIF(btrim(l.play_type), '')
      ELSE NULL
    END,
    CASE
      WHEN lower(btrim(coalesce(l.play_type, ''))) IN ('warmup', 'training', 'match', 'victory')
        THEN 'play_sent'
      ELSE 'new_like'
    END
  FROM public.likes l
  WHERE auth.uid() IS NOT NULL
    AND cardinality(COALESCE(p_like_ids, ARRAY[]::uuid[])) > 0
    AND cardinality(COALESCE(p_like_ids, ARRAY[]::uuid[])) <= 200
    AND l.id = ANY(COALESCE(p_like_ids, ARRAY[]::uuid[]))
    AND (l.liker_id = auth.uid() OR l.liked_id = auth.uid());
$$;

COMMENT ON FUNCTION public.splove_visible_play_types(uuid[]) IS
  'Types visibles pour le compte connecté, au plus 200 likes dont il est partie. Destinataire non abonné : play_type NULL.';

REVOKE ALL ON FUNCTION public.splove_visible_play_types(uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_visible_play_types(uuid[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.splove_visible_play_types(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_visible_play_types(uuid[]) TO service_role;

CREATE OR REPLACE FUNCTION public.splove_visible_play_between(p_partner uuid)
RETURNS TABLE (
  play_type text,
  inbound boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT picked.play_type, picked.inbound
  FROM (
    SELECT
      CASE
        WHEN l.liker_id = auth.uid() THEN NULLIF(btrim(l.play_type), '')
        WHEN public.splove_can_read_received_plays(auth.uid()) THEN NULLIF(btrim(l.play_type), '')
        ELSE NULL
      END AS play_type,
      (l.liked_id = auth.uid()) AS inbound,
      l.created_at
    FROM public.likes l
    WHERE auth.uid() IS NOT NULL
      AND p_partner IS NOT NULL
      AND (
        (l.liker_id = auth.uid() AND l.liked_id = p_partner)
        OR (l.liker_id = p_partner AND l.liked_id = auth.uid())
      )
    ORDER BY (l.liked_id = auth.uid()) DESC, l.created_at DESC
    LIMIT 1
  ) picked
  WHERE picked.play_type IS NOT NULL
    AND lower(picked.play_type) <> 'classic';
$$;

COMMENT ON FUNCTION public.splove_visible_play_between(uuid) IS
  'Une paire, un appel. Inbound masqué sans droit. Outbound visible pour l''expéditeur.';

REVOKE ALL ON FUNCTION public.splove_visible_play_between(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_visible_play_between(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.splove_visible_play_between(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_visible_play_between(uuid) TO service_role;

-- Reconstruit les notifications Play manquantes sans renvoyer le type au client.
CREATE OR REPLACE FUNCTION public.splove_backfill_my_play_notifications()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me uuid := auth.uid();
  r record;
  v_actor jsonb;
BEGIN
  IF v_me IS NULL THEN
    RETURN;
  END IF;

  FOR r IN
    SELECT l.id, l.liker_id, l.created_at
    FROM public.likes l
    WHERE l.liked_id = v_me
      AND lower(btrim(coalesce(l.play_type, ''))) IN ('warmup', 'training', 'match', 'victory')
      AND NOT EXISTS (
        SELECT 1
        FROM public.likes back
        WHERE back.liker_id = v_me
          AND back.liked_id = l.liker_id
      )
    ORDER BY l.created_at DESC
    LIMIT 40
  LOOP
    v_actor := public.splove_notification_actor_payload(r.liker_id);
    PERFORM public.splove_upsert_notification_internal(
      v_me,
      'play_sent',
      'play_sent:' || r.liker_id::text,
      COALESCE(
        v_actor,
        jsonb_build_object('actor_id', r.liker_id, 'actor_name', '', 'actor_avatar', '')
      ) || jsonb_build_object('route', '/likes-you'),
      true,
      r.created_at
    );
  END LOOP;
END;
$$;

COMMENT ON FUNCTION public.splove_backfill_my_play_notifications() IS
  'Backfill cloche play_sent du compte connecté. Ne retourne aucun play_type.';

REVOKE ALL ON FUNCTION public.splove_backfill_my_play_notifications() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_backfill_my_play_notifications() FROM anon;
GRANT EXECUTE ON FUNCTION public.splove_backfill_my_play_notifications() TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_backfill_my_play_notifications() TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Archive exacte puis retrait du type dans les notifications déjà stockées
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_play_type_archive (
  notification_id uuid PRIMARY KEY,
  play_type text,
  dedupe_key text,
  archived_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.notification_play_type_archive IS
  'Copie exacte du play_type et de l''ancienne dedupe_key avant masquage. Lecture service_role uniquement. Sert au retour arrière.';

ALTER TABLE public.notification_play_type_archive ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.notification_play_type_archive FROM PUBLIC;
REVOKE ALL ON TABLE public.notification_play_type_archive FROM anon;
REVOKE ALL ON TABLE public.notification_play_type_archive FROM authenticated;
GRANT ALL ON TABLE public.notification_play_type_archive TO service_role;

INSERT INTO public.notification_play_type_archive (notification_id, play_type, dedupe_key)
SELECT
  n.id,
  NULLIF(n.payload->>'play_type', ''),
  n.dedupe_key
FROM public.in_app_notifications n
WHERE n.payload ? 'play_type'
   OR COALESCE(n.dedupe_key, '') ~ '^play_sent:[0-9a-f-]{36}:(warmup|training|match|victory)$'
ON CONFLICT (notification_id) DO UPDATE
SET
  play_type = COALESCE(public.notification_play_type_archive.play_type, EXCLUDED.play_type),
  dedupe_key = COALESCE(public.notification_play_type_archive.dedupe_key, EXCLUDED.dedupe_key);

UPDATE public.in_app_notifications n
SET
  payload = n.payload - 'play_type',
  dedupe_key = CASE
    WHEN COALESCE(n.dedupe_key, '') ~ '^play_sent:[0-9a-f-]{36}:(warmup|training|match|victory)$'
      THEN 'play_sent:' || split_part(n.dedupe_key, ':', 2) || ':' || n.id::text
    ELSE n.dedupe_key
  END
WHERE n.payload ? 'play_type'
   OR COALESCE(n.dedupe_key, '') ~ '^play_sent:[0-9a-f-]{36}:(warmup|training|match|victory)$';

-- ---------------------------------------------------------------------------
-- 4. Écritures futures : archiver puis retirer le type (REST, RPC, realtime)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_strip_play_type_from_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_type text;
  v_key text;
  v_actor text;
BEGIN
  v_type := NULLIF(NEW.payload->>'play_type', '');
  v_key := NEW.dedupe_key;
  IF v_type IS NOT NULL OR COALESCE(v_key, '') ~ '^play_sent:[0-9a-f-]{36}:(warmup|training|match|victory)$' THEN
    INSERT INTO public.notification_play_type_archive (notification_id, play_type, dedupe_key)
    VALUES (NEW.id, v_type, v_key)
    ON CONFLICT (notification_id) DO UPDATE
    SET
      play_type = COALESCE(public.notification_play_type_archive.play_type, EXCLUDED.play_type),
      dedupe_key = COALESCE(public.notification_play_type_archive.dedupe_key, EXCLUDED.dedupe_key);
  END IF;

  IF NEW.payload ? 'play_type' THEN
    NEW.payload := NEW.payload - 'play_type';
  END IF;

  IF COALESCE(NEW.dedupe_key, '') ~ '^play_sent:[0-9a-f-]{36}:(warmup|training|match|victory)$' THEN
    v_actor := split_part(NEW.dedupe_key, ':', 2);
    NEW.dedupe_key := 'play_sent:' || v_actor;
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.splove_strip_play_type_from_notification() IS
  'Avant écriture cloche : archive le type exact, le retire du payload et de dedupe_key.';

REVOKE ALL ON FUNCTION public.splove_strip_play_type_from_notification() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_strip_play_type_from_notification() FROM anon;
REVOKE ALL ON FUNCTION public.splove_strip_play_type_from_notification() FROM authenticated;

DROP TRIGGER IF EXISTS trg_splove_strip_play_type ON public.in_app_notifications;
CREATE TRIGGER trg_splove_strip_play_type
  BEFORE INSERT OR UPDATE ON public.in_app_notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.splove_strip_play_type_from_notification();

-- Un like classique ne doit pas doubler un Play premium si un ancien client
-- n'a plus le type et classe tout en new_like.
CREATE OR REPLACE FUNCTION public.splove_upsert_notification(
  p_user_id uuid,
  p_kind text,
  p_dedupe_key text DEFAULT NULL,
  p_payload jsonb DEFAULT '{}'::jsonb,
  p_exempt_daily_cap boolean DEFAULT true,
  p_event_at timestamptz DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor text;
BEGIN
  IF pg_trigger_depth() = 0
     AND auth.uid() IS NOT NULL
     AND p_user_id IS DISTINCT FROM auth.uid() THEN
    IF coalesce(p_payload->>'actor_id', '') IS DISTINCT FROM auth.uid()::text THEN
      RETURN;
    END IF;
  END IF;

  v_actor := coalesce(p_payload->>'actor_id', '');
  IF p_kind = 'new_like'
     AND v_actor ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND EXISTS (
       SELECT 1
       FROM public.likes l
       WHERE l.liked_id = p_user_id
         AND l.liker_id = v_actor::uuid
         AND lower(btrim(coalesce(l.play_type, ''))) IN ('warmup', 'training', 'match', 'victory')
     ) THEN
    RETURN;
  END IF;

  PERFORM public.splove_upsert_notification_internal(
    p_user_id, p_kind, p_dedupe_key, p_payload, p_exempt_daily_cap, p_event_at
  );
END;
$$;

COMMENT ON FUNCTION public.splove_upsert_notification(uuid, text, text, jsonb, boolean, timestamptz) IS
  'RPC client : upsert notification. Un new_like ne double pas un Play premium.';

REVOKE ALL ON FUNCTION public.splove_upsert_notification(uuid, text, text, jsonb, boolean, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.splove_upsert_notification(uuid, text, text, jsonb, boolean, timestamptz) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. SELECT colonne par colonne. Le GRANT de table est retiré, sinon il
--    réaccorde toutes les colonnes, y compris play_type.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_cols text;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'likes'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.likes;
  END IF;

  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
  INTO v_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'likes'
    AND column_name <> 'play_type';

  IF v_cols IS NULL OR v_cols = '' THEN
    RAISE EXCEPTION 'likes sans colonnes hors play_type';
  END IF;

  EXECUTE 'REVOKE SELECT ON TABLE public.likes FROM PUBLIC';
  EXECUTE 'REVOKE SELECT ON TABLE public.likes FROM anon';
  EXECUTE 'REVOKE SELECT ON TABLE public.likes FROM authenticated';
  EXECUTE format('GRANT SELECT (%s) ON TABLE public.likes TO authenticated', v_cols);

  IF has_column_privilege('authenticated', 'public.likes', 'play_type', 'SELECT') THEN
    RAISE EXCEPTION 'play_type encore lisible par authenticated';
  END IF;
  IF has_column_privilege('anon', 'public.likes', 'play_type', 'SELECT') THEN
    RAISE EXCEPTION 'play_type encore lisible par anon';
  END IF;
  IF NOT has_column_privilege('authenticated', 'public.likes', 'liker_id', 'SELECT') THEN
    RAISE EXCEPTION 'liker_id n''est plus lisible : Qui m''a liké serait cassé';
  END IF;
  IF NOT has_column_privilege('authenticated', 'public.likes', 'liked_id', 'SELECT') THEN
    RAISE EXCEPTION 'liked_id n''est plus lisible';
  END IF;
END;
$$;

COMMENT ON COLUMN public.likes.play_type IS
  'Type Play. SELECT retiré à anon/authenticated. Lecture client via splove_visible_play_types. Les fonctions SECURITY DEFINER conservent l''accès.';
