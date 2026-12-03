-- Coup franc : source explicite du message (coup_franc vs seconde chance post-pass).

ALTER TABLE public.second_chance_requests
  ADD COLUMN IF NOT EXISTS request_source text NOT NULL DEFAULT 'second_chance_pass';

ALTER TABLE public.second_chance_requests
  DROP CONSTRAINT IF EXISTS second_chance_requests_request_source_check;

ALTER TABLE public.second_chance_requests
  ADD CONSTRAINT second_chance_requests_request_source_check
  CHECK (request_source IN ('coup_franc', 'second_chance_pass'));

COMMENT ON COLUMN public.second_chance_requests.request_source IS
  'Origine : coup_franc (carte Discover) ou second_chance_pass (après pass).';

DROP VIEW IF EXISTS public.coup_franc_messages;
CREATE VIEW public.coup_franc_messages AS
SELECT
  id,
  sender_id,
  recipient_id,
  message,
  status,
  request_source,
  created_at,
  read_at,
  converted_to_match_at,
  result_match_id,
  result_conversation_id
FROM public.second_chance_requests
WHERE request_source = 'coup_franc';

COMMENT ON VIEW public.coup_franc_messages IS
  'Messages Coup franc — request_source = coup_franc uniquement.';

-- send_coup_franc : marquer explicitement la source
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
  v_feature_ok boolean := false;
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

  v_feature_ok := public.user_has_feature('second_chance_return');

  IF NOT v_feature_ok THEN
    SELECT COALESCE(p.second_chance_credits, 0)
    INTO v_credits
    FROM public.profiles p
    WHERE p.id = v_me
    FOR UPDATE;

    IF NOT FOUND OR v_credits < 1 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'no_credits', 'remainingCredits', COALESCE(v_credits, 0));
    END IF;
  ELSE
    SELECT COALESCE(p.second_chance_credits, 0)
    INTO v_credits
    FROM public.profiles p
    WHERE p.id = v_me;
  END IF;

  INSERT INTO public.second_chance_requests (sender_id, recipient_id, message, status, request_source)
  VALUES (v_me, p_recipient_id, v_trim, 'pending', 'coup_franc')
  RETURNING id INTO v_req_id;

  IF NOT v_feature_ok THEN
    UPDATE public.profiles
    SET second_chance_credits = GREATEST(COALESCE(second_chance_credits, 0) - 1, 0)
    WHERE id = v_me
      AND COALESCE(second_chance_credits, 0) >= 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'credit_deduct_failed';
    END IF;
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
      'request_id', v_req_id,
      'message_source', 'coup_franc'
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
    'message_source', 'coup_franc',
    'remainingCredits', CASE
      WHEN v_feature_ok THEN GREATEST(COALESCE(v_credits, 0), 1)
      ELSE GREATEST(COALESCE(v_credits, 0) - 1, 0)
    END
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

-- Seconde chance post-pass : source distincte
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

  SELECT EXISTS (
    SELECT 1
    FROM public.discover_swipe_events d
    WHERE d.viewer_id = v_me
      AND d.target_id = p_recipient_id
      AND d.action = 'pass'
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

REVOKE ALL ON FUNCTION public.send_coup_franc(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.send_coup_franc(uuid, text) TO authenticated;

COMMENT ON FUNCTION public.send_coup_franc(uuid, text) IS
  'Coup franc Discover : INSERT request_source=coup_franc puis débit crédit (transaction atomique).';
