BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
CREATE TEMP TABLE notifications_avant AS
SELECT
  count(*) AS total,
  count(*) FILTER (WHERE NOT read) AS non_lues
FROM public.in_app_notifications;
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

REVOKE EXECUTE ON FUNCTION
public.splove_upsert_notification(uuid,text,text,jsonb,boolean,timestamptz)
FROM anon;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.in_app_notifications
    WHERE payload ? 'play_type'
      OR COALESCE(dedupe_key, '') ~
         '^play_sent:[0-9a-f-]{36}:(warmup|training|match|victory)$'
  ) THEN
    RAISE EXCEPTION 'PLAY_NOTIFICATION_PRIVACY_FAILED';
  END IF;

  IF (SELECT count(*) FROM public.in_app_notifications)
      <> (SELECT total FROM notifications_avant)
  OR (SELECT count(*) FROM public.in_app_notifications WHERE NOT read)
      <> (SELECT non_lues FROM notifications_avant)
  THEN
    RAISE EXCEPTION 'NOTIFICATION_COUNT_CHANGED';
  END IF;
END $$;

COMMIT;
