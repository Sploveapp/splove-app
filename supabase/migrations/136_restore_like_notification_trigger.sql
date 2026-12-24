-- Réparation : notifications Like (new_like) non créées en production.
-- Cause : trigger tr_splove_notify_new_like absent sur public.likes ;
-- splove_upsert_notification_internal + RPC 6 params (128) jamais appliqués
-- → le backfill client (syncBellNotifications) échouait aussi (p_event_at introuvable).

-- ---------------------------------------------------------------------------
-- 1. Helpers requis par le trigger (107 / 128)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_notification_actor_payload(p_actor_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'actor_id', p_actor_id,
    'actor_name', public.splove_profile_first_name(p_actor_id),
    'actor_avatar', COALESCE(
      NULLIF(TRIM(p.main_photo_url), ''),
      NULLIF(TRIM(p.portrait_url), ''),
      NULLIF(TRIM(p.avatar_url), ''),
      ''
    )
  )
  FROM public.profiles p
  WHERE p.id = p_actor_id
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.splove_notification_actor_payload(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.splove_upsert_notification_internal(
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
  v_sent int := 0;
  v_kind text := btrim(coalesce(p_kind, ''));
  v_event_at timestamptz := COALESCE(p_event_at, timezone('utc', now()));
BEGIN
  IF p_user_id IS NULL OR v_kind = '' THEN
    RETURN;
  END IF;

  IF NOT COALESCE(p_exempt_daily_cap, true) THEN
    SELECT COUNT(*)::int INTO v_sent
    FROM public.in_app_notifications n
    WHERE n.user_id = p_user_id
      AND COALESCE(n.exempt_daily_cap, false) = false
      AND (n.created_at AT TIME ZONE 'UTC')::date = (timezone('utc', now()))::date;

    IF v_sent >= 1 THEN
      RETURN;
    END IF;
  END IF;

  IF p_dedupe_key IS NOT NULL AND btrim(p_dedupe_key) <> '' THEN
    INSERT INTO public.in_app_notifications (
      user_id, kind, title, message, read, exempt_daily_cap, payload, dedupe_key, created_at
    )
    VALUES (
      p_user_id,
      v_kind,
      '',
      '',
      false,
      COALESCE(p_exempt_daily_cap, true),
      COALESCE(p_payload, '{}'::jsonb),
      btrim(p_dedupe_key),
      v_event_at
    )
    ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL
    DO UPDATE SET
      kind = EXCLUDED.kind,
      payload = in_app_notifications.payload || EXCLUDED.payload,
      read = in_app_notifications.read,
      created_at = in_app_notifications.created_at;
    RETURN;
  END IF;

  INSERT INTO public.in_app_notifications (
    user_id, kind, title, message, read, exempt_daily_cap, payload, dedupe_key, created_at
  )
  VALUES (
    p_user_id,
    v_kind,
    '',
    '',
    false,
    COALESCE(p_exempt_daily_cap, true),
    COALESCE(p_payload, '{}'::jsonb),
    NULL,
    v_event_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.splove_upsert_notification_internal(uuid, text, text, jsonb, boolean, timestamptz) FROM PUBLIC;

DROP FUNCTION IF EXISTS public.splove_upsert_notification(uuid, text, text, jsonb, boolean);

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
BEGIN
  IF pg_trigger_depth() = 0
     AND auth.uid() IS NOT NULL
     AND p_user_id IS DISTINCT FROM auth.uid() THEN
    IF coalesce(p_payload->>'actor_id', '') IS DISTINCT FROM auth.uid()::text THEN
      RETURN;
    END IF;
  END IF;

  PERFORM public.splove_upsert_notification_internal(
    p_user_id, p_kind, p_dedupe_key, p_payload, p_exempt_daily_cap, p_event_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.splove_upsert_notification(uuid, text, text, jsonb, boolean, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.splove_upsert_notification(uuid, text, text, jsonb, boolean, timestamptz) TO authenticated;

COMMENT ON FUNCTION public.splove_upsert_notification(uuid, text, text, jsonb, boolean, timestamptz) IS
  'RPC client : upsert notification in-app. Conflit : conserve read et created_at.';

-- ---------------------------------------------------------------------------
-- 2. Trigger Like → notification in-app (+ push si dispatch dispo)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tr_splove_notify_new_like()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_from uuid;
  v_to uuid;
  v_reciprocal boolean := false;
  v_actor jsonb;
BEGIN
  IF TG_TABLE_NAME = 'likes' THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'likes' AND column_name = 'from_user'
    ) THEN
      v_from := NEW.from_user;
      v_to := NEW.to_user;
      SELECT EXISTS (
        SELECT 1 FROM public.likes l
        WHERE l.from_user = v_to AND l.to_user = v_from
      ) INTO v_reciprocal;
    ELSE
      v_from := NEW.liker_id;
      v_to := NEW.liked_id;
      SELECT EXISTS (
        SELECT 1 FROM public.likes l
        WHERE l.liker_id = v_to AND l.liked_id = v_from
      ) INTO v_reciprocal;
    END IF;
  ELSE
    RETURN NEW;
  END IF;

  IF v_to IS NULL OR v_from IS NULL OR v_reciprocal THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'likes' AND column_name = 'play_type'
  ) AND NEW.play_type IS NOT NULL THEN
    RETURN NEW;
  END IF;

  v_actor := public.splove_notification_actor_payload(v_from);

  PERFORM public.splove_upsert_notification_internal(
    v_to,
    'new_like',
    'new_like:' || v_from::text || ':' || NEW.id::text,
    v_actor || jsonb_build_object('route', '/likes-you'),
    true,
    NEW.created_at
  );

  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'splove_dispatch_push_notification'
  ) THEN
    PERFORM public.splove_dispatch_push_notification(
      v_to, 'like', '/likes-you', NULL, v_from, NULL, NULL
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_splove_notify_new_like ON public.likes;
CREATE TRIGGER tr_splove_notify_new_like
  AFTER INSERT ON public.likes
  FOR EACH ROW
  EXECUTE FUNCTION public.tr_splove_notify_new_like();

COMMENT ON FUNCTION public.tr_splove_notify_new_like() IS
  'Notification in-app new_like pour le profil liké (hors like réciproque et Play).';

-- ---------------------------------------------------------------------------
-- 3. Realtime cloche (badge sans redémarrage)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'in_app_notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.in_app_notifications;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Backfill : likes classiques sans notification correspondante
-- ---------------------------------------------------------------------------
INSERT INTO public.in_app_notifications (
  user_id, kind, title, message, read, exempt_daily_cap, payload, dedupe_key, created_at
)
SELECT
  l.liked_id,
  'new_like',
  '',
  '',
  false,
  true,
  COALESCE(
    public.splove_notification_actor_payload(l.liker_id),
    jsonb_build_object(
      'actor_id', l.liker_id,
      'actor_name', public.splove_profile_first_name(l.liker_id),
      'actor_avatar', ''
    )
  ) || jsonb_build_object('route', '/likes-you'),
  'new_like:' || l.liker_id::text || ':' || l.id::text,
  l.created_at
FROM public.likes l
WHERE (l.play_type IS NULL OR btrim(l.play_type) = '' OR lower(l.play_type) = 'classic')
  AND l.liked_id IS NOT NULL
  AND l.liker_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = l.liked_id)
  AND NOT EXISTS (
    SELECT 1
    FROM public.likes r
    WHERE r.liker_id = l.liked_id
      AND r.liked_id = l.liker_id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.in_app_notifications n
    WHERE n.user_id = l.liked_id
      AND n.dedupe_key = 'new_like:' || l.liker_id::text || ':' || l.id::text
  )
ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
