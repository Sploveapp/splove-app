-- Production reconciliation: 2026-12-27
-- HTTP 200: 5/5 swipe requests.
-- Preserve existing rewind architecture.

CREATE OR REPLACE FUNCTION "public"."record_discover_swipe"("p_target_id" "uuid", "p_action" "text", "p_decision_time_ms" integer DEFAULT 0, "p_is_match" boolean DEFAULT false) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog'
    AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_action text := lower(btrim(p_action));
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'auth');
  END IF;

  IF p_target_id IS NULL
     OR p_target_id = v_uid
     OR v_action IS NULL
     OR v_action NOT IN ('like', 'pass') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;

  IF v_action = 'pass' THEN
    PERFORM 1
    FROM public.profile_passes
    WHERE user_id = v_uid
      AND passed_profile_id = p_target_id
    FOR UPDATE;
  ELSE
    PERFORM 1
    FROM public.likes
    WHERE liker_id = v_uid
      AND liked_id = p_target_id
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false, 'error', 'action_not_recorded'
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.swipe_history
    WHERE user_id = v_uid
      AND target_user_id = p_target_id
      AND lower(btrim(action)) IN (
        v_action,
        CASE WHEN v_action = 'pass'
          THEN 'passed' ELSE 'liked' END
      )
  ) THEN
    INSERT INTO public.swipe_history (
      user_id,
      target_user_id,
      action,
      decision_time_ms
    )
    VALUES (
      v_uid,
      p_target_id,
      v_action,
      greatest(0, coalesce(p_decision_time_ms, 0))
    );
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.record_discover_swipe(uuid,text,integer,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_discover_swipe(uuid,text,integer,boolean) TO authenticated;
