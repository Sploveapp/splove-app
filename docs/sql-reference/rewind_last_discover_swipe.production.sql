-- SPLove : reference production du 23/12/2026.
-- Documentation uniquement. Ne pas executer.
-- Compatibilite avec les migrations locales non validee.

CREATE OR REPLACE FUNCTION public.rewind_last_discover_swipe()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me uuid := auth.uid();
  v_pass_id uuid;
  v_target uuid;
  v_has_undo boolean;
  v_credits integer;
  v_use_credit boolean := false;
  v_deleted integer;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'auth');
  END IF;

  SELECT pp.id, pp.passed_profile_id
  INTO v_pass_id, v_target
  FROM public.profile_passes pp
  WHERE pp.user_id = v_me
  ORDER BY pp.created_at DESC, pp.id DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_swipe');
  END IF;

  v_has_undo := public.user_has_feature('undo_swipe_return');

  IF NOT v_has_undo THEN
    SELECT COALESCE(p.undo_swipe_credits, 0)
    INTO v_credits
    FROM public.profiles p
    WHERE p.id = v_me
    FOR UPDATE;

    IF NOT FOUND OR v_credits < 1 THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'no_undo_credits',
        'undo_credits', COALESCE(v_credits, 0)
      );
    END IF;

    UPDATE public.profiles
    SET undo_swipe_credits = GREATEST(COALESCE(undo_swipe_credits, 0) - 1, 0)
    WHERE id = v_me
      AND COALESCE(undo_swipe_credits, 0) >= 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'no_undo_credits', 'undo_credits', 0);
    END IF;

    v_use_credit := true;
  END IF;

  DELETE FROM public.profile_passes
  WHERE id = v_pass_id
    AND user_id = v_me;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted <> 1 THEN
    RAISE EXCEPTION 'rewind_pass_missing';
  END IF;

  DELETE FROM public.swipe_history s
  WHERE s.user_id = v_me
    AND s.target_user_id = v_target
    AND lower(btrim(COALESCE(s.action, ''))) IN ('pass', 'passed');

  RETURN jsonb_build_object(
    'ok', true,
    'target_id', v_target,
    'action', 'pass',
    'used_credit', v_use_credit
  );
END;
$function$;
