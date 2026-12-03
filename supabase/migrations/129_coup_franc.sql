-- Coup franc — envoi d'un premier message avant match (carte Discover).
-- Réutilise second_chance_requests + profiles.second_chance_credits (alias coup_franc_credits côté app).

-- ---------------------------------------------------------------------------
-- 1) Colonnes complémentaires
-- ---------------------------------------------------------------------------
ALTER TABLE public.second_chance_requests
  ADD COLUMN IF NOT EXISTS read_at timestamptz,
  ADD COLUMN IF NOT EXISTS converted_to_match_at timestamptz;

COMMENT ON COLUMN public.second_chance_requests.read_at IS
  'Horodatage de lecture côté destinataire (Coup franc).';
COMMENT ON COLUMN public.second_chance_requests.converted_to_match_at IS
  'Horodatage de rattachement du Coup franc à une conversation match.';

-- Limite message : 300 caractères (Coup franc carte ; seconde chance post-pass conserve la même table)
ALTER TABLE public.second_chance_requests
  DROP CONSTRAINT IF EXISTS second_chance_message_len;

ALTER TABLE public.second_chance_requests
  ADD CONSTRAINT second_chance_message_len
  CHECK (char_length(message) >= 1 AND char_length(message) <= 300);

-- ---------------------------------------------------------------------------
-- 2) Vue alias (API métier Coup franc)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.coup_franc_messages AS
SELECT
  id,
  sender_id,
  recipient_id,
  message,
  status,
  created_at,
  read_at,
  converted_to_match_at,
  result_match_id,
  result_conversation_id
FROM public.second_chance_requests;

COMMENT ON VIEW public.coup_franc_messages IS
  'Alias Coup franc sur second_chance_requests — une ligne par couple expéditeur/destinataire.';

