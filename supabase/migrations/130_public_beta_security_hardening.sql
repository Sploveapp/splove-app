-- Bêta publique gratuite : révoquer les RPC mock / attribution premium côté client.
-- Aucune attribution premium ne doit être réalisée directement par le client (PostgREST).
-- Les fonctions restent disponibles pour service_role (tests locaux / Edge Functions futures).

-- ---------------------------------------------------------------------------
-- 1. REVOKE EXECUTE — achats mock et crédits
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'splove_complete_mock_purchase',
        'splove_grant_credit',
        'activate_beta_undo_swipe_return',
        'splove_activate_feature'
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;
END $$;

COMMENT ON FUNCTION public.splove_complete_mock_purchase(text) IS
  'Placeholder IAP — EXECUTE réservé service_role ; jamais appeler depuis le client en bêta publique.';

COMMENT ON FUNCTION public.splove_grant_credit(text, int, text, uuid, jsonb) IS
  'Grant crédits — EXECUTE réservé service_role après vérification reçu store.';

COMMENT ON FUNCTION public.activate_beta_undo_swipe_return() IS
  'Undo bêta legacy — EXECUTE réservé service_role.';

-- ---------------------------------------------------------------------------
-- 2. profile_boosts — pas d''insertion directe payante par l''utilisateur
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "profile_boosts_insert_own" ON public.profile_boosts;

COMMENT ON TABLE public.profile_boosts IS
  'Boosts visibilité — insertion réservée au backend (service_role) ; pas d''auto-grant client.';

-- ---------------------------------------------------------------------------
-- 3. Modération serveur renforcée — messages texte (table messages)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_message_body_safety()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  b text;
  norm text;
  v_uid uuid;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'SPLove: action non autorisée.' USING ERRCODE = '42501';
  END IF;

  IF NEW.sender_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'SPLove: expéditeur non autorisé.' USING ERRCODE = '42501';
  END IF;

  b := trim(coalesce(NEW.body, ''));
  IF length(b) = 0 THEN
    RAISE EXCEPTION 'SPLove: message vide.' USING ERRCODE = '23514';
  END IF;

  IF length(b) > 2000 THEN
    RAISE EXCEPTION 'SPLove: message trop long.' USING ERRCODE = '23514';
  END IF;

  -- Normalisation légère anti-contournement (espaces / zero-width)
  norm := lower(regexp_replace(b, '\s+', ' ', 'g'));
  norm := translate(norm, chr(8203) || chr(8204) || chr(8205) || chr(65279), '');

  NEW.body := b;

  IF norm ~* '(https?://|www\.)' THEN
    RAISE EXCEPTION 'SPLove: contenu non autorisé dans les messages.' USING ERRCODE = '23514';
  END IF;
  IF norm ~* '\m[\w.-]+\.(com|fr|net|io|org|me|gg|ly|co|app|link)\M' THEN
    RAISE EXCEPTION 'SPLove: contenu non autorisé dans les messages.' USING ERRCODE = '23514';
  END IF;
  IF norm ~* '(wa\.me|t\.me|discord\.gg|telegram\.me|instagram\.com|tiktok\.com|onlyfans\.com)' THEN
    RAISE EXCEPTION 'SPLove: contenu non autorisé dans les messages.' USING ERRCODE = '23514';
  END IF;
  IF norm ~* '(instagram|whatsapp|telegram|snapchat|tiktok|discord|onlyfans|only\s*fans)' THEN
    RAISE EXCEPTION 'SPLove: contenu non autorisé dans les messages.' USING ERRCODE = '23514';
  END IF;
  IF norm ~* '(escort|prostitution|paypal|virement|western union|venmo|bitcoin|btc)' THEN
    RAISE EXCEPTION 'SPLove: contenu non autorisé dans les messages.' USING ERRCODE = '23514';
  END IF;
  IF b ~ '\d{7,}' THEN
    RAISE EXCEPTION 'SPLove: contenu non autorisé dans les messages.' USING ERRCODE = '23514';
  END IF;
  IF norm ~* '@(gmail|hotmail|icloud|yahoo|outlook)\b' THEN
    RAISE EXCEPTION 'SPLove: contenu non autorisé dans les messages.' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.enforce_message_body_safety() IS
  'Modération serveur messages : expéditeur, vide, longueur max 2000, liens/réseaux/coordonnées évidentes.';

DO $$
BEGIN
  IF to_regclass('public.messages') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_messages_body_safety ON public.messages;
    CREATE TRIGGER trg_messages_body_safety
      BEFORE INSERT ON public.messages
      FOR EACH ROW
      WHEN (coalesce(NEW.message_type, 'text') = 'text')
      EXECUTE FUNCTION public.enforce_message_body_safety();
  END IF;
  IF to_regclass('public.conversation_messages') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_conversation_messages_body_safety ON public.conversation_messages;
    CREATE TRIGGER trg_conversation_messages_body_safety
      BEFORE INSERT ON public.conversation_messages
      FOR EACH ROW
      EXECUTE FUNCTION public.enforce_message_body_safety();
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Vérifications documentées (à exécuter manuellement en local)
-- ---------------------------------------------------------------------------
-- SET ROLE authenticated;
-- SELECT public.splove_complete_mock_purchase('boost_30m'); -- doit échouer (permission denied)
-- INSERT INTO public.profile_boosts (profile_id, starts_at, ends_at) VALUES (auth.uid(), now(), now() + interval '30 minutes'); -- doit échouer (no policy)
