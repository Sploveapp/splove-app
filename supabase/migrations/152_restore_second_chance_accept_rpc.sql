-- Restaure les RPC seconde chance / acceptation Coup franc absentes en prod.
-- Ne modifie pas send_coup_franc, get_coup_franc_access, user_has_feature, abonnements, swipes.
-- Corrige l'ordre respond → splove_link (message Coup franc injecté avant result_conversation_id).

-- ---------------------------------------------------------------------------
-- 1) Validation message (wrapper — dépend de coup_franc_message_is_valid, déjà en prod)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.second_chance_message_is_valid(p_message text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT public.coup_franc_message_is_valid(p_message);
$$;

COMMENT ON FUNCTION public.second_chance_message_is_valid(text) IS
  'Alias Coup franc (129) — validation message seconde chance / Coup franc.';

REVOKE ALL ON FUNCTION public.second_chance_message_is_valid(text) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 2) Rattacher le Coup franc à une conversation (interne, pas d''exposition client)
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

  -- Ne pas sortir uniquement parce que result_conversation_id est déjà renseigné :
  -- l''insert message ci-dessous est idempotent (NOT EXISTS).
  IF EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE m.conversation_id = p_conversation_id
      AND m.message_type = 'coup_franc'
      AND m.metadata->>'coup_franc_request_id' = r.id::text
  ) THEN
    RETURN;
  END IF;

  UPDATE public.second_chance_requests
  SET
    status = 'accepted',
    updated_at = now(),
    responded_at = COALESCE(responded_at, now()),
    result_match_id = p_match_id,
    result_conversation_id = p_conversation_id
  WHERE id = r.id;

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
END;
$$;

REVOKE ALL ON FUNCTION public.splove_link_coup_franc_on_match(uuid, uuid, uuid, uuid) FROM PUBLIC;

COMMENT ON FUNCTION public.splove_link_coup_franc_on_match(uuid, uuid, uuid, uuid) IS
  'Interne : rattache second_chance_requests au match et insère le message coup_franc (idempotent).';

-- ---------------------------------------------------------------------------
-- 3) Accepter / ignorer une demande (Coup franc + seconde chance post-pass)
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

  -- Ordre corrigé : lier / insérer le message AVANT de renseigner result_conversation_id
  -- sur la ligne verrouillée (évite le early-return inopérant de splove_link).
  PERFORM public.splove_link_coup_franc_on_match(r.sender_id, r.recipient_id, mid, cid);

  UPDATE public.second_chance_requests
  SET
    status = 'accepted',
    updated_at = now(),
    responded_at = now(),
    result_match_id = mid,
    result_conversation_id = cid
  WHERE id = p_request_id;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'accepted',
    'match_id', mid,
    'conversation_id', cid
  );
END;
$$;

REVOKE ALL ON FUNCTION public.respond_second_chance_request(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.respond_second_chance_request(uuid, boolean) TO authenticated;

COMMENT ON FUNCTION public.respond_second_chance_request(uuid, boolean) IS
  'Destinataire : accepte (match+conversation, initiator=destinataire) ou ignore. Coup franc lié au chat.';

-- ---------------------------------------------------------------------------
-- 4) Créer une demande seconde chance post-pass (139 — request_source explicite)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_second_chance_request(p_recipient_id uuid, p_message text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me uuid := auth.uid();
  v_trim text;
  v_feature_ok boolean;
  v_credits integer;
  v_req_id uuid;
  v_row public.second_chance_requests%ROWTYPE;
  ua uuid;
  ub uuid;
  v_pass boolean;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;
  IF p_recipient_id IS NULL OR p_recipient_id = v_me THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_recipient');
  END IF;
  IF public.profile_pair_is_blocked(v_me, p_recipient_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'blocked');
  END IF;

  v_trim := trim(p_message);
  IF NOT public.second_chance_message_is_valid(v_trim) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_message');
  END IF;

  -- Prod : pass enregistré via RPC pass_profile → public.profile_passes (pas discover_swipe_events).
  SELECT EXISTS (
    SELECT 1
    FROM public.profile_passes pp
    WHERE pp.user_id = v_me
      AND pp.passed_profile_id = p_recipient_id
  )
  INTO v_pass;
  IF NOT v_pass THEN
    RETURN jsonb_build_object('ok', false, 'error', 'pass_swipe_required');
  END IF;

  ua := LEAST(v_me, p_recipient_id);
  ub := GREATEST(v_me, p_recipient_id);
  IF EXISTS (SELECT 1 FROM public.matches m WHERE m.user_a = ua AND m.user_b = ub) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_matched');
  END IF;

  SELECT * INTO v_row
  FROM public.second_chance_requests
  WHERE sender_id = v_me AND recipient_id = p_recipient_id;

  IF FOUND THEN
    IF v_row.status = 'pending' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'already_pending', 'request_id', v_row.id);
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'already_used', 'status', v_row.status);
  END IF;

  v_feature_ok := public.user_has_feature('second_chance_return');
  IF NOT v_feature_ok THEN
    SELECT COALESCE(p.second_chance_credits, 0) INTO v_credits
    FROM public.profiles p
    WHERE p.id = v_me
    FOR UPDATE;
    IF NOT FOUND OR v_credits < 1 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'no_credit');
    END IF;
    UPDATE public.profiles
    SET second_chance_credits = GREATEST(COALESCE(second_chance_credits, 0) - 1, 0)
    WHERE id = v_me
      AND COALESCE(second_chance_credits, 0) >= 1;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'no_credit');
    END IF;
  END IF;

  INSERT INTO public.second_chance_requests (sender_id, recipient_id, message, status, request_source)
  VALUES (v_me, p_recipient_id, v_trim, 'pending', 'second_chance_pass')
  RETURNING id INTO v_req_id;

  RETURN jsonb_build_object('ok', true, 'request_id', v_req_id, 'message_source', 'second_chance_pass');
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_exists');
END;
$$;

REVOKE ALL ON FUNCTION public.create_second_chance_request(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_second_chance_request(uuid, text) TO authenticated;

COMMENT ON FUNCTION public.create_second_chance_request(uuid, text) IS
  'Seconde chance post-pass : vérifie profile_passes, user_has_feature(second_chance_return) ou crédit profil ; request_source=second_chance_pass.';
