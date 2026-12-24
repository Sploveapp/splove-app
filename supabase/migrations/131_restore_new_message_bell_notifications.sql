-- Restaure les notifications cloche par message chat (supprimées en 107).
-- Une notification `new_message` par INSERT message (dedupe: new_message:<message_id>).

CREATE OR REPLACE FUNCTION public.tr_splove_notify_new_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_peer uuid;
  v_name text;
  v_mt text;
BEGIN
  IF to_regclass('public.messages') IS NULL THEN
    RETURN NEW;
  END IF;

  v_mt := lower(coalesce(NEW.message_type, 'text'));
  IF v_mt IN ('activity_proposal', 'activity_proposal_response') THEN
    RETURN NEW;
  END IF;

  v_peer := public.splove_conversation_peer(NEW.conversation_id, NEW.sender_id);
  IF v_peer IS NULL OR v_peer = NEW.sender_id THEN
    RETURN NEW;
  END IF;

  v_name := public.splove_profile_first_name(NEW.sender_id);

  PERFORM public.splove_upsert_notification_internal(
    v_peer,
    'new_message',
    'new_message:' || NEW.id::text,
    jsonb_build_object(
      'route', '/chat/' || NEW.conversation_id::text,
      'conversation_id', NEW.conversation_id,
      'message_id', NEW.id,
      'sender_user_id', NEW.sender_id,
      'recipient_user_id', v_peer,
      'actor_id', NEW.sender_id,
      'actor_name', v_name
    ),
    true,
    NEW.created_at
  );

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.messages') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS tr_splove_notify_new_message ON public.messages;
    CREATE TRIGGER tr_splove_notify_new_message
      AFTER INSERT ON public.messages
      FOR EACH ROW
      EXECUTE FUNCTION public.tr_splove_notify_new_message();
  END IF;
END;
$$;

COMMENT ON FUNCTION public.tr_splove_notify_new_message() IS
  'Notification cloche destinataire à chaque message texte (dedupe par message_id).';
