-- Reconciliation SPLove Test, 2026-12-27.
-- Sources: exported live definitions and ACLs; existing timestamp-without-time-zone
-- overload remains unchanged. No data backfill or new business rules.
-- Do not apply to production until migration dependencies and regression tests pass.

BEGIN;

CREATE OR REPLACE FUNCTION public.conversation_match_blocked(p_conversation_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
    SELECT CASE
        WHEN auth.role() = 'authenticated'
          OR pg_catalog.current_setting('role', true) = 'authenticated'
          OR session_user = 'authenticated'
        THEN NOT EXISTS (
            SELECT 1
            FROM public.conversations c
            JOIN public.matches m ON m.id = c.match_id
            WHERE c.id = p_conversation_id
              AND auth.uid() IN (m.user_a, m.user_b)
              AND public.profile_pair_is_blocked(
                  m.user_a, m.user_b
              ) IS FALSE
        )
        ELSE EXISTS (
            SELECT 1
            FROM public.conversations c
            JOIN public.matches m ON m.id = c.match_id
            WHERE c.id = p_conversation_id
              AND public.profile_pair_is_blocked(
                  m.user_a, m.user_b
              )
        )
    END;
$function$;

REVOKE ALL ON FUNCTION public.conversation_match_blocked(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conversation_match_blocked(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.splove_can_insert_chat_message(p_conversation_id uuid, p_message_type text, p_activity_proposal_id uuid, p_body text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_uid uuid := auth.uid();
    v_a uuid;
    v_b uuid;
    v_initiator uuid;
    v_gender_a text;
    v_gender_b text;
    v_intent_a text;
    v_intent_b text;
    v_allowed uuid;
BEGIN
    IF v_uid IS NULL THEN
        RETURN false;
    END IF;

    SELECT
        m.user_a,
        m.user_b,
        m.initiator_user,
        lower(btrim(coalesce(pa.gender::text, ''))),
        lower(btrim(coalesce(pb.gender::text, ''))),
        lower(btrim(coalesce(pa.intent::text, ''))),
        lower(btrim(coalesce(pb.intent::text, '')))
    INTO
        v_a, v_b, v_initiator,
        v_gender_a, v_gender_b,
        v_intent_a, v_intent_b
    FROM public.conversations c
    JOIN public.matches m ON m.id = c.match_id
    JOIN public.profiles pa ON pa.id = m.user_a
    JOIN public.profiles pb ON pb.id = m.user_b
    WHERE c.id = p_conversation_id;

    IF NOT FOUND OR
       (v_uid IS DISTINCT FROM v_a
        AND v_uid IS DISTINCT FROM v_b) THEN
        RETURN false;
    END IF;

    -- Proposition sportive authentique
    IF p_message_type = 'activity_proposal' THEN
        RETURN EXISTS (
            SELECT 1
            FROM public.activity_proposals ap
            WHERE ap.id = p_activity_proposal_id
              AND ap.conversation_id = p_conversation_id
              AND coalesce(ap.proposer_id, ap.proposed_by) = v_uid
              AND btrim(p_body) =
                  coalesce(nullif(btrim(ap.note), ''), 'Ça te dit ?')
        );
    END IF;

    -- Réponse structurée à une activité
    IF p_message_type = 'activity_proposal_response' THEN
        RETURN EXISTS (
            SELECT 1
            FROM public.activity_proposals ap
            WHERE ap.id = p_activity_proposal_id
              AND ap.conversation_id = p_conversation_id
              AND coalesce(ap.proposer_id, ap.proposed_by) <> v_uid
              AND (ap.responded_by IS NULL OR ap.responded_by = v_uid)
              AND (
                  (ap.status = 'accepted' AND p_body = '✅ Créneau accepté')
                  OR
                  (ap.status = 'declined' AND p_body = '❌ Créneau refusé')
              )
        );
    END IF;

    -- Coup franc : circuit serveur dédié uniquement
    IF lower(btrim(coalesce(p_message_type, ''))) = 'coup_franc' THEN
        RETURN false;
    END IF;

    -- Normalisation des genres reconnus
    v_gender_a := CASE
        WHEN v_gender_a IN (
            'femme','femmes','female','woman','women',
            'trans_female','trans-female','transfemale'
        ) THEN 'femme'
        WHEN v_gender_a IN (
            'homme','hommes','male','man','men',
            'trans_male','trans-male','transmale'
        ) THEN 'homme'
        ELSE 'other'
    END;

    v_gender_b := CASE
        WHEN v_gender_b IN (
            'femme','femmes','female','woman','women',
            'trans_female','trans-female','transfemale'
        ) THEN 'femme'
        WHEN v_gender_b IN (
            'homme','hommes','male','man','men',
            'trans_male','trans-male','transmale'
        ) THEN 'homme'
        ELSE 'other'
    END;

    -- Amical ou intentions mixtes
    IF v_intent_a <> 'amoureux'
       OR v_intent_b <> 'amoureux' THEN
        RETURN true;
    END IF;

    -- Couple femme-homme
    IF v_gender_a = 'femme' AND v_gender_b = 'homme' THEN
        v_allowed := v_a;

    ELSIF v_gender_a = 'homme' AND v_gender_b = 'femme' THEN
        v_allowed := v_b;

    -- Couple de même genre
    ELSIF v_gender_a = v_gender_b
       AND v_gender_a IN ('femme', 'homme') THEN
        v_allowed := v_initiator;

    ELSE
        RETURN true;
    END IF;

    IF v_allowed IS NULL OR v_uid = v_allowed THEN
        RETURN true;
    END IF;

    -- L'auteur autorisé a déjà initié la conversation
    RETURN EXISTS (
        SELECT 1
        FROM public.messages msg
        WHERE msg.conversation_id = p_conversation_id
          AND msg.sender_id = v_allowed
          AND lower(btrim(coalesce(msg.message_type::text, 'text')))
              NOT IN ('activity_proposal', 'activity_proposal_response')
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.splove_can_insert_chat_message(uuid, text, uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.splove_can_insert_chat_message(uuid, text, uuid, text) TO authenticated;

DROP POLICY IF EXISTS splove_chat_first_sender_guard ON public.messages;
CREATE POLICY splove_chat_first_sender_guard
    ON public.messages
    AS RESTRICTIVE
    FOR INSERT
    TO authenticated
    WITH CHECK (
        public.splove_can_insert_chat_message(
            conversation_id, message_type, activity_proposal_id, body
        )
    );

CREATE OR REPLACE FUNCTION public.activity_proposal_slot_is_precise(p_time_slot text, p_scheduled_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
    SELECT p_scheduled_at IS NOT NULL
       AND NOT public.activity_proposal_time_slot_is_vague(p_time_slot);
$function$;

CREATE OR REPLACE FUNCTION public.splove_align_activity_proposal_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
    -- Synchroniser les deux colonnes de l'auteur
    IF NEW.proposed_by IS NULL THEN
        NEW.proposed_by := NEW.proposer_id;

    ELSIF NEW.proposer_id IS NULL THEN
        NEW.proposer_id := NEW.proposed_by;

    ELSIF NEW.proposed_by IS DISTINCT FROM NEW.proposer_id THEN
        RAISE EXCEPTION 'activity_proposal_author_mismatch'
            USING ERRCODE = '23514';
    END IF;

    -- Compléter les colonnes du lieu si nécessaire
    IF nullif(btrim(NEW.place), '') IS NULL THEN
        NEW.place := coalesce(
            nullif(btrim(NEW.location), ''),
            'À définir'
        );
    END IF;

    IF nullif(btrim(NEW.location), '') IS NULL THEN
        NEW.location := NEW.place;
    END IF;

    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_aa_activity_proposals_align_fields ON public.activity_proposals;
CREATE TRIGGER trg_aa_activity_proposals_align_fields
    BEFORE INSERT ON public.activity_proposals
    FOR EACH ROW
    EXECUTE FUNCTION public.splove_align_activity_proposal_fields();

COMMIT;
