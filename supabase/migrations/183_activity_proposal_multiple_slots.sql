-- Étape 1 : stockage des choix et acceptation atomique.
-- Ne pas déployer en production avant tests et intégration du client.
BEGIN;

-- Arrêt si la fonction réellement installée diffère de la migration 153.
DO $preflight$
BEGIN
  IF (SELECT btrim(p.prosrc, E'\n\r\t ')
      FROM pg_catalog.pg_proc p
      WHERE p.oid = 'public.activity_proposals_guard_response()'::regprocedure)
      IS DISTINCT FROM btrim($expected$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'accepted' THEN
    RAISE EXCEPTION 'proposal_direct_accept_forbidden' USING ERRCODE = 'P0001';
  END IF;

  IF TG_OP = 'INSERT' AND (NEW.status IS NULL OR NEW.status IN ('pending', 'proposed')) THEN
    NEW.created_at := pg_catalog.now();
    NEW.expires_at := NEW.created_at + INTERVAL '24 hours';

    -- Uniquement l'auteur, et uniquement s'il participe à CETTE conversation.
    -- L'UPDATE ne porte que sur ce conversation_id. Ne touche ni created_at,
    -- ni scheduled_at, ni time_slot, ni expires_at : ces colonnes sont verrouillées
    -- plus bas tant que l'ancienne ligne est pending ou proposed.
    IF NEW.conversation_id IS NOT NULL
       AND auth.uid() IS NOT NULL
       AND NEW.proposer_id IS NOT DISTINCT FROM auth.uid()
       AND EXISTS (
         SELECT 1
         FROM public.conversations AS c
         JOIN public.matches AS m ON m.id = c.match_id
         WHERE c.id = NEW.conversation_id
           AND (m.user_a = auth.uid() OR m.user_b = auth.uid())
       )
    THEN
      UPDATE public.activity_proposals AS ap
      SET
        status = 'expired',
        responded_at = COALESCE(ap.responded_at, pg_catalog.now())
      WHERE ap.conversation_id = NEW.conversation_id
        AND ap.status IN ('pending', 'proposed')
        AND (
          NOT public.activity_proposal_slot_is_precise(ap.time_slot, ap.scheduled_at)
          OR ap.created_at IS NULL
          OR ap.created_at + INTERVAL '24 hours' <= pg_catalog.clock_timestamp()
        );
    END IF;
  END IF;

  -- created_at reste celui de l'insertion, quel que soit le statut.
  -- Le trigger updated_at ne modifie que updated_at : l'expiration
  -- (status, responded_at) ne tombe pas dans ce verrou.
  IF TG_OP = 'UPDATE' AND NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'proposal_fields_locked' USING ERRCODE = 'P0001';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IN ('pending', 'proposed') THEN
    IF NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at
       OR NEW.time_slot IS DISTINCT FROM OLD.time_slot
       OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
    THEN
      RAISE EXCEPTION 'proposal_fields_locked' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Une réponse ne peut plus réécrire une ligne déjà close. Les colonnes
  -- hors réponse (rappels, confirmation) restent modifiables. Une
  -- contre-proposition part d'une ligne pending ou proposed.
  IF TG_OP = 'UPDATE'
     AND OLD.status IN ('accepted', 'declined', 'cancelled', 'expired')
     AND (
       NEW.status IS DISTINCT FROM OLD.status
       OR NEW.responded_at IS DISTINCT FROM OLD.responded_at
       OR NEW.responded_by IS DISTINCT FROM OLD.responded_by
       OR NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at
       OR NEW.time_slot IS DISTINCT FROM OLD.time_slot
     )
  THEN
    RAISE EXCEPTION 'proposal_error_no_longer_editable' USING ERRCODE = 'P0001';
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.status = 'accepted'
     AND OLD.status IS DISTINCT FROM 'accepted'
  THEN
    IF OLD.status NOT IN ('pending', 'proposed') THEN
      RAISE EXCEPTION 'proposal_direct_accept_forbidden' USING ERRCODE = 'P0001';
    END IF;

    IF auth.uid() IS NULL OR auth.uid() IS NOT DISTINCT FROM OLD.proposer_id THEN
      RAISE EXCEPTION 'proposal_author_cannot_accept' USING ERRCODE = 'P0001';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.conversations AS c
      JOIN public.matches AS m ON m.id = c.match_id
      WHERE c.id = OLD.conversation_id
        AND (m.user_a = auth.uid() OR m.user_b = auth.uid())
    ) THEN
      RAISE EXCEPTION 'proposal_author_cannot_accept' USING ERRCODE = 'P0001';
    END IF;

    IF NOT public.activity_proposal_slot_is_precise(OLD.time_slot, OLD.scheduled_at) THEN
      RAISE EXCEPTION 'proposal_slot_not_precise' USING ERRCODE = 'P0001';
    END IF;

    IF OLD.created_at IS NULL OR OLD.created_at + INTERVAL '24 hours' <= pg_catalog.clock_timestamp() THEN
      RAISE EXCEPTION 'proposal_response_window_closed' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.status IN ('pending', 'proposed')
     AND NEW.status IN ('declined', 'cancelled')
     AND NEW.status IS DISTINCT FROM OLD.status
  THEN
    IF NEW.status = 'cancelled' THEN
      IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM OLD.proposer_id THEN
        RAISE EXCEPTION 'proposal_error_only_author_cancel' USING ERRCODE = 'P0001';
      END IF;
    ELSIF auth.uid() IS NULL OR auth.uid() IS NOT DISTINCT FROM OLD.proposer_id THEN
      RAISE EXCEPTION 'proposal_author_cannot_accept' USING ERRCODE = 'P0001';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.conversations AS c
      JOIN public.matches AS m ON m.id = c.match_id
      WHERE c.id = OLD.conversation_id
        AND (m.user_a = auth.uid() OR m.user_b = auth.uid())
    ) THEN
      IF NEW.status = 'cancelled' THEN
        RAISE EXCEPTION 'proposal_error_only_author_cancel' USING ERRCODE = 'P0001';
      END IF;
      RAISE EXCEPTION 'proposal_author_cannot_accept' USING ERRCODE = 'P0001';
    END IF;

    IF NOT public.activity_proposal_slot_is_precise(OLD.time_slot, OLD.scheduled_at) THEN
      RAISE EXCEPTION 'proposal_slot_not_precise' USING ERRCODE = 'P0001';
    END IF;

    IF OLD.created_at IS NULL OR OLD.created_at + INTERVAL '24 hours' <= pg_catalog.clock_timestamp() THEN
      RAISE EXCEPTION 'proposal_response_window_closed' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$expected$, E'\n\r\t ') THEN
    RAISE EXCEPTION 'live_proposal_guard_differs_from_153';
  END IF;
