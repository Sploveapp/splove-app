-- 184 — Demande de modification d'un rendez-vous accepté.
-- Le rendez-vous initial reste inchangé tant que l'autre participant n'accepte pas.
-- À déployer en test uniquement après la 183.
BEGIN;

DO $preflight$
BEGIN
  IF (SELECT btrim(p.prosrc, E'\n\r\t ') FROM pg_catalog.pg_proc p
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
$expected$, E'\n\r\t ') THEN
    RAISE EXCEPTION 'live_proposal_guard_differs_from_183';
  END IF;
END;
$preflight$;


CREATE TABLE public.activity_proposal_reschedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id uuid NOT NULL REFERENCES public.activity_proposals(id) ON DELETE CASCADE,
  requester_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requested_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  requested_slot timestamptz NOT NULL,
  requested_timezone text NOT NULL,
  requested_location text NOT NULL CHECK (length(requested_location) BETWEEN 1 AND 300),
  old_snapshot jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','applying','accepted','declined','withdrawn','expired')),
  responded_by uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  responded_at timestamptz,
  CONSTRAINT activity_proposal_reschedules_response_consistency CHECK (
    (status = 'pending' AND responded_by IS NULL AND responded_at IS NULL)
    OR (status = 'expired' AND responded_by IS NULL AND responded_at IS NOT NULL)
    OR (status = 'withdrawn' AND responded_by IS NOT NULL AND responded_by = requester_id AND responded_at IS NOT NULL)
    OR (status IN ('applying','accepted','declined') AND responded_by IS NOT NULL
       AND responded_by <> requester_id AND responded_at IS NOT NULL)
  ),
  CHECK (isfinite(requested_slot) AND expires_at > requested_at)
);
CREATE UNIQUE INDEX activity_proposal_reschedules_one_open
  ON public.activity_proposal_reschedules(proposal_id)
  WHERE status IN ('pending','applying');
CREATE INDEX activity_proposal_reschedules_history
  ON public.activity_proposal_reschedules(proposal_id, requested_at DESC);

ALTER TABLE public.activity_proposal_reschedules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.activity_proposal_reschedules FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.activity_proposal_reschedules TO authenticated;
CREATE POLICY activity_proposal_reschedules_read_participants
  ON public.activity_proposal_reschedules FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.activity_proposals ap
      JOIN public.conversations c ON c.id = ap.conversation_id
      JOIN public.matches m ON m.id = c.match_id
      WHERE ap.id = activity_proposal_reschedules.proposal_id
        AND auth.uid() IN (m.user_a, m.user_b)
        AND public.conversation_match_blocked(c.id) IS FALSE
    )
  );

-- Snapshot des seules données qui définissent le rendez-vous.
-- Les rappels ou changements de présence ne périment pas une demande.
CREATE FUNCTION public.splove_reschedule_snapshot(p public.activity_proposals)
RETURNS jsonb LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
SET timezone = 'UTC'
AS $$
  SELECT jsonb_build_object(
    'scheduled_at', p.scheduled_at,
    'time_slot', p.time_slot,
    'location', p.location,
    'place', p.place,
    'sport', p.sport,
    'offered_slots', p.offered_slots,
    'selected_slot', p.selected_slot,
    'slot_timezone', p.slot_timezone,
    'meetup_confirmation', p.meetup_confirmation - 'engagement'
  );
$$;

-- Nouveau contenu exact du rendez-vous, les rappels de l'ancienne date sont réinitialisés.
CREATE FUNCTION public.splove_reschedule_confirmation(
  p public.activity_proposals, r public.activity_proposal_reschedules
) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT jsonb_build_object(
    'sport', p.sport,
    'date', to_char(r.requested_slot AT TIME ZONE r.requested_timezone, 'YYYY-MM-DD'),
    'time', to_char(r.requested_slot AT TIME ZONE r.requested_timezone, 'HH24:MI'),
    'location', r.requested_location,
    'status', 'confirmed',
    'confirmed_at', r.responded_at,
    'confirmed_by_user_id', r.responded_by
  );
