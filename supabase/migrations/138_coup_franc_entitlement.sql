-- Coup franc : aligner l'accès sur second_chance_return (SPLove+ / entitlements)
-- en plus des crédits profiles.second_chance_credits.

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
  v_feature_ok boolean := false;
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
  v_feature_ok := public.user_has_feature('second_chance_return');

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

  IF v_credits < 1 AND NOT v_feature_ok THEN
    RETURN jsonb_build_object(
      'canSend', false,
      'remainingCredits', v_credits,
      'reason', 'no_credits'
    );
  END IF;

  RETURN jsonb_build_object(
    'canSend', true,
    'remainingCredits', CASE WHEN v_feature_ok THEN GREATEST(v_credits, 1) ELSE v_credits END,
    'reason', 'available'
  );
END;
$$;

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

  INSERT INTO public.second_chance_requests (sender_id, recipient_id, message, status)
  VALUES (v_me, p_recipient_id, v_trim, 'pending')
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

REVOKE ALL ON FUNCTION public.get_coup_franc_access(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_coup_franc_access(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.send_coup_franc(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.send_coup_franc(uuid, text) TO authenticated;
