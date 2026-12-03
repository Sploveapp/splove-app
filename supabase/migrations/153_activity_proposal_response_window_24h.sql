-- Délai de réponse d'une proposition de créneau : 24 heures à partir de created_at.
-- N'altère pas la fenêtre de conversation (48 h), ni les likes, matchs ou messages.
-- N'écrit aucune ligne existante. Le trigger ne s'applique qu'aux écritures futures.
-- Ne pas appliquer en production sans autorisation explicite.
-- Appliquer ce fichier seul. Ne pas lancer supabase db push : il appliquerait aussi la 152.
--
-- Le déblocage d'un ancien créneau pending vague ou hors délai est fait par le
-- trigger, en SECURITY DEFINER. La production n'a pas de politique RLS UPDATE :
-- un UPDATE lancé par l'utilisateur ne voit aucune ligne. Aucune politique
-- UPDATE n'est ajoutée. Le droit EXECUTE ne permet pas d'appeler cette fonction
-- hors trigger, ni de modifier un rendez-vous accepté ou un créneau précis
-- encore dans les 24 heures.
-- search_path place pg_catalog avant public et pg_temp en dernier, pour
-- qu'une fonction temporaire de session ne puisse pas remplacer now().
-- Les comparaisons du délai de 24 h utilisent clock_timestamp() : now()
-- reste figé au début de la transaction, y compris pendant l'attente d'un verrou.

CREATE OR REPLACE FUNCTION public.activity_proposal_time_slot_is_vague(p_time_slot text)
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

COMMENT ON FUNCTION public.activity_proposal_time_slot_is_vague(text) IS
  'Vrai si le libellé n''a pas de date et d''heure précises.';

CREATE OR REPLACE FUNCTION public.activity_proposal_slot_is_precise(
  p_time_slot text,
  p_scheduled_at timestamp without time zone
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT p_scheduled_at IS NOT NULL
    AND NOT public.activity_proposal_time_slot_is_vague(p_time_slot);
$$;

COMMENT ON FUNCTION public.activity_proposal_slot_is_precise(text, timestamp without time zone) IS
  'Vrai seulement si scheduled_at porte une date et une heure, et si time_slot n''est pas un libellé vague.';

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
$$;

COMMENT ON FUNCTION public.activity_proposals_guard_response() IS
  'Bloque l''acceptation d''un créneau vague ou après 24 h. Expire, pour un participant, les pending/proposed vagues ou hors délai de la même conversation afin de libérer l''index unique. Une ligne accepted, declined, cancelled ou expired ne peut plus recevoir de nouvelle réponse.';

DROP TRIGGER IF EXISTS trg_activity_proposals_guard_response ON public.activity_proposals;
DROP TRIGGER IF EXISTS trg_zz_activity_proposals_guard_response ON public.activity_proposals;

CREATE TRIGGER trg_zz_activity_proposals_guard_response
  BEFORE INSERT OR UPDATE ON public.activity_proposals
  FOR EACH ROW
  EXECUTE FUNCTION public.activity_proposals_guard_response();

CREATE OR REPLACE FUNCTION public.cancel_activity_proposal(p_proposal_id uuid)
RETURNS public.activity_proposals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_prev public.activity_proposals%ROWTYPE;
  v_row public.activity_proposals%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR p_proposal_id IS NULL THEN
    RAISE EXCEPTION 'proposal_error_only_author_cancel' USING ERRCODE = 'P0001';
  END IF;

  -- La ligne reste verrouillée jusqu'à la fin de la transaction. Si une
  -- acceptation, un refus ou une expiration est déjà en cours, il se
  -- termine avant cette lecture, qui voit alors le statut commis.
  SELECT ap.*
  INTO v_prev
  FROM public.activity_proposals ap
  WHERE ap.id = p_proposal_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_prev.status NOT IN ('pending', 'proposed')
  THEN
    RETURN NULL;
  END IF;

  IF v_prev.proposer_id IS DISTINCT FROM v_uid
     OR NOT EXISTS (
       SELECT 1
       FROM public.conversations AS c
       JOIN public.matches AS m ON m.id = c.match_id
       WHERE c.id = v_prev.conversation_id
         AND (m.user_a = v_uid OR m.user_b = v_uid)
     )
  THEN
    RAISE EXCEPTION 'proposal_error_only_author_cancel' USING ERRCODE = 'P0001';
  END IF;

  IF NOT public.activity_proposal_slot_is_precise(v_prev.time_slot, v_prev.scheduled_at) THEN
    RAISE EXCEPTION 'proposal_slot_not_precise' USING ERRCODE = 'P0001';
  END IF;

  IF v_prev.created_at IS NULL
     OR v_prev.created_at + INTERVAL '24 hours' <= pg_catalog.clock_timestamp()
  THEN
    RAISE EXCEPTION 'proposal_response_window_closed' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.activity_proposals AS ap
  SET
    status = 'cancelled',
    responded_by = v_uid,
    responded_at = pg_catalog.now()
  WHERE ap.id = v_prev.id
    AND ap.status IN ('pending', 'proposed')
    AND ap.proposer_id = v_uid
    AND ap.created_at IS NOT NULL
    AND ap.created_at + INTERVAL '24 hours' > pg_catalog.clock_timestamp()
    AND public.activity_proposal_slot_is_precise(ap.time_slot, ap.scheduled_at)
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN v_row;
END;
$$;

COMMENT ON FUNCTION public.cancel_activity_proposal(uuid) IS
  'Annule la proposition pending de son auteur. Verrouille la ligne, puis n''écrit que si elle est encore pending ou proposed, précise, et dans les 24 h. Sans droit UPDATE direct.';

REVOKE ALL ON FUNCTION public.activity_proposal_time_slot_is_vague(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.activity_proposal_slot_is_precise(text, timestamp without time zone) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.activity_proposals_guard_response() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.activity_proposals_guard_response() FROM anon;
REVOKE ALL ON FUNCTION public.cancel_activity_proposal(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancel_activity_proposal(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.cancel_activity_proposal(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.activity_proposals_guard_response() TO authenticated;
GRANT EXECUTE ON FUNCTION public.activity_proposals_guard_response() TO service_role;
