-- Déploiement infrastructure push iOS/Android (113 + 117 + 127) absente en production.
-- Canaux push séparés des notifications in-app : triggers push-only (match/message) ou
-- appel complémentaire (like déjà couvert par 136, coup_franc via RPC).

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- ---------------------------------------------------------------------------
-- device_tokens : présence + environnement push
-- ---------------------------------------------------------------------------
ALTER TABLE public.device_tokens
  ADD COLUMN IF NOT EXISTS active_route text,
  ADD COLUMN IF NOT EXISTS active_conversation_id uuid,
  ADD COLUMN IF NOT EXISTS presence_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS push_environment text;

UPDATE public.device_tokens
SET push_environment = 'production'
WHERE push_environment IS NULL OR btrim(push_environment) = '';

ALTER TABLE public.device_tokens
  ALTER COLUMN push_environment SET DEFAULT 'production';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'device_tokens'
      AND column_name = 'push_environment' AND is_nullable = 'YES'
  ) THEN
    ALTER TABLE public.device_tokens ALTER COLUMN push_environment SET NOT NULL;
  END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

ALTER TABLE public.device_tokens
  DROP CONSTRAINT IF EXISTS device_tokens_push_environment_check;
ALTER TABLE public.device_tokens
  ADD CONSTRAINT device_tokens_push_environment_check
  CHECK (push_environment IN ('development', 'staging', 'production'));

ALTER TABLE public.device_tokens
  DROP CONSTRAINT IF EXISTS device_tokens_user_platform_unique;
ALTER TABLE public.device_tokens
  DROP CONSTRAINT IF EXISTS device_tokens_user_platform_env_unique;
ALTER TABLE public.device_tokens
  ADD CONSTRAINT device_tokens_user_platform_env_unique
  UNIQUE (user_id, platform, push_environment);

-- ---------------------------------------------------------------------------
-- push_webhook_settings + audit
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.push_webhook_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  functions_base_url text NOT NULL DEFAULT '',
  webhook_secret text NOT NULL DEFAULT '',
  push_environment text NOT NULL DEFAULT 'production'
    CHECK (push_environment IN ('development', 'staging', 'production'))
);

ALTER TABLE public.push_webhook_settings
  ADD COLUMN IF NOT EXISTS push_environment text;

UPDATE public.push_webhook_settings
SET push_environment = 'production'
WHERE push_environment IS NULL OR btrim(push_environment) = '';

INSERT INTO public.push_webhook_settings (id, functions_base_url, webhook_secret, push_environment)
VALUES (1, '', '', 'production')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.push_webhook_settings ENABLE ROW LEVEL SECURITY;

-- URL projet (secret à renseigner manuellement = PUSH_WEBHOOK_SECRET Edge Function).
UPDATE public.push_webhook_settings
SET
  functions_base_url = 'https://qkcmtnhkfhxnfsbybugf.supabase.co',
  push_environment = COALESCE(NULLIF(btrim(push_environment), ''), 'production')
WHERE id = 1
  AND (functions_base_url IS NULL OR btrim(functions_base_url) = '');

CREATE TABLE IF NOT EXISTS public.push_send_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  push_environment text NOT NULL,
  trigger_source text NOT NULL DEFAULT 'edge_function',
  kind text,
  title text,
  body text,
  route text,
  recipient_user_id uuid,
  recipient_count int NOT NULL DEFAULT 0,
  sent_count int NOT NULL DEFAULT 0,
  skipped_count int NOT NULL DEFAULT 0,
  admin_user_id uuid,
  payload jsonb,
  errors jsonb
);

CREATE INDEX IF NOT EXISTS idx_push_send_audit_log_created_at
  ON public.push_send_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_push_send_audit_log_recipient
  ON public.push_send_audit_log (recipient_user_id, created_at DESC);