-- ---------------------------------------------------------------------------
-- 3) Validation message (300 car., multiligne autorisée, anti-lien)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.coup_franc_message_is_valid(p_message text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT
    length(trim(p_message)) BETWEEN 1 AND 300
    AND lower(p_message) !~* 'https?://'
    AND lower(p_message) !~* 'www\.';
$$;

CREATE OR REPLACE FUNCTION public.second_chance_message_is_valid(p_message text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT public.coup_franc_message_is_valid(p_message);
$$;

-- ---------------------------------------------------------------------------
-- 4) Crédits disponibles (profiles.second_chance_credits = coup_franc_credits)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.coup_franc_remaining_credits(p_user_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_user_id IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN 0
    ELSE COALESCE(
      (SELECT p.second_chance_credits FROM public.profiles p WHERE p.id = p_user_id),
      0
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.coup_franc_remaining_credits(uuid) FROM PUBLIC;
-- Appel interne via get_coup_franc_access (SECURITY DEFINER) ; pas d'exposition directe client.

-- ---------------------------------------------------------------------------
-- 5) Accès Coup franc (pré-vérification UI)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_coup_franc_access(p_recipient_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me uuid := auth.uid();
  v_credits integer := 0;
  v_row public.second_chance_requests%ROWTYPE;
  ua uuid;
  ub uuid;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object(
      'canSend', false,
      'remainingCredits', 0,
      'reason', 'not_authenticated'
    );
  END IF;

  IF p_recipient_id IS NULL OR p_recipient_id = v_me THEN
    RETURN jsonb_build_object(
      'canSend', false,
      'remainingCredits', public.coup_franc_remaining_credits(v_me),
      'reason', 'own_profile'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_me) THEN
    RETURN jsonb_build_object('canSend', false, 'remainingCredits', 0, 'reason', 'not_authenticated');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_recipient_id) THEN
    RETURN jsonb_build_object(
      'canSend', false,
      'remainingCredits', public.coup_franc_remaining_credits(v_me),
      'reason', 'invalid_recipient'
    );
  END IF;

  v_credits := public.coup_franc_remaining_credits(v_me);

  IF public.profile_pair_is_blocked(v_me, p_recipient_id) THEN
    RETURN jsonb_build_object(
      'canSend', false,
      'remainingCredits', v_credits,
      'reason', 'blocked'
    );
  END IF;

  ua := LEAST(v_me, p_recipient_id);
  ub := GREATEST(v_me, p_recipient_id);
  IF EXISTS (SELECT 1 FROM public.matches m WHERE m.user_a = ua AND m.user_b = ub) THEN
    RETURN jsonb_build_object(
      'canSend', false,
      'remainingCredits', v_credits,
      'reason', 'already_matched'
    );
  END IF;

  SELECT * INTO v_row
  FROM public.second_chance_requests
  WHERE sender_id = v_me AND recipient_id = p_recipient_id;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'canSend', false,
      'remainingCredits', v_credits,
      'reason', 'already_sent',
      'request_id', v_row.id,
      'status', v_row.status
    );
  END IF;

  IF v_credits < 1 THEN
    RETURN jsonb_build_object(
      'canSend', false,
      'remainingCredits', v_credits,
      'reason', 'no_credits'
    );
  END IF;

  RETURN jsonb_build_object(
    'canSend', true,
    'remainingCredits', v_credits,
    'reason', 'available'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_coup_franc_access(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_coup_franc_access(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6) Rattacher le Coup franc à une conversation (sans dupliquer)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_link_coup_franc_on_match(
  p_user_a uuid,
  p_user_b uuid,
  p_match_id uuid,
  p_conversation_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r public.second_chance_requests%ROWTYPE;
BEGIN
  IF p_match_id IS NULL OR p_conversation_id IS NULL THEN
    RETURN;
  END IF;

  SELECT * INTO r
  FROM public.second_chance_requests scr
  WHERE (
      (scr.sender_id = p_user_a AND scr.recipient_id = p_user_b)
      OR (scr.sender_id = p_user_b AND scr.recipient_id = p_user_a)
    )
    AND scr.status IN ('pending', 'accepted')
  ORDER BY scr.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF r.result_conversation_id IS NOT NULL THEN
    RETURN;
  END IF;

  UPDATE public.second_chance_requests
  SET
    status = 'accepted',
    updated_at = now(),
    responded_at = COALESCE(responded_at, now()),
    result_match_id = p_match_id,
    result_conversation_id = p_conversation_id,
    converted_to_match_at = COALESCE(converted_to_match_at, now())
  WHERE id = r.id;

  IF NOT EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE m.conversation_id = p_conversation_id
      AND m.message_type = 'coup_franc'
      AND m.metadata->>'coup_franc_request_id' = r.id::text
  ) THEN
    INSERT INTO public.messages (
      conversation_id,
      sender_id,
      body,
      message_type,
      metadata
    )
    VALUES (
      p_conversation_id,
      r.sender_id,
      r.message,
      'coup_franc',
      jsonb_build_object('coup_franc_request_id', r.id)
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.splove_link_coup_franc_on_match(uuid, uuid, uuid, uuid) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 7) Envoi atomique Coup franc (sans exiger un pass)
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
      NULL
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

COMMENT ON FUNCTION public.send_coup_franc(uuid, text) IS
  'Coup franc depuis carte Discover : vérifie blocage/match/crédit, insère puis débite 1 crédit.';

-- ---------------------------------------------------------------------------
-- 8) Acceptation seconde chance — rattacher le message au chat
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.respond_second_chance_request(p_request_id uuid, p_accept boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me uuid := auth.uid();
  r public.second_chance_requests%ROWTYPE;
  ua uuid;
  ub uuid;
  mid uuid;
  cid uuid;
  reciprocal boolean;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;
  IF p_request_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request');
  END IF;

  SELECT * INTO r
  FROM public.second_chance_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF r.recipient_id <> v_me THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF r.status = 'accepted' AND r.result_conversation_id IS NOT NULL THEN
    PERFORM public.splove_link_coup_franc_on_match(r.sender_id, r.recipient_id, r.result_match_id, r.result_conversation_id);
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'accepted',
      'match_id', r.result_match_id,
      'conversation_id', r.result_conversation_id
    );
  END IF;
  IF r.status = 'ignored' THEN
    IF p_accept THEN
      RETURN jsonb_build_object('ok', false, 'error', 'already_ignored');
    END IF;
    RETURN jsonb_build_object('ok', true, 'status', 'ignored');
  END IF;
  IF r.status <> 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_state', 'status', r.status);
  END IF;

  IF NOT p_accept THEN
    UPDATE public.second_chance_requests
    SET status = 'ignored', updated_at = now(), responded_at = now()
    WHERE id = p_request_id;
    RETURN jsonb_build_object('ok', true, 'status', 'ignored');
  END IF;

  ua := LEAST(r.sender_id, r.recipient_id);
  ub := GREATEST(r.sender_id, r.recipient_id);

  IF public.profile_pair_is_blocked(r.sender_id, r.recipient_id) THEN
    UPDATE public.second_chance_requests
    SET status = 'ignored', updated_at = now(), responded_at = now()
    WHERE id = p_request_id;
    RETURN jsonb_build_object('ok', false, 'error', 'blocked');
  END IF;

  SELECT m.id INTO mid
  FROM public.matches m
  WHERE m.user_a = ua AND m.user_b = ub
  LIMIT 1;

  IF mid IS NULL THEN
    INSERT INTO public.likes (liker_id, liked_id)
    VALUES (r.sender_id, r.recipient_id)
    ON CONFLICT (liker_id, liked_id) DO NOTHING;
    INSERT INTO public.likes (liker_id, liked_id)
    VALUES (r.recipient_id, r.sender_id)
    ON CONFLICT (liker_id, liked_id) DO NOTHING;

    SELECT EXISTS (
      SELECT 1 FROM public.likes WHERE liker_id = r.sender_id AND liked_id = r.recipient_id
    ) AND EXISTS (
      SELECT 1 FROM public.likes WHERE liker_id = r.recipient_id AND liked_id = r.sender_id
    )
    INTO reciprocal;
    IF NOT reciprocal THEN
      RETURN jsonb_build_object('ok', false, 'error', 'likes_incomplete');
    END IF;

    INSERT INTO public.matches (id, user_a, user_b, initiator_user)
    VALUES (gen_random_uuid(), ua, ub, r.recipient_id)
    ON CONFLICT (user_a, user_b) DO NOTHING;

    SELECT m2.id INTO mid
    FROM public.matches m2
    WHERE m2.user_a = ua AND m2.user_b = ub
    LIMIT 1;
  END IF;

  IF mid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'match_failed');
  END IF;

  SELECT c.id INTO cid
  FROM public.conversations c
  WHERE c.match_id = mid
  LIMIT 1;

  IF cid IS NULL THEN
    cid := gen_random_uuid();
    INSERT INTO public.conversations (id, match_id)
    VALUES (cid, mid);
  END IF;

  UPDATE public.second_chance_requests
  SET
    status = 'accepted',
    updated_at = now(),
    responded_at = now(),
    result_match_id = mid,
    result_conversation_id = cid,
    converted_to_match_at = COALESCE(converted_to_match_at, now())
  WHERE id = p_request_id;

  PERFORM public.splove_link_coup_franc_on_match(r.sender_id, r.recipient_id, mid, cid);

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'accepted',
    'match_id', mid,
    'conversation_id', cid
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 9) Like réciproque — rattacher Coup franc existant au match
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_like_and_get_result(
  p_liked_id uuid,
  p_play_type text DEFAULT NULL
)
RETURNS TABLE (
  like_created boolean,
  is_match boolean,
  match_id uuid,
  conversation_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me uuid := auth.uid();
  reciprocal boolean := false;
  ua uuid;
  ub uuid;
  mid uuid;
  cid uuid;
  me_profile_json jsonb;
  me_profile_completed boolean;
  me_is_active boolean;
  me_is_paused boolean;
  me_is_banned boolean;
  me_deleted_at text;
  v_play text;
  v_prev_play text;
  v_name text;
BEGIN
  IF me IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_liked_id IS NULL OR p_liked_id = me THEN
    RAISE EXCEPTION 'Invalid liked user';
  END IF;

  v_play := lower(trim(coalesce(p_play_type, 'classic')));
  IF v_play NOT IN ('classic', 'warmup', 'training', 'match', 'victory') THEN
    v_play := 'classic';
  END IF;

  SELECT to_jsonb(p)
  INTO me_profile_json
  FROM public.profiles p
  WHERE p.id = me;

  me_profile_completed := COALESCE((me_profile_json ->> 'profile_completed')::boolean, false);
  me_is_active := COALESCE((me_profile_json ->> 'is_active')::boolean, true);
  me_is_paused := COALESCE((me_profile_json ->> 'is_paused')::boolean, false);
  me_is_banned := COALESCE((me_profile_json ->> 'is_banned')::boolean, false);
  me_deleted_at := NULLIF(COALESCE(me_profile_json ->> 'deleted_at', ''), '');

  IF me_profile_json IS NULL
     OR me_profile_completed IS DISTINCT FROM true
     OR me_is_active IS DISTINCT FROM true
     OR me_is_paused IS DISTINCT FROM false
     OR me_is_banned IS DISTINCT FROM false
     OR me_deleted_at IS NOT NULL
  THEN
    RAISE EXCEPTION USING MESSAGE = 'PROFILE_NOT_ALLOWED', ERRCODE = 'P0001';
  END IF;

  SELECT l.play_type INTO v_prev_play
  FROM public.likes l
  WHERE l.liker_id = me AND l.liked_id = p_liked_id;

  IF v_play = 'classic' THEN
    INSERT INTO public.likes (liker_id, liked_id)
    VALUES (me, p_liked_id)
    ON CONFLICT (liker_id, liked_id) DO NOTHING;
  ELSE
    INSERT INTO public.likes (liker_id, liked_id, play_type)
    VALUES (me, p_liked_id, v_play)
    ON CONFLICT (liker_id, liked_id) DO UPDATE SET
      play_type = EXCLUDED.play_type
    WHERE public.likes.play_type IS DISTINCT FROM EXCLUDED.play_type;
  END IF;

  IF v_play IS DISTINCT FROM 'classic' AND (v_prev_play IS NULL OR v_prev_play IS DISTINCT FROM v_play) THEN
    SELECT EXISTS (
      SELECT 1 FROM public.likes WHERE liker_id = p_liked_id AND liked_id = me
    ) INTO reciprocal;

    IF NOT reciprocal THEN
      v_name := public.splove_profile_first_name(me);
      PERFORM public.splove_upsert_notification(
        p_liked_id,
        'play_sent',
        'play_sent:' || me::text || ':' || v_play,
        jsonb_build_object(
          'route', '/likes-you',
          'actor_id', me,
          'actor_name', v_name,
          'play_type', v_play
        ),
        true
      );
      IF EXISTS (
        SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'splove_dispatch_push_notification'
      ) THEN
        PERFORM public.splove_dispatch_push_notification(
          p_liked_id, 'play_sent', '/likes-you', NULL, me, v_play, NULL
        );
      END IF;
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.likes WHERE liker_id = p_liked_id AND liked_id = me
  ) INTO reciprocal;

  IF NOT reciprocal THEN
    RETURN QUERY SELECT true, false, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;

  ua := LEAST(me, p_liked_id);
  ub := GREATEST(me, p_liked_id);

  INSERT INTO public.matches (id, user_a, user_b, initiator_user, status, expires_at)
  VALUES (gen_random_uuid(), ua, ub, me, 'active', NOW() + INTERVAL '48 hours')
  ON CONFLICT (user_a, user_b) DO NOTHING;

  SELECT m.id INTO mid
  FROM public.matches m
  WHERE m.user_a = ua AND m.user_b = ub
  LIMIT 1;

  IF mid IS NULL THEN
    RETURN QUERY SELECT true, false, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;

  SELECT c.id INTO cid
  FROM public.conversations c
  WHERE c.match_id = mid
  LIMIT 1;

  IF cid IS NULL THEN
    cid := gen_random_uuid();
    INSERT INTO public.conversations (id, match_id)
    VALUES (cid, mid);
  END IF;

  PERFORM public.splove_link_coup_franc_on_match(ua, ub, mid, cid);

  RETURN QUERY SELECT true, true, mid, cid;
END;
$$;

COMMENT ON FUNCTION public.create_like_and_get_result(uuid, text) IS
  'Like RPC avec SPLove Play ; rattache Coup franc au match si présent.';

GRANT EXECUTE ON FUNCTION public.create_like_and_get_result(uuid, text) TO authenticated;