END;
$preflight$;

ALTER TABLE public.activity_proposals
    ADD COLUMN offered_slots timestamptz[],
    ADD COLUMN selected_slot timestamptz,
    ADD COLUMN slot_timezone text;

ALTER TABLE public.activity_proposals
    ADD CONSTRAINT activity_proposals_offered_slots_consistency CHECK (
      (offered_slots IS NULL AND selected_slot IS NULL AND slot_timezone IS NULL)
      OR (
        offered_slots IS NOT NULL AND slot_timezone IS NOT NULL
        AND array_ndims(offered_slots) = 1 AND array_lower(offered_slots, 1) = 1
        AND cardinality(offered_slots) BETWEEN 1 AND 3
        AND array_position(offered_slots, NULL::timestamptz) IS NULL
        AND (
          (status = 'accepted' AND selected_slot IS NOT NULL
           AND selected_slot = ANY(offered_slots) AND scheduled_at = selected_slot)
          OR (status <> 'accepted' AND selected_slot IS NULL
              AND scheduled_at = offered_slots[1])
        )
      )
    );

CREATE OR REPLACE FUNCTION public.activity_proposals_guard_response()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'accepted' THEN
    RAISE EXCEPTION 'proposal_direct_accept_forbidden' USING ERRCODE = 'P0001';
  END IF;

  IF TG_OP = 'INSERT' AND (NEW.status IS NULL OR NEW.status IN ('pending', 'proposed')) THEN
    NEW.created_at := pg_catalog.now();
    NEW.expires_at := NEW.created_at + INTERVAL '24 hours';

    -- Uniquement l'auteur, et uniquement s'il participe à CETTE conversation.
    -- L'UPDATE ne porte que sur ce conversation_id. Ne touche ni created_at,
    -- ni scheduled_at, ni time_slot, ni expires_at : ces colonnes sont verrouillées
    -- plus bas tant que l'ancienne ligne est pending ou proposed.
    IF NEW.conversation_id IS NOT NULL
       AND auth.uid() IS NOT NULL
       AND NEW.proposer_id IS NOT DISTINCT FROM auth.uid()
       AND EXISTS (
         SELECT 1
         FROM public.conversations AS c
         JOIN public.matches AS m ON m.id = c.match_id
         WHERE c.id = NEW.conversation_id
           AND (m.user_a = auth.uid() OR m.user_b = auth.uid())
       )
    THEN
      UPDATE public.activity_proposals AS ap
      SET
        status = 'expired',
        responded_at = COALESCE(ap.responded_at, pg_catalog.now())
      WHERE ap.conversation_id = NEW.conversation_id
        AND ap.status IN ('pending', 'proposed')
        AND (
          NOT public.activity_proposal_slot_is_precise(ap.time_slot, ap.scheduled_at)
          OR ap.created_at IS NULL
          OR ap.created_at + INTERVAL '24 hours' <= pg_catalog.clock_timestamp()
        );
    END IF;
  END IF;

  -- created_at reste celui de l'insertion, quel que soit le statut.
  -- Le trigger updated_at ne modifie que updated_at : l'expiration
  -- (status, responded_at) ne tombe pas dans ce verrou.
  IF TG_OP = 'UPDATE' AND NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'proposal_fields_locked' USING ERRCODE = 'P0001';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IN ('pending', 'proposed') THEN
    IF NEW.expires_at IS DISTINCT FROM OLD.expires_at
       OR (
         (NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at
          OR NEW.time_slot IS DISTINCT FROM OLD.time_slot)
         AND NOT (
           NEW.status = 'accepted'
           AND OLD.offered_slots IS NOT NULL
           AND NEW.selected_slot IS NOT NULL
           AND NEW.selected_slot = ANY(OLD.offered_slots)
           AND NEW.scheduled_at = NEW.selected_slot
         )
       )
    THEN
      RAISE EXCEPTION 'proposal_fields_locked' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Une réponse ne peut plus réécrire une ligne déjà close. Les colonnes
  -- hors réponse (rappels, confirmation) restent modifiables. Une
  -- contre-proposition part d'une ligne pending ou proposed.
  IF TG_OP = 'UPDATE'
     AND OLD.status IN ('accepted', 'declined', 'cancelled', 'expired')
     AND (
       NEW.status IS DISTINCT FROM OLD.status
       OR NEW.responded_at IS DISTINCT FROM OLD.responded_at
       OR NEW.responded_by IS DISTINCT FROM OLD.responded_by
       OR NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at
       OR NEW.time_slot IS DISTINCT FROM OLD.time_slot
     )
  THEN
    RAISE EXCEPTION 'proposal_error_no_longer_editable' USING ERRCODE = 'P0001';
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.status = 'accepted'
     AND OLD.status IS DISTINCT FROM 'accepted'
  THEN
    IF OLD.status NOT IN ('pending', 'proposed') THEN
      RAISE EXCEPTION 'proposal_direct_accept_forbidden' USING ERRCODE = 'P0001';
    END IF;

    IF auth.uid() IS NULL OR auth.uid() IS NOT DISTINCT FROM OLD.proposer_id THEN
      RAISE EXCEPTION 'proposal_author_cannot_accept' USING ERRCODE = 'P0001';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.conversations AS c
      JOIN public.matches AS m ON m.id = c.match_id
      WHERE c.id = OLD.conversation_id
        AND (m.user_a = auth.uid() OR m.user_b = auth.uid())
    ) THEN
      RAISE EXCEPTION 'proposal_author_cannot_accept' USING ERRCODE = 'P0001';
    END IF;

    IF NOT public.activity_proposal_slot_is_precise(OLD.time_slot, OLD.scheduled_at) THEN
      RAISE EXCEPTION 'proposal_slot_not_precise' USING ERRCODE = 'P0001';
    END IF;

    IF OLD.created_at IS NULL OR OLD.created_at + INTERVAL '24 hours' <= pg_catalog.clock_timestamp() THEN
      RAISE EXCEPTION 'proposal_response_window_closed' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.status IN ('pending', 'proposed')
     AND NEW.status IN ('declined', 'cancelled')
     AND NEW.status IS DISTINCT FROM OLD.status
  THEN
    IF NEW.status = 'cancelled' THEN
      IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM OLD.proposer_id THEN
        RAISE EXCEPTION 'proposal_error_only_author_cancel' USING ERRCODE = 'P0001';
      END IF;
    ELSIF auth.uid() IS NULL OR auth.uid() IS NOT DISTINCT FROM OLD.proposer_id THEN
      RAISE EXCEPTION 'proposal_author_cannot_accept' USING ERRCODE = 'P0001';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.conversations AS c
      JOIN public.matches AS m ON m.id = c.match_id
      WHERE c.id = OLD.conversation_id
        AND (m.user_a = auth.uid() OR m.user_b = auth.uid())
    ) THEN
      IF NEW.status = 'cancelled' THEN
        RAISE EXCEPTION 'proposal_error_only_author_cancel' USING ERRCODE = 'P0001';
      END IF;
      RAISE EXCEPTION 'proposal_author_cannot_accept' USING ERRCODE = 'P0001';
    END IF;

    IF NOT public.activity_proposal_slot_is_precise(OLD.time_slot, OLD.scheduled_at) THEN
      RAISE EXCEPTION 'proposal_slot_not_precise' USING ERRCODE = 'P0001';
    END IF;

    IF OLD.created_at IS NULL OR OLD.created_at + INTERVAL '24 hours' <= pg_catalog.clock_timestamp() THEN
      RAISE EXCEPTION 'proposal_response_window_closed' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Les options et leur fuseau sont immuables après insertion.
  IF TG_OP = 'UPDATE' THEN
    IF NEW.offered_slots IS DISTINCT FROM OLD.offered_slots
       OR NEW.slot_timezone IS DISTINCT FROM OLD.slot_timezone THEN
      RAISE EXCEPTION 'proposal_fields_locked' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.selected_slot IS DISTINCT FROM OLD.selected_slot
       AND NOT (
         OLD.status IN ('pending', 'proposed')
         AND NEW.status = 'accepted'
         AND OLD.offered_slots IS NOT NULL
         AND NEW.selected_slot IS NOT NULL
         AND NEW.selected_slot = ANY(OLD.offered_slots)
         AND NEW.scheduled_at = NEW.selected_slot
       ) THEN
      RAISE EXCEPTION 'proposal_fields_locked' USING ERRCODE = 'P0001';
    END IF;
    IF OLD.status = 'accepted' AND OLD.offered_slots IS NOT NULL
       AND (NEW.location IS DISTINCT FROM OLD.location
            OR NEW.place IS DISTINCT FROM OLD.place
            OR NEW.sport IS DISTINCT FROM OLD.sport
            OR (NEW.meetup_confirmation - 'engagement') IS DISTINCT FROM
               (OLD.meetup_confirmation - 'engagement')) THEN
      RAISE EXCEPTION 'proposal_fields_locked' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION public.splove_create_activity_proposal_slots(
    p_conversation_id uuid, p_sport text, p_location text, p_note text,
    p_slots timestamptz[], p_timezone text, p_replace_proposal_id uuid DEFAULT NULL
)
RETURNS public.activity_proposals
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_match uuid;
    v_previous public.activity_proposals%ROWTYPE;
    v_result public.activity_proposals%ROWTYPE;
    v_place text := coalesce(nullif(btrim(p_location), ''), 'À définir');