ALTER TABLE public.push_send_audit_log ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Badge icône (Edge Function — ne modifie pas la cloche in-app)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_icon_badge_count(p_user_id uuid)
RETURNS int
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bell int := 0;
  v_inbox int := 0;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN 0;
  END IF;

  IF to_regclass('public.in_app_notifications') IS NOT NULL THEN
    SELECT count(*)::int
    INTO v_bell
    FROM public.in_app_notifications n
    WHERE n.user_id = p_user_id
      AND n.read IS NOT TRUE
      AND n.kind IN (
        'new_like', 'play_sent', 'new_match', 'new_message', 'coup_franc_received',
        'activity_proposed', 'activity_accepted', 'activity_counter', 'meetup_confirmed'
      );
  END IF;

  IF to_regclass('public.messages') IS NOT NULL
     AND to_regclass('public.conversations') IS NOT NULL
     AND to_regclass('public.matches') IS NOT NULL THEN
    SELECT count(DISTINCT m.conversation_id)::int
    INTO v_inbox
    FROM public.messages m
    INNER JOIN public.conversations c ON c.id = m.conversation_id
    INNER JOIN public.matches mt ON mt.id = c.match_id
    WHERE (mt.user_a = p_user_id OR mt.user_b = p_user_id)
      AND m.sender_id IS DISTINCT FROM p_user_id
      AND m.read_at IS NULL;
  END IF;

  RETURN coalesce(v_bell, 0) + coalesce(v_inbox, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.splove_icon_badge_count(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.splove_icon_badge_count(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- Dispatch → Edge Function send-push-notification
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.splove_dispatch_push_notification(uuid, text, text, uuid);
DROP FUNCTION IF EXISTS public.splove_dispatch_push_notification(uuid, text, text, uuid, uuid, text, uuid);

CREATE OR REPLACE FUNCTION public.splove_dispatch_push_notification(
  p_recipient_user_id uuid,
  p_kind text,
  p_route text,
  p_conversation_id uuid DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL,
  p_play_type text DEFAULT NULL,
  p_proposal_id uuid DEFAULT NULL,
  p_message_preview text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_base_url text;
  v_secret text;
  v_push_env text;
  v_body jsonb;
  v_preview text;
BEGIN
  IF p_recipient_user_id IS NULL OR btrim(coalesce(p_kind, '')) = '' OR btrim(coalesce(p_route, '')) = '' THEN
    RETURN;
  END IF;

  SELECT s.functions_base_url, s.webhook_secret, s.push_environment
  INTO v_base_url, v_secret, v_push_env
  FROM public.push_webhook_settings s
  WHERE s.id = 1;

  IF v_base_url IS NULL OR btrim(v_base_url) = '' OR v_secret IS NULL OR btrim(v_secret) = '' THEN
    RAISE LOG '[splove_dispatch_push_notification] skipped: webhook not configured kind=% recipient=%',
      p_kind, p_recipient_user_id;
    RETURN;
  END IF;

  IF v_push_env IS NULL OR btrim(v_push_env) = '' THEN
    v_push_env := 'production';
  END IF;

  v_body := jsonb_build_object(
    'recipientUserId', p_recipient_user_id,
    'kind', btrim(p_kind),
    'route', btrim(p_route),
    'conversationId', p_conversation_id,
    'pushEnvironment', v_push_env,
    'triggerSource', 'sql_trigger'
  );

  IF p_actor_id IS NOT NULL THEN
    v_body := v_body || jsonb_build_object('actorId', p_actor_id, 'profileId', p_actor_id);
  END IF;
  IF p_play_type IS NOT NULL AND btrim(p_play_type) <> '' THEN
    v_body := v_body || jsonb_build_object('playType', btrim(p_play_type));
  END IF;
  IF p_proposal_id IS NOT NULL THEN
    v_body := v_body || jsonb_build_object('proposalId', p_proposal_id);
  END IF;

  v_preview := NULLIF(left(trim(coalesce(p_message_preview, '')), 120), '');
  IF v_preview IS NOT NULL THEN
    v_body := v_body || jsonb_build_object('messagePreview', v_preview);
  END IF;

  PERFORM net.http_post(
    url := rtrim(v_base_url, '/') || '/functions/v1/send-push-notification',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Splove-Push-Secret', v_secret
    ),
    body := v_body
  );
EXCEPTION
  WHEN OTHERS THEN
    RAISE LOG '[splove_dispatch_push_notification] kind=% recipient=% err=%',
      p_kind, p_recipient_user_id, SQLERRM;
END;
$$;

REVOKE ALL ON FUNCTION public.splove_dispatch_push_notification(uuid, text, text, uuid, uuid, text, uuid, text) FROM PUBLIC;

COMMENT ON FUNCTION public.splove_dispatch_push_notification(uuid, text, text, uuid, uuid, text, uuid, text) IS
  'Enqueue push natif via Edge Function (complément des notifications in-app).';

-- ---------------------------------------------------------------------------
-- Match → push only (in-app inchangé : tr_splove_notify_new_match existant)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tr_splove_push_new_match()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cid uuid;
  v_peer uuid;
  v_actor uuid;
  v_route text;
BEGIN
  SELECT c.id INTO v_cid
  FROM public.conversations c
  WHERE c.match_id = NEW.id
  ORDER BY c.created_at ASC NULLS LAST
  LIMIT 1;

  v_route := CASE
    WHEN v_cid IS NOT NULL THEN '/match/' || v_cid::text
    ELSE '/messages'
  END;

  FOR v_peer IN SELECT unnest(ARRAY[NEW.user_a, NEW.user_b]) LOOP
    IF v_peer IS NULL THEN
      CONTINUE;
    END IF;
    v_actor := CASE WHEN v_peer = NEW.user_a THEN NEW.user_b ELSE NEW.user_a END;
    PERFORM public.splove_dispatch_push_notification(
      v_peer, 'match', v_route, v_cid, v_actor, NULL, NULL, NULL
    );
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_splove_push_new_match ON public.matches;
CREATE TRIGGER tr_splove_push_new_match
  AFTER INSERT ON public.matches
  FOR EACH ROW
  EXECUTE FUNCTION public.tr_splove_push_new_match();

-- ---------------------------------------------------------------------------
-- Message chat → push only (in-app : tr_splove_notify_new_message / 131)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tr_splove_push_new_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_peer uuid;
  v_mt text;
  v_route text;
  v_preview text;
BEGIN
  IF to_regclass('public.messages') IS NULL THEN
    RETURN NEW;
  END IF;

  v_mt := lower(coalesce(NEW.message_type, 'text'));
  IF v_mt IN ('activity_proposal', 'activity_proposal_response') THEN
    RETURN NEW;
  END IF;

  v_peer := public.splove_conversation_peer(NEW.conversation_id, NEW.sender_id);
  IF v_peer IS NULL OR v_peer = NEW.sender_id THEN
    RETURN NEW;
  END IF;

  v_route := '/chat/' || NEW.conversation_id::text;
  v_preview := CASE
    WHEN v_mt IN ('text', '') OR NEW.message_type IS NULL THEN NULLIF(left(trim(coalesce(NEW.body, '')), 120), '')
    ELSE NULL
  END;

  PERFORM public.splove_dispatch_push_notification(
    v_peer, 'message', v_route, NEW.conversation_id, NEW.sender_id, NULL, NULL, v_preview
  );

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.messages') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS tr_splove_push_new_message ON public.messages;
    CREATE TRIGGER tr_splove_push_new_message
      AFTER INSERT ON public.messages
      FOR EACH ROW
      EXECUTE FUNCTION public.tr_splove_push_new_message();
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Coup franc : push avec aperçu du message (in-app inchangé)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.send_coup_franc(p_recipient_id uuid, p_message text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me uuid := auth.uid();
  v_trim text;
  v_credits integer;
  v_req_id uuid;
  v_name text;
  ua uuid;
  ub uuid;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;

  IF p_recipient_id IS NULL OR p_recipient_id = v_me THEN
    RETURN jsonb_build_object('ok', false, 'error', 'own_profile');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_me) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_recipient_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_recipient');
  END IF;

  IF public.profile_pair_is_blocked(v_me, p_recipient_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'blocked');
  END IF;

  v_trim := trim(p_message);
  IF NOT public.coup_franc_message_is_valid(v_trim) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_message');
  END IF;

  ua := LEAST(v_me, p_recipient_id);
  ub := GREATEST(v_me, p_recipient_id);
  IF EXISTS (SELECT 1 FROM public.matches m WHERE m.user_a = ua AND m.user_b = ub) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_matched');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.second_chance_requests scr
    WHERE scr.sender_id = v_me AND scr.recipient_id = p_recipient_id
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_sent');
  END IF;

  SELECT COALESCE(p.second_chance_credits, 0)
  INTO v_credits
  FROM public.profiles p
  WHERE p.id = v_me
  FOR UPDATE;

  IF NOT FOUND OR v_credits < 1 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_credits', 'remainingCredits', COALESCE(v_credits, 0));
  END IF;

  INSERT INTO public.second_chance_requests (sender_id, recipient_id, message, status)
  VALUES (v_me, p_recipient_id, v_trim, 'pending')
  RETURNING id INTO v_req_id;

  UPDATE public.profiles
  SET second_chance_credits = GREATEST(COALESCE(second_chance_credits, 0) - 1, 0)
  WHERE id = v_me
    AND COALESCE(second_chance_credits, 0) >= 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'credit_deduct_failed';
  END IF;

  v_name := public.splove_profile_first_name(v_me);

  PERFORM public.splove_upsert_notification(
    p_recipient_id,
    'coup_franc_received'::text,
    ('coup_franc_received:' || v_me::text)::text,
    jsonb_build_object(
      'route', '/second-chances',
      'actor_id', v_me,
      'actor_name', v_name,
      'request_id', v_req_id
    ),
    true,
    NULL::timestamptz
  );

  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'splove_dispatch_push_notification'
  ) THEN
    PERFORM public.splove_dispatch_push_notification(
      p_recipient_id,
      'coup_franc',
      '/second-chances',
      NULL,
      v_me,
      NULL,
      NULL,
      left(v_trim, 120)
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'request_id', v_req_id,
    'remainingCredits', GREATEST(v_credits - 1, 0)
  );
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_sent');
  WHEN OTHERS THEN
    IF SQLERRM = 'credit_deduct_failed' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'no_credits');
    END IF;
    RAISE;
END;
$$;

REVOKE ALL ON FUNCTION public.send_coup_franc(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.send_coup_franc(uuid, text) TO authenticated;
