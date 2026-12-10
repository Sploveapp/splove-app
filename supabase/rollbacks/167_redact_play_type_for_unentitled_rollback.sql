-- Retour arrière de la migration 167.
-- Ce fichier n'est pas dans supabase/migrations : un db push ne le lance pas.
-- Il ne supprime aucun like, match, message, achat ni profil.
-- Il réécrit le play_type et la dedupe_key exactement tels qu'archivés,
-- puis rend de nouveau le SELECT de likes.play_type aux clients.
-- L'archive est conservée après restauration.

DROP TRIGGER IF EXISTS trg_splove_strip_play_type ON public.in_app_notifications;

UPDATE public.in_app_notifications n
SET
  payload = CASE
    WHEN a.play_type IS NOT NULL THEN
      jsonb_set(COALESCE(n.payload, '{}'::jsonb), '{play_type}', to_jsonb(a.play_type), true)
    ELSE n.payload
  END,
  dedupe_key = COALESCE(a.dedupe_key, n.dedupe_key)
FROM public.notification_play_type_archive a
WHERE a.notification_id = n.id;

-- Définition de splove_upsert_notification telle que livrée par la migration 136,
-- sans le court-circuit new_like / Play.
CREATE OR REPLACE FUNCTION public.splove_upsert_notification(
  p_user_id uuid,
  p_kind text,
  p_dedupe_key text DEFAULT NULL,
  p_payload jsonb DEFAULT '{}'::jsonb,
  p_exempt_daily_cap boolean DEFAULT true,
  p_event_at timestamptz DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF pg_trigger_depth() = 0
     AND auth.uid() IS NOT NULL
     AND p_user_id IS DISTINCT FROM auth.uid() THEN
    IF coalesce(p_payload->>'actor_id', '') IS DISTINCT FROM auth.uid()::text THEN
      RETURN;
    END IF;
  END IF;

  PERFORM public.splove_upsert_notification_internal(
    p_user_id, p_kind, p_dedupe_key, p_payload, p_exempt_daily_cap, p_event_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.splove_upsert_notification(uuid, text, text, jsonb, boolean, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.splove_upsert_notification(uuid, text, text, jsonb, boolean, timestamptz) TO authenticated;

GRANT SELECT ON TABLE public.likes TO anon;
GRANT SELECT ON TABLE public.likes TO authenticated;

DROP FUNCTION IF EXISTS public.splove_backfill_my_play_notifications();
DROP FUNCTION IF EXISTS public.splove_visible_play_between(uuid);
DROP FUNCTION IF EXISTS public.splove_visible_play_types(uuid[]);
DROP FUNCTION IF EXISTS public.splove_i_can_read_received_plays();
DROP FUNCTION IF EXISTS public.splove_can_read_received_plays(uuid);
DROP FUNCTION IF EXISTS public.splove_strip_play_type_from_notification();
