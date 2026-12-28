-- SPLove production deployment 183-185, validated targeted rehearsal 2026-12-28.
-- No synthetic identities or mock push function in this candidate.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
LOCK TABLE public.activity_proposals IN ACCESS EXCLUSIVE MODE;

DO $guard$
DECLARE
  s text;
BEGIN
  IF (SELECT format_type(atttypid, atttypmod) FROM pg_attribute
      WHERE attrelid = 'public.activity_proposals'::regclass
      AND attname = 'meetup_confirmation' AND NOT attisdropped) IS DISTINCT FROM 'text'
     OR (SELECT format_type(atttypid, atttypmod) FROM pg_attribute
      WHERE attrelid = 'public.activity_proposals'::regclass
      AND attname = 'scheduled_at' AND NOT attisdropped) IS DISTINCT FROM 'timestamp with time zone'
  THEN RAISE EXCEPTION 'production_activity_schema_changed'; END IF;
  IF to_regclass('public.activity_proposal_reschedules') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.activity_proposals'::regclass
          AND attname IN ('offered_slots','selected_slot','slot_timezone','proposed_by') AND NOT attisdropped)
  THEN RAISE EXCEPTION 'unexpected_existing_activity_structure'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.activity_proposals'::regclass
          AND tgname='splove_legacy_activity_response_guard' AND tgenabled='O')
  THEN RAISE EXCEPTION 'legacy_activity_guard_missing'; END IF;
  FOREACH s IN ARRAY ARRAY[
    'public.is_blocked_with(uuid)',
    'public.splove_upsert_notification_internal(uuid,text,text,jsonb,boolean,timestamptz)',
    'public.splove_dispatch_push_notification(uuid,text,text,uuid,uuid,text,uuid,text)',
    'public.splove_profile_first_name(uuid)',
    'public.splove_conversation_peer(uuid,uuid)'
  ] LOOP
    IF to_regprocedure(s) IS NULL THEN RAISE EXCEPTION 'missing_production_dependency: %',s; END IF;
  END LOOP;
  FOREACH s IN ARRAY ARRAY[
    'public.activity_proposal_time_slot_is_vague(text)',
    'public.activity_proposal_slot_is_precise(text,timestamptz)',
    'public.conversation_match_blocked(uuid)',
    'public.activity_proposals_guard_response()',
    'public.tr_splove_notify_activity_proposal()'
  ] LOOP
    IF to_regprocedure(s) IS NOT NULL THEN RAISE EXCEPTION 'unexpected_production_function: %',s; END IF;
  END LOOP;
END $guard$;

CREATE TEMP TABLE activity_rehearsal_snapshot ON COMMIT DROP AS
SELECT id, to_jsonb(a) - 'meetup_confirmation' AS row_before,
       meetup_confirmation::jsonb AS confirmation
FROM public.activity_proposals a;
ALTER TABLE public.activity_proposals
ALTER COLUMN meetup_confirmation TYPE jsonb USING meetup_confirmation::jsonb;

