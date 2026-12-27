-- 185 — Notifications spécifiques à l'acceptation / au refus d'une modification.
-- À appliquer après 184. Aucun changement de la logique de rendez-vous ni historique réécrit.
BEGIN;

-- Arrêt explicite si le trigger existant a évolué depuis l'audit.
DO $preflight$
BEGIN
  IF (SELECT btrim(p.prosrc, E'\n\r\t ') FROM pg_catalog.pg_proc p
      WHERE p.oid = 'public.tr_splove_notify_activity_proposal()'::regprocedure)
      IS DISTINCT FROM btrim($expected$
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
  IF TG_OP = 'INSERT' THEN
    v_peer := public.splove_conversation_peer(NEW.conversation_id, NEW.proposer_id);
    IF v_peer IS NULL OR v_peer = NEW.proposer_id THEN
      RETURN NEW;
    END IF;

    v_name := public.splove_profile_first_name(NEW.proposer_id);
    v_place := COALESCE(NULLIF(TRIM(NEW.place), ''), NULLIF(TRIM(NEW.location), ''), '');
    v_route := '/chat/' || NEW.conversation_id::text;

    IF NEW.counter_of IS NOT NULL THEN
      PERFORM public.splove_upsert_notification(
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
      PERFORM public.splove_upsert_notification(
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
        PERFORM public.splove_upsert_notification(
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

    IF v_new_meetup IS DISTINCT FROM v_old_meetup
       AND coalesce(v_new_meetup->>'status', '') = 'confirmed' THEN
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
        PERFORM public.splove_upsert_notification(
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
$expected$, E'\n\r\t ') THEN
    RAISE EXCEPTION 'migration_185_notification_trigger_changed';
  END IF;
  IF to_regclass('public.activity_proposal_reschedules') IS NULL THEN
    RAISE EXCEPTION 'migration_184_required';
  END IF;
END;
$preflight$;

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
  IF TG_OP = 'INSERT' THEN
    v_peer := public.splove_conversation_peer(NEW.conversation_id, NEW.proposer_id);
    IF v_peer IS NULL OR v_peer = NEW.proposer_id THEN
      RETURN NEW;
    END IF;

    v_name := public.splove_profile_first_name(NEW.proposer_id);
    v_place := COALESCE(NULLIF(TRIM(NEW.place), ''), NULLIF(TRIM(NEW.location), ''), '');
    v_route := '/chat/' || NEW.conversation_id::text;

    IF NEW.counter_of IS NOT NULL THEN
      PERFORM public.splove_upsert_notification(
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
      PERFORM public.splove_upsert_notification(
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
        PERFORM public.splove_upsert_notification(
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

    IF v_new_meetup IS DISTINCT FROM v_old_meetup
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
        PERFORM public.splove_upsert_notification(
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

  PERFORM public.splove_upsert_notification(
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

COMMIT;