$$;

REVOKE ALL ON FUNCTION public.splove_reschedule_snapshot(public.activity_proposals) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.splove_reschedule_confirmation(public.activity_proposals,public.activity_proposal_reschedules) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.activity_proposals_guard_response()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  -- Exception strictement limitée à une demande validée par l'autre participant.
  -- La demande applying est écrite uniquement par le RPC et consommée dans la même transaction.
  IF TG_OP = 'UPDATE' AND OLD.status = 'accepted' AND NEW.status = 'accepted'
     AND auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public.activity_proposal_reschedules r
       WHERE r.proposal_id = OLD.id AND r.status = 'applying'
         AND r.responded_by = auth.uid() AND r.requester_id <> auth.uid()
         AND r.expires_at > clock_timestamp()
         AND r.old_snapshot = public.splove_reschedule_snapshot(OLD)
         AND public.conversation_match_blocked(OLD.conversation_id) IS FALSE
         AND EXISTS (
           SELECT 1 FROM public.conversations c JOIN public.matches m ON m.id = c.match_id
           WHERE c.id = OLD.conversation_id AND auth.uid() IN (m.user_a,m.user_b)
             AND r.requester_id IN (m.user_a,m.user_b)
         )
         AND NEW.scheduled_at = r.requested_slot AND NEW.selected_slot = r.requested_slot
         AND NEW.offered_slots = ARRAY[r.requested_slot]
         AND NEW.slot_timezone = r.requested_timezone
         AND NEW.time_slot = to_char(r.requested_slot AT TIME ZONE r.requested_timezone, 'YYYY-MM-DD HH24:MI')
         AND NEW.place = r.requested_location AND NEW.location = r.requested_location
         AND NEW.meetup_confirmation = public.splove_reschedule_confirmation(OLD, r)
         AND (to_jsonb(NEW) - ARRAY['scheduled_at','selected_slot','offered_slots','slot_timezone','time_slot','location','place','meetup_confirmation','updated_at'])
             = (to_jsonb(OLD) - ARRAY['scheduled_at','selected_slot','offered_slots','slot_timezone','time_slot','location','place','meetup_confirmation','updated_at'])
     )
  THEN
    RETURN NEW;
  END IF;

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

-- Demande : aucun UPDATE de la proposition acceptée.
CREATE FUNCTION public.splove_request_meetup_reschedule(
  p_proposal_id uuid, p_slot timestamptz, p_timezone text, p_location text
) RETURNS public.activity_proposal_reschedules
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ap public.activity_proposals%ROWTYPE;
  v_r public.activity_proposal_reschedules%ROWTYPE;
  v_peer uuid;
  v_location text := nullif(btrim(p_location), '');
  v_now timestamptz;
  v_route text;