BEGIN
    IF v_uid IS NULL OR nullif(btrim(p_sport), '') IS NULL THEN
        RAISE EXCEPTION 'proposal_invalid_input';
    END IF;
    IF p_slots IS NULL OR array_ndims(p_slots) IS DISTINCT FROM 1
       OR array_lower(p_slots, 1) IS DISTINCT FROM 1
       OR cardinality(p_slots) NOT BETWEEN 1 AND 3
       OR EXISTS (SELECT 1 FROM unnest(p_slots) AS s(value)
                  WHERE value IS NULL OR NOT isfinite(value)
                     OR value <= clock_timestamp())
       OR (SELECT count(DISTINCT value) FROM unnest(p_slots) AS s(value))
          <> cardinality(p_slots)
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = p_timezone)
    THEN
        RAISE EXCEPTION 'proposal_invalid_slots';
    END IF;

    SELECT c.match_id INTO v_match
    FROM public.conversations c JOIN public.matches m ON m.id = c.match_id
    WHERE c.id = p_conversation_id AND v_uid IN (m.user_a, m.user_b)
    FOR UPDATE OF c;
    IF NOT FOUND OR public.conversation_match_blocked(p_conversation_id) IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'proposal_error_exchange_blocked';
    END IF;

    IF EXISTS (SELECT 1 FROM public.activity_proposals
               WHERE conversation_id = p_conversation_id AND status = 'accepted') THEN
        RAISE EXCEPTION 'chat_error_activity_confirmed';
    END IF;

    IF p_replace_proposal_id IS NOT NULL THEN
        SELECT * INTO v_previous FROM public.activity_proposals
        WHERE id = p_replace_proposal_id AND conversation_id = p_conversation_id
        FOR UPDATE;
        IF NOT FOUND OR v_previous.status NOT IN ('pending', 'proposed')
           OR v_previous.proposer_id IS NOT DISTINCT FROM v_uid
           OR v_previous.created_at IS NULL
           OR v_previous.created_at + interval '24 hours' <= clock_timestamp()
           OR NOT public.activity_proposal_slot_is_precise(v_previous.time_slot, v_previous.scheduled_at)
        THEN
            RAISE EXCEPTION 'proposal_error_action_forbidden';
        END IF;
        UPDATE public.activity_proposals SET status = 'countered',
            responded_by = v_uid, responded_at = now()
        WHERE id = p_replace_proposal_id;
    ELSIF EXISTS (
        SELECT 1 FROM public.activity_proposals ap
        WHERE conversation_id = p_conversation_id AND status IN ('pending', 'proposed')
          AND ap.created_at + interval '24 hours' > clock_timestamp()
          AND public.activity_proposal_slot_is_precise(ap.time_slot, ap.scheduled_at)
    ) THEN
        RAISE EXCEPTION 'chat_double_slot_waiting';
    END IF;

    INSERT INTO public.activity_proposals (
        conversation_id, match_id, proposer_id, proposed_by, sport, location, place,
        note, status, scheduled_at, time_slot, offered_slots, slot_timezone,
        supersedes_proposal_id, counter_of
    ) VALUES (
        p_conversation_id, v_match, v_uid, v_uid, btrim(p_sport), v_place, v_place,
        nullif(btrim(p_note), ''), 'pending', p_slots[1],
        to_char(p_slots[1] AT TIME ZONE p_timezone, 'YYYY-MM-DD HH24:MI'),
        p_slots, p_timezone, p_replace_proposal_id, p_replace_proposal_id
    ) RETURNING * INTO v_result;
    RETURN v_result;
