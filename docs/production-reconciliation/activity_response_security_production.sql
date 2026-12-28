-- Production reconciliation: 2026-12-28
-- 5 tests transactionnels valides.
-- Expiration et contre-proposition validees.
-- Blocage : test dedie restant.
-- Documentation uniquement, ne pas rejouer automatiquement.

CREATE OR REPLACE FUNCTION "public"."respond_to_activity_proposal"("p_proposal_id" "uuid", "p_action" "text", "p_time_slot" "text", "p_location" "text", "p_note" "text", "p_sport" "text", "p_scheduled_at" timestamp with time zone) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog', 'public'
    AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_old public.activity_proposals%ROWTYPE;
    v_match_id uuid;
    v_other uuid;
    v_place text;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated';
    END IF;

    SELECT * INTO v_old
    FROM public.activity_proposals
    WHERE id = p_proposal_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'proposal_not_found';
    END IF;

    SELECT m.id,
           CASE WHEN m.user_a = v_uid
                THEN m.user_b ELSE m.user_a END
    INTO v_match_id, v_other
    FROM public.conversations c
    JOIN public.matches m ON m.id = c.match_id
    WHERE c.id = v_old.conversation_id
      AND v_uid IN (m.user_a, m.user_b)
      AND v_old.proposer_id IN (m.user_a, m.user_b)
      AND (v_old.match_id IS NULL OR v_old.match_id = m.id);

    IF NOT FOUND THEN
        RAISE EXCEPTION 'forbidden';
    END IF;

    IF public.is_blocked_with(v_other) IS DISTINCT FROM false
       OR v_old.proposer_id = v_uid THEN
        RAISE EXCEPTION 'forbidden';
    END IF;

    IF v_old.status IS NULL
       OR v_old.status NOT IN ('pending', 'proposed')
       OR v_old.expires_at IS NULL
       OR v_old.expires_at <= now() THEN
        RAISE EXCEPTION 'proposal_no_longer_editable';
    END IF;

    IF p_action IN ('accepted', 'declined') THEN

        UPDATE public.activity_proposals
        SET status = p_action,
            responded_by = v_uid,
            responded_at = now()
        WHERE id = p_proposal_id;

    ELSIF p_action = 'countered' THEN

        IF p_scheduled_at IS NULL
           OR p_scheduled_at <= now()
           OR NULLIF(trim(p_time_slot), '') IS NULL THEN
            RAISE EXCEPTION 'invalid_time_slot';
        END IF;

        v_place := COALESCE(
            NULLIF(trim(p_location), ''), 'À définir'
        );

        UPDATE public.activity_proposals
        SET status = 'countered',
            responded_by = v_uid,
            responded_at = now()
        WHERE id = p_proposal_id;

        INSERT INTO public.activity_proposals (
            conversation_id, match_id, proposer_id,
            sport, location, place, time_slot,
            note, scheduled_at, status, expires_at,
            supersedes_proposal_id, counter_of
        )
        VALUES (
            v_old.conversation_id,
            v_match_id,
            v_uid,
            COALESCE(NULLIF(trim(p_sport), ''), v_old.sport),
            NULLIF(trim(p_location), ''),
            v_place,
            trim(p_time_slot),
            NULLIF(trim(p_note), ''),
            p_scheduled_at,
            'pending',
            now() + interval '48 hours',
            v_old.id,
            v_old.id
        );

    ELSE
        RAISE EXCEPTION 'invalid_action';
    END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.respond_to_activity_proposal(uuid,text,text,text,text,text,timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_to_activity_proposal(uuid,text,text,text,text,text,timestamptz) TO authenticated, service_role;