BEGIN
  IF v_uid IS NULL OR p_slot IS NULL OR NOT isfinite(p_slot)
    OR v_location IS NULL OR length(v_location) > 300
    OR NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p_timezone)
  THEN RAISE EXCEPTION 'proposal_invalid_input'; END IF;

  SELECT ap.* INTO v_ap
    FROM public.activity_proposals ap
    JOIN public.conversations c ON c.id = ap.conversation_id
    JOIN public.matches m ON m.id = c.match_id
    WHERE ap.id = p_proposal_id AND v_uid IN (m.user_a, m.user_b)
    FOR UPDATE OF ap;
  IF NOT FOUND OR v_ap.status <> 'accepted'
     OR public.conversation_match_blocked(v_ap.conversation_id) IS DISTINCT FROM false
     OR NOT public.activity_proposal_slot_is_precise(v_ap.time_slot, v_ap.scheduled_at)
     OR coalesce(v_ap.meetup_confirmation #>> '{engagement,phase}', '') IN ('cancelled_cleanly','completed')
  THEN RAISE EXCEPTION 'proposal_error_action_forbidden'; END IF;

  v_now := clock_timestamp();
  IF v_ap.scheduled_at <= v_now OR p_slot <= v_now
    OR NOT isfinite(v_ap.scheduled_at)
  THEN RAISE EXCEPTION 'proposal_invalid_slots'; END IF;

  -- Les anciennes lignes dont le JSON diverge de l'heure réelle ne sont pas modifiées à l'aveugle.
  IF v_ap.meetup_confirmation IS NOT NULL
     AND (
       v_ap.meetup_confirmation->>'status' IS DISTINCT FROM 'confirmed'
       OR v_ap.meetup_confirmation->>'date' IS DISTINCT FROM
         to_char(v_ap.scheduled_at AT TIME ZONE coalesce(v_ap.slot_timezone, 'Europe/Paris'), 'YYYY-MM-DD')
       OR v_ap.meetup_confirmation->>'time' IS DISTINCT FROM
         to_char(v_ap.scheduled_at AT TIME ZONE coalesce(v_ap.slot_timezone, 'Europe/Paris'), 'HH24:MI')
       OR v_ap.meetup_confirmation->>'location' IS DISTINCT FROM coalesce(v_ap.location, v_ap.place)
     ) THEN RAISE EXCEPTION 'proposal_reschedule_legacy_inconsistent'; END IF;

  IF p_slot = v_ap.scheduled_at AND v_location = coalesce(v_ap.location,v_ap.place)
  THEN RAISE EXCEPTION 'proposal_reschedule_no_change'; END IF;

  UPDATE public.activity_proposal_reschedules
  SET status = 'expired', responded_at = v_now
  WHERE proposal_id = p_proposal_id AND status = 'pending' AND expires_at <= v_now;
  IF EXISTS (SELECT 1 FROM public.activity_proposal_reschedules
    WHERE proposal_id = p_proposal_id AND status IN ('pending','applying'))
  THEN RAISE EXCEPTION 'proposal_reschedule_already_pending'; END IF;

  v_peer := public.splove_conversation_peer(v_ap.conversation_id, v_uid);
  IF v_peer IS NULL OR v_peer = v_uid THEN RAISE EXCEPTION 'proposal_error_action_forbidden'; END IF;

  INSERT INTO public.activity_proposal_reschedules(
    proposal_id, requester_id, requested_at, expires_at, requested_slot,
    requested_timezone, requested_location, old_snapshot
  ) VALUES (
    v_ap.id, v_uid, v_now, least(v_now + interval '24 hours', v_ap.scheduled_at, p_slot),
    p_slot, p_timezone, v_location, public.splove_reschedule_snapshot(v_ap)
  ) RETURNING * INTO v_r;

  -- Réutilisation du type de notification déjà supporté par l'application.
  v_route := '/chat/' || v_ap.conversation_id::text;
  PERFORM public.splove_upsert_notification(
    v_peer, 'activity_counter', 'meetup_reschedule:' || v_r.id::text,
    jsonb_build_object('route', v_route, 'conversation_id', v_ap.conversation_id,
      'proposal_id', v_ap.id, 'reschedule_id', v_r.id, 'actor_id', v_uid,
      'actor_name', public.splove_profile_first_name(v_uid), 'sport', v_ap.sport,
      'place', v_location, 'scheduled_at', p_slot), true
  );
  PERFORM public.splove_dispatch_push_notification(
    v_peer, 'activity_counter', v_route, v_ap.conversation_id, v_uid, NULL, v_ap.id
  );
  RETURN v_r;
END;
$$;

-- Réponse : verrouille la proposition puis la demande dans le même ordre que la création.
-- La transition 'applying' n'existe que dans cette transaction, jamais visible aux clients.
CREATE FUNCTION public.splove_respond_meetup_reschedule(
  p_request_id uuid, p_action text
) RETURNS public.activity_proposal_reschedules
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ap public.activity_proposals%ROWTYPE;
  v_r public.activity_proposal_reschedules%ROWTYPE;
  v_result public.activity_proposal_reschedules%ROWTYPE;
  v_now timestamptz;
BEGIN
  IF v_uid IS NULL OR p_action IS NULL OR p_action NOT IN ('accept','decline','withdraw')
  THEN RAISE EXCEPTION 'proposal_error_action_forbidden'; END IF;
  SELECT ap.* INTO v_ap
    FROM public.activity_proposal_reschedules r
    JOIN public.activity_proposals ap ON ap.id = r.proposal_id
    JOIN public.conversations c ON c.id = ap.conversation_id
    JOIN public.matches m ON m.id = c.match_id
    WHERE r.id = p_request_id AND v_uid IN (m.user_a,m.user_b)
    FOR UPDATE OF ap;
  IF NOT FOUND OR public.conversation_match_blocked(v_ap.conversation_id) IS DISTINCT FROM false
  THEN RAISE EXCEPTION 'proposal_error_action_forbidden'; END IF;

  SELECT * INTO v_r FROM public.activity_proposal_reschedules
    WHERE id = p_request_id AND proposal_id = v_ap.id FOR UPDATE;
  IF NOT FOUND OR v_r.status <> 'pending'
    OR (p_action IN ('accept','decline') AND v_r.requester_id = v_uid)
    OR (p_action = 'withdraw' AND v_r.requester_id <> v_uid)
  THEN RAISE EXCEPTION 'proposal_error_action_forbidden'; END IF;

  v_now := clock_timestamp();
  IF v_r.expires_at <= v_now
    OR v_ap.status <> 'accepted'
    OR public.splove_reschedule_snapshot(v_ap) IS DISTINCT FROM v_r.old_snapshot
    OR coalesce(v_ap.meetup_confirmation #>> '{engagement,phase}', '') IN ('cancelled_cleanly','completed')
  THEN RAISE EXCEPTION 'proposal_reschedule_closed'; END IF;

  IF p_action IN ('decline','withdraw') THEN
    UPDATE public.activity_proposal_reschedules
      SET status = CASE WHEN p_action = 'decline' THEN 'declined' ELSE 'withdrawn' END,
          responded_by = v_uid, responded_at = v_now
    WHERE id = v_r.id RETURNING * INTO v_result;
    RETURN v_result;
  END IF;

  IF v_r.requested_slot <= v_now OR v_ap.scheduled_at <= v_now
  THEN RAISE EXCEPTION 'proposal_invalid_slots'; END IF;

  UPDATE public.activity_proposal_reschedules
    SET status = 'applying', responded_by = v_uid, responded_at = v_now
  WHERE id = v_r.id RETURNING * INTO v_r;

  UPDATE public.activity_proposals
    SET scheduled_at = v_r.requested_slot,
        selected_slot = v_r.requested_slot,
        offered_slots = ARRAY[v_r.requested_slot],
        slot_timezone = v_r.requested_timezone,
        time_slot = to_char(v_r.requested_slot AT TIME ZONE v_r.requested_timezone, 'YYYY-MM-DD HH24:MI'),
        location = v_r.requested_location,
        place = v_r.requested_location,
        meetup_confirmation = public.splove_reschedule_confirmation(v_ap, v_r)
  WHERE id = v_ap.id;

  UPDATE public.activity_proposal_reschedules SET status = 'accepted'
    WHERE id = v_r.id RETURNING * INTO v_result;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.splove_request_meetup_reschedule(uuid,timestamptz,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.splove_request_meetup_reschedule(uuid,timestamptz,text,text)
  TO authenticated;
REVOKE ALL ON FUNCTION public.splove_respond_meetup_reschedule(uuid,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.splove_respond_meetup_reschedule(uuid,text)
  TO authenticated;

-- Realtime : les demandes sont visibles par les seuls participants autorisés via la RLS.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime' AND NOT puballtables)
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public' AND tablename = 'activity_proposal_reschedules')
  THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.activity_proposal_reschedules;
  END IF;
END;
$$;

COMMIT;