END;
$$;

CREATE FUNCTION public.splove_accept_activity_proposal_slot(
    p_proposal_id uuid, p_selected_slot timestamptz
)
RETURNS public.activity_proposals
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_previous public.activity_proposals%ROWTYPE;
    v_result public.activity_proposals%ROWTYPE;
    v_local timestamp;
BEGIN
    IF v_uid IS NULL OR p_selected_slot IS NULL THEN
        RAISE EXCEPTION 'proposal_error_action_forbidden';
    END IF;
    SELECT ap.* INTO v_previous FROM public.activity_proposals ap
    JOIN public.conversations c ON c.id = ap.conversation_id
    JOIN public.matches m ON m.id = c.match_id
    WHERE ap.id = p_proposal_id AND v_uid IN (m.user_a, m.user_b)
    FOR UPDATE OF ap;
    IF NOT FOUND OR v_previous.status NOT IN ('pending', 'proposed')
       OR v_previous.proposer_id IS NOT DISTINCT FROM v_uid
       OR public.conversation_match_blocked(v_previous.conversation_id) IS DISTINCT FROM false
    THEN
        RAISE EXCEPTION 'proposal_error_action_forbidden';
    END IF;
    IF v_previous.created_at IS NULL
       OR v_previous.created_at + interval '24 hours' <= clock_timestamp() THEN
        RAISE EXCEPTION 'proposal_response_window_closed';
    END IF;
    IF v_previous.offered_slots IS NULL
       OR NOT (p_selected_slot = ANY(v_previous.offered_slots))
       OR NOT isfinite(p_selected_slot) OR p_selected_slot <= clock_timestamp()
    THEN
        RAISE EXCEPTION 'proposal_invalid_slots';
    END IF;

    v_local := p_selected_slot AT TIME ZONE v_previous.slot_timezone;
    UPDATE public.activity_proposals
    SET status = 'accepted', selected_slot = p_selected_slot,
        scheduled_at = p_selected_slot,
        time_slot = to_char(v_local, 'YYYY-MM-DD HH24:MI'),
        responded_by = v_uid, responded_at = now(),
        meetup_confirmation = jsonb_build_object(
            'sport', v_previous.sport, 'date', to_char(v_local, 'YYYY-MM-DD'),
            'time', to_char(v_local, 'HH24:MI'),
            'location', v_previous.location, 'status', 'confirmed',
            'confirmed_at', now(), 'confirmed_by_user_id', v_uid
        )
    WHERE id = p_proposal_id RETURNING * INTO v_result;
    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.splove_create_activity_proposal_slots(uuid,text,text,text,timestamptz[],text,uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.splove_create_activity_proposal_slots(uuid,text,text,text,timestamptz[],text,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.splove_accept_activity_proposal_slot(uuid,timestamptz) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.splove_accept_activity_proposal_slot(uuid,timestamptz) TO authenticated;

COMMIT;