CREATE FUNCTION public.activity_proposal_time_slot_is_vague(p_time_slot text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT COALESCE(
    lower(
      translate(
        regexp_replace(trim(coalesce(p_time_slot, '')), '\s+', ' ', 'g'),
        'ÀÁÂÃÄÅàáâãäåÈÉÊËèéêëÌÍÎÏìíîïÒÓÔÕÖòóôõöÙÚÛÜùúûüÝýÿÇç',
        'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuYyyCc'
      )
    ) IN (
      '',
      'a confirmer',
      'date a confirmer',
      'date to confirm',
      'date_to_confirm',
      'creneau a confirmer',
      'creneau a preciser',
      'time slot to confirm',
      'slot to confirm',
      'to confirm',
      'to be confirmed',
      'date to be confirmed',
      'ce soir',
      'tonight',
      'demain',
      'tomorrow',
      'cette semaine',
      'this week',
      'ce week-end',
      'ce weekend',
      'this weekend',
      'bientot',
      'soon'
    ),
    true
  );
$$;

CREATE FUNCTION public.activity_proposal_slot_is_precise(p_time_slot text,p_scheduled_at timestamptz)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
 SELECT p_scheduled_at IS NOT NULL AND NOT public.activity_proposal_time_slot_is_vague(p_time_slot);
$$;
CREATE FUNCTION public.conversation_match_blocked(p_conversation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT NOT EXISTS (
   SELECT 1 FROM public.conversations c JOIN public.matches m ON m.id=c.match_id
   WHERE c.id=p_conversation_id AND auth.uid() IN (m.user_a, m.user_b)
   AND public.is_blocked_with(CASE WHEN m.user_a=auth.uid() THEN m.user_b ELSE m.user_a END) IS FALSE
 );
$$;
REVOKE ALL ON FUNCTION public.activity_proposal_time_slot_is_vague(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.activity_proposal_slot_is_precise(text,timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.conversation_match_blocked(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.conversation_match_blocked(uuid) TO authenticated;

-- Étape 1 : stockage des choix et acceptation atomique.
-- Ne pas déployer en production avant tests et intégration du client.
-- Arrêt si la fonction réellement installée diffère de la migration 153.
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
        conversation_id, match_id, proposer_id, sport, location, place,
        note, status, scheduled_at, time_slot, offered_slots, slot_timezone,
        supersedes_proposal_id, counter_of
    ) VALUES (
        p_conversation_id, v_match, v_uid, btrim(p_sport), v_place, v_place,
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
      AND ap.proposer_id IN (m.user_a,m.user_b)
      AND (ap.match_id IS NULL OR ap.match_id=m.id)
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

-- 184 — Demande de modification d'un rendez-vous accepté.
-- Le rendez-vous initial reste inchangé tant que l'autre participant n'accepte pas.
-- À déployer en test uniquement après la 183.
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

  -- Preserve the legacy response circuit for rows without the new slot metadata.
  -- The strictly authorized applying transition above is the only reschedule exception.
  IF TG_OP = 'INSERT' AND NEW.offered_slots IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.offered_slots IS NULL AND NEW.offered_slots IS NULL THEN
    IF OLD.status = 'accepted' AND OLD.meetup_confirmation->>'status' = 'confirmed'
       AND (NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at
         OR NEW.time_slot IS DISTINCT FROM OLD.time_slot
         OR NEW.location IS DISTINCT FROM OLD.location
         OR NEW.place IS DISTINCT FROM OLD.place
         OR NEW.sport IS DISTINCT FROM OLD.sport
         OR (NEW.meetup_confirmation - 'engagement') IS DISTINCT FROM (OLD.meetup_confirmation - 'engagement')) THEN
      RAISE EXCEPTION 'proposal_fields_locked';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.offered_slots IS NULL THEN
    RAISE EXCEPTION 'proposal_fields_locked';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
       OR NEW.proposer_id IS DISTINCT FROM OLD.proposer_id OR NEW.match_id IS DISTINCT FROM OLD.match_id
       OR NEW.sport IS DISTINCT FROM OLD.sport OR NEW.location IS DISTINCT FROM OLD.location
       OR NEW.place IS DISTINCT FROM OLD.place OR NEW.note IS DISTINCT FROM OLD.note
       OR NEW.counter_of IS DISTINCT FROM OLD.counter_of
       OR NEW.supersedes_proposal_id IS DISTINCT FROM OLD.supersedes_proposal_id THEN
      RAISE EXCEPTION 'proposal_fields_locked';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      IF OLD.status NOT IN ('pending','proposed') OR NEW.status IS NULL
         OR NEW.status NOT IN ('accepted','declined','countered','cancelled','expired') THEN
        RAISE EXCEPTION 'proposal_error_no_longer_editable';
      END IF;
      IF NEW.status IN ('accepted','declined','countered','cancelled') THEN
        IF auth.uid() IS NULL OR public.conversation_match_blocked(OLD.conversation_id) IS DISTINCT FROM false
           OR (NEW.status = 'cancelled' AND auth.uid() IS DISTINCT FROM OLD.proposer_id)
           OR (NEW.status <> 'cancelled' AND auth.uid() IS NOT DISTINCT FROM OLD.proposer_id)
           OR OLD.expires_at IS NULL OR OLD.expires_at <= clock_timestamp() THEN
          RAISE EXCEPTION 'proposal_error_action_forbidden';
        END IF;
        NEW.responded_by := auth.uid();
        NEW.responded_at := now();
      ELSIF NEW.status = 'expired' AND (OLD.expires_at IS NULL OR OLD.expires_at > clock_timestamp()) THEN
        RAISE EXCEPTION 'proposal_error_no_longer_editable';
      END IF;
    ELSE
      -- Legacy trigger stamps every direct authenticated update; keep the original response
      -- for engagement/reminder updates. The invoker guard rejects client-supplied stamps.
      NEW.responded_by := OLD.responded_by;
      NEW.responded_at := OLD.responded_at;
    END IF;
    IF NEW.status IS DISTINCT FROM 'accepted'
       AND NEW.meetup_confirmation IS DISTINCT FROM OLD.meetup_confirmation THEN
      RAISE EXCEPTION 'proposal_fields_locked';
    END IF;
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
      AND ap.proposer_id IN (m.user_a,m.user_b)
      AND (ap.match_id IS NULL OR ap.match_id=m.id)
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
  PERFORM public.splove_upsert_notification_internal(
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
      AND ap.proposer_id IN (m.user_a,m.user_b)
      AND (ap.match_id IS NULL OR ap.match_id=m.id)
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

-- 185 — Notifications spécifiques à l'acceptation / au refus d'une modification.
-- À appliquer après 184. Aucun changement de la logique de rendez-vous ni historique réécrit.
-- Arrêt explicite si le trigger existant a évolué depuis l'audit.
CREATE OR REPLACE FUNCTION public.tr_splove_notify_activity_proposal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_peer uuid;
  v_name text;
  v_place text;
  v_old_status text;
  v_new_status text;
  v_old_meetup jsonb;
  v_new_meetup jsonb;
  v_route text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.conversations c JOIN public.matches m ON m.id=c.match_id
    WHERE c.id=NEW.conversation_id AND NEW.proposer_id IN (m.user_a,m.user_b)
      AND (NEW.match_id IS NULL OR NEW.match_id=m.id)
  ) OR (auth.uid() IS NOT NULL AND public.conversation_match_blocked(NEW.conversation_id) IS DISTINCT FROM false) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    v_peer := public.splove_conversation_peer(NEW.conversation_id, NEW.proposer_id);
    IF v_peer IS NULL OR v_peer = NEW.proposer_id THEN
      RETURN NEW;
    END IF;

    v_name := public.splove_profile_first_name(NEW.proposer_id);
    v_place := COALESCE(NULLIF(TRIM(NEW.place), ''), NULLIF(TRIM(NEW.location), ''), '');
    v_route := '/chat/' || NEW.conversation_id::text;

    IF NEW.counter_of IS NOT NULL THEN
      PERFORM public.splove_upsert_notification_internal(
        v_peer,
        'activity_counter',
        'activity_counter:' || NEW.id::text,
        jsonb_build_object(
          'route', v_route,
          'conversation_id', NEW.conversation_id,
          'proposal_id', NEW.id,
          'actor_id', NEW.proposer_id,
          'actor_name', v_name,
          'sport', NEW.sport,
          'place', v_place,
          'scheduled_at', NEW.scheduled_at
        ),
        true
      );
      PERFORM public.splove_dispatch_push_notification(
        v_peer, 'activity_counter', v_route, NEW.conversation_id, NEW.proposer_id, NULL, NEW.id
      );
    ELSE
      PERFORM public.splove_upsert_notification_internal(
        v_peer,
        'activity_proposed',
        'activity_proposed:' || NEW.id::text,
        jsonb_build_object(
          'route', v_route,
          'conversation_id', NEW.conversation_id,
          'proposal_id', NEW.id,
          'actor_id', NEW.proposer_id,
          'actor_name', v_name,
          'sport', NEW.sport,
          'place', v_place,
          'scheduled_at', NEW.scheduled_at
        ),
        true
      );
      PERFORM public.splove_dispatch_push_notification(
        v_peer, 'activity_proposed', v_route, NEW.conversation_id, NEW.proposer_id, NULL, NEW.id
      );
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_old_status := lower(coalesce(OLD.status, ''));
    v_new_status := lower(coalesce(NEW.status, ''));
    v_old_meetup := OLD.meetup_confirmation;
    v_new_meetup := NEW.meetup_confirmation;
    v_route := '/chat/' || NEW.conversation_id::text;

    IF v_new_status = 'accepted' AND v_old_status IS DISTINCT FROM 'accepted' THEN
      v_peer := public.splove_conversation_peer(NEW.conversation_id, NEW.proposer_id);
      IF v_peer IS NOT NULL AND NEW.proposer_id IS NOT NULL AND NEW.proposer_id <> v_peer THEN
        v_name := public.splove_profile_first_name(v_peer);
        v_place := COALESCE(NULLIF(TRIM(NEW.place), ''), NULLIF(TRIM(NEW.location), ''), '');
        PERFORM public.splove_upsert_notification_internal(
          NEW.proposer_id,
          'activity_accepted',
          'activity_accepted:' || NEW.id::text,
          jsonb_build_object(
            'route', v_route,
            'conversation_id', NEW.conversation_id,
            'proposal_id', NEW.id,
            'actor_id', v_peer,
            'actor_name', v_name,
            'sport', NEW.sport,
            'place', v_place,
            'scheduled_at', NEW.scheduled_at
          ),
          true
        );
        PERFORM public.splove_dispatch_push_notification(
          NEW.proposer_id, 'activity_accepted', v_route, NEW.conversation_id, v_peer, NULL, NEW.id
        );
      END IF;
    END IF;

    IF (v_new_meetup - 'engagement') IS DISTINCT FROM (v_old_meetup - 'engagement')
       AND v_new_status = 'accepted'
       AND coalesce(v_new_meetup->>'status', '') = 'confirmed'
       -- Une proposition de modification est traitée par son propre événement.
       -- Seule la transition applying de la migration 184 est exclue ici.
       AND NOT (
         v_old_status = 'accepted' AND v_new_status = 'accepted'
         AND EXISTS (
           SELECT 1 FROM public.activity_proposal_reschedules r
           WHERE r.proposal_id = NEW.id
             AND r.status = 'applying'
             AND r.responded_by = auth.uid()
             AND r.requested_slot = NEW.scheduled_at
         )
       ) THEN
      FOR v_peer IN
        SELECT public.splove_conversation_peer(NEW.conversation_id, NEW.proposer_id)
        UNION
        SELECT NEW.proposer_id
      LOOP
        IF v_peer IS NULL THEN
          CONTINUE;
        END IF;
        v_name := public.splove_profile_first_name(
          CASE WHEN v_peer = NEW.proposer_id
            THEN public.splove_conversation_peer(NEW.conversation_id, NEW.proposer_id)
            ELSE NEW.proposer_id
          END
        );
        PERFORM public.splove_upsert_notification_internal(
          v_peer,
          'meetup_confirmed',
          'meetup_confirmed:' || NEW.id::text || ':' || v_peer::text,
          jsonb_build_object(
            'route', '/mes-rencontres?tab=confirmed',
            'conversation_id', NEW.conversation_id,
            'proposal_id', NEW.id,
            'actor_id', CASE WHEN v_peer = NEW.proposer_id
              THEN public.splove_conversation_peer(NEW.conversation_id, NEW.proposer_id)
              ELSE NEW.proposer_id
            END,
            'actor_name', v_name,
            'sport', COALESCE(v_new_meetup->>'sport', NEW.sport),
            'place', COALESCE(v_new_meetup->>'location', NEW.place)
          ),
          true
        );
        PERFORM public.splove_dispatch_push_notification(
          v_peer,
          'meetup_confirmed',
          '/mes-rencontres?tab=confirmed',
          NEW.conversation_id,
          CASE WHEN v_peer = NEW.proposer_id
            THEN public.splove_conversation_peer(NEW.conversation_id, NEW.proposer_id)
            ELSE NEW.proposer_id
          END,
          NULL,
          NEW.id
        );
      END LOOP;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- Une seule notification par décision réelle, avec son propre identifiant.
-- Le déclencheur s'exécute après les contrôles d'autorisation de la RPC 184.
CREATE FUNCTION public.splove_notify_meetup_reschedule_outcome()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_ap public.activity_proposals%ROWTYPE;
  v_kind text;
  v_route text;
BEGIN
  IF NOT (
    (OLD.status = 'applying' AND NEW.status = 'accepted')
    OR (OLD.status = 'pending' AND NEW.status = 'declined')
  ) THEN
    RETURN NEW;
  END IF;

  -- Ni l'auteur de la demande ni un tiers ne peuvent déclencher une décision.
  IF NEW.responded_by IS NULL OR NEW.responded_by = NEW.requester_id
     OR NEW.responded_by IS DISTINCT FROM auth.uid()
     OR NEW.responded_at IS NULL
  THEN
    RAISE EXCEPTION 'reschedule_notification_actor_invalid';
  END IF;

  SELECT ap.* INTO v_ap
  FROM public.activity_proposals ap
  JOIN public.conversations c ON c.id = ap.conversation_id
  JOIN public.matches m ON m.id = c.match_id
  WHERE ap.id = NEW.proposal_id
    AND NEW.requester_id IN (m.user_a, m.user_b)
    AND NEW.responded_by IN (m.user_a, m.user_b);

  IF NOT FOUND OR v_ap.status <> 'accepted'
     OR public.conversation_match_blocked(v_ap.conversation_id) IS DISTINCT FROM false
  THEN
    RAISE EXCEPTION 'reschedule_notification_conversation_invalid';
  END IF;

  v_kind := CASE NEW.status
    WHEN 'accepted' THEN 'meetup_reschedule_accepted'
    ELSE 'meetup_reschedule_declined'
  END;
  v_route := '/chat/' || v_ap.conversation_id::text;

  PERFORM public.splove_upsert_notification_internal(
    NEW.requester_id, v_kind, 'meetup_reschedule_result:' || NEW.id::text,
    jsonb_build_object(
      'route', v_route,
      'conversation_id', v_ap.conversation_id,
      'proposal_id', v_ap.id,
      'reschedule_id', NEW.id,
      'actor_id', NEW.responded_by,
      'actor_name', public.splove_profile_first_name(NEW.responded_by),
      'sport', v_ap.sport,
      'place', coalesce(v_ap.location, v_ap.place),
      'scheduled_at', v_ap.scheduled_at,
      'event_at', NEW.responded_at
    ), true, NEW.responded_at
  );

  PERFORM public.splove_dispatch_push_notification(
    NEW.requester_id, v_kind, v_route, v_ap.conversation_id, NEW.responded_by, NULL, v_ap.id
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.splove_notify_meetup_reschedule_outcome()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_splove_notify_meetup_reschedule_outcome
AFTER UPDATE OF status ON public.activity_proposal_reschedules
FOR EACH ROW
WHEN (
  (OLD.status = 'applying' AND NEW.status = 'accepted')
  OR (OLD.status = 'pending' AND NEW.status = 'declined')
)
EXECUTE FUNCTION public.splove_notify_meetup_reschedule_outcome();


CREATE FUNCTION public.splove_activity_slot_client_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF current_user NOT IN ('authenticated','anon') THEN RETURN NEW; END IF;
  IF auth.uid() IS NULL OR public.conversation_match_blocked(NEW.conversation_id) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'proposal_error_action_forbidden';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.proposer_id IS DISTINCT FROM auth.uid()
       OR coalesce(NEW.status,'pending') NOT IN ('pending','proposed')
       OR NEW.offered_slots IS NOT NULL OR NEW.selected_slot IS NOT NULL OR NEW.slot_timezone IS NOT NULL
       OR NEW.meetup_confirmation IS NOT NULL
       OR (NEW.match_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.conversations c
                    WHERE c.id=NEW.conversation_id AND c.match_id=NEW.match_id)) THEN
      RAISE EXCEPTION 'proposal_fields_locked';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.proposer_id IS DISTINCT FROM OLD.proposer_id OR NEW.match_id IS DISTINCT FROM OLD.match_id
     OR NEW.offered_slots IS DISTINCT FROM OLD.offered_slots
     OR NEW.selected_slot IS DISTINCT FROM OLD.selected_slot
     OR NEW.slot_timezone IS DISTINCT FROM OLD.slot_timezone THEN
    RAISE EXCEPTION 'proposal_fields_locked';
  END IF;
  IF OLD.offered_slots IS NOT NULL THEN
    IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
      IF NEW.responded_by IS DISTINCT FROM OLD.responded_by OR NEW.responded_at IS DISTINCT FROM OLD.responded_at THEN
        RAISE EXCEPTION 'proposal_fields_locked';
      END IF;
    ELSIF NEW.status IS NULL OR NEW.status NOT IN ('cancelled','expired') THEN
      RAISE EXCEPTION 'proposal_error_action_forbidden';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.splove_activity_slot_client_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER aa_splove_activity_slot_client_guard
BEFORE INSERT OR UPDATE ON public.activity_proposals
FOR EACH ROW EXECUTE FUNCTION public.splove_activity_slot_client_guard();

REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.activity_proposals FROM PUBLIC, anon, authenticated;
REVOKE DELETE ON public.activity_proposals FROM PUBLIC, anon, authenticated;
-- Declencheurs du candidat de repetition.
-- Aucune creation de proposition, aucun UPDATE de donnees, aucun envoi push.
CREATE TRIGGER trg_zz_activity_proposals_guard_response
BEFORE INSERT OR UPDATE ON public.activity_proposals
FOR EACH ROW EXECUTE FUNCTION public.activity_proposals_guard_response();
CREATE TRIGGER tr_splove_notify_activity_proposal
AFTER INSERT OR UPDATE ON public.activity_proposals
FOR EACH ROW EXECUTE FUNCTION public.tr_splove_notify_activity_proposal();
REVOKE ALL ON FUNCTION public.activity_proposals_guard_response() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tr_splove_notify_activity_proposal() FROM PUBLIC, anon, authenticated;

DO $proof$
BEGIN
  IF EXISTS (SELECT 1 FROM activity_rehearsal_snapshot s
    FULL JOIN public.activity_proposals a ON a.id=s.id
    WHERE s.id IS NULL OR a.id IS NULL
       OR (to_jsonb(a) - ARRAY['meetup_confirmation','offered_slots','selected_slot','slot_timezone']) IS DISTINCT FROM s.row_before
       OR a.meetup_confirmation IS DISTINCT FROM s.confirmation)
  THEN RAISE EXCEPTION 'historical_activity_changed'; END IF;
  IF EXISTS (SELECT 1 FROM public.activity_proposals
    WHERE meetup_confirmation IS NOT NULL AND jsonb_typeof(meetup_confirmation)<>'object')
  THEN RAISE EXCEPTION 'incompatible_confirmation'; END IF;
  IF EXISTS (SELECT 1 FROM public.activity_proposal_reschedules)
  THEN RAISE EXCEPTION 'unexpected_reschedules'; END IF;
END $proof$;
-- Assert effective permissions before activation.

REVOKE EXECUTE ON FUNCTION
public.splove_upsert_notification_internal(
uuid,text,text,jsonb,boolean,timestamptz)
FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION
public.splove_dispatch_push_notification(
uuid,text,text,uuid,uuid,text,uuid,text)
FROM PUBLIC, anon, authenticated;


DO $legacy_preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc,E'\n\r\t ')) FROM pg_proc WHERE oid=to_regprocedure('public.create_activity_proposal(uuid,text,text,text,text)')) IS DISTINCT FROM '482fb943292cad9989a1db1710568c53' THEN
  RAISE EXCEPTION 'legacy_create_rpc_changed'; END IF;
END $legacy_preflight$;
CREATE OR REPLACE FUNCTION public.create_activity_proposal(p_conversation_id uuid, p_sport text, p_time_slot text, p_location text, p_note text DEFAULT NULL::text)
 RETURNS activity_proposals
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_match_id UUID;
  v_existing public.activity_proposals%ROWTYPE;
  v_row public.activity_proposals%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'auth required';
  END IF;

  SELECT c.match_id
  INTO v_match_id
  FROM public.conversations c
  JOIN public.matches m ON m.id = c.match_id
  WHERE c.id = p_conversation_id
    AND (m.user_a = v_uid OR m.user_b = v_uid)
  LIMIT 1;

  IF v_match_id IS NULL THEN
    RAISE EXCEPTION 'conversation not accessible';
  END IF;

  IF public.conversation_match_blocked(p_conversation_id) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'proposal_error_exchange_blocked';
  END IF;

  SELECT ap.*
  INTO v_existing
  FROM public.activity_proposals ap
  WHERE ap.conversation_id = p_conversation_id
    AND ap.status = 'pending'
  ORDER BY ap.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN v_existing;
  END IF;

  INSERT INTO public.activity_proposals (
    conversation_id,
    proposer_id,
    match_id,
    sport,
    time_slot,
    location,
    note,
    status,
    scheduled_at
  ) VALUES (
    p_conversation_id,
    v_uid,
    v_match_id,
    NULLIF(TRIM(p_sport), ''),
    NULLIF(TRIM(p_time_slot), ''),
    COALESCE(NULLIF(TRIM(p_location), ''), 'À définir'),
    NULLIF(TRIM(p_note), ''),
    'pending',
    NOW() + INTERVAL '48 hours'
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$function$;

DO $acl$
DECLARE s text; f regprocedure;
BEGIN
  FOREACH s IN ARRAY ARRAY[
    'public.splove_create_activity_proposal_slots(uuid,text,text,text,timestamptz[],text,uuid)',
    'public.splove_accept_activity_proposal_slot(uuid,timestamptz)',
    'public.splove_request_meetup_reschedule(uuid,timestamptz,text,text)',
    'public.splove_respond_meetup_reschedule(uuid,text)'
  ] LOOP
    f:=to_regprocedure(s);
    IF f IS NULL OR has_function_privilege('anon',f,'EXECUTE')
       OR NOT has_function_privilege('authenticated',f,'EXECUTE') THEN
      RAISE EXCEPTION 'invalid_rpc_permissions: %',s;
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated','public.activity_proposals','DELETE,TRUNCATE,TRIGGER,REFERENCES')
     OR has_table_privilege('anon','public.activity_proposals','DELETE,TRUNCATE,TRIGGER,REFERENCES')
     OR has_table_privilege('authenticated','public.activity_proposal_reschedules','INSERT,UPDATE,DELETE,TRUNCATE')
     OR has_table_privilege('anon','public.activity_proposal_reschedules','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     OR has_function_privilege('authenticated','public.splove_upsert_notification_internal(uuid,text,text,jsonb,boolean,timestamptz)','EXECUTE')
     OR has_function_privilege('anon','public.splove_upsert_notification_internal(uuid,text,text,jsonb,boolean,timestamptz)','EXECUTE')
     OR has_function_privilege('anon','public.splove_dispatch_push_notification(uuid,text,text,uuid,uuid,text,uuid,text)','EXECUTE')
     OR has_function_privilege('authenticated','public.splove_dispatch_push_notification(uuid,text,text,uuid,uuid,text,uuid,text)','EXECUTE') THEN
    RAISE EXCEPTION 'invalid_internal_permissions';
  END IF;
END $acl$;


COMMIT;
SELECT 'SPLove 183-185 APPLIQUEES - NOTIFICATIONS PROTEGEES' AS resultat;
