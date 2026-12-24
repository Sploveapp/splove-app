-- Bloque l'envoi d'intentions Play premium sans droit actif (Play ou SPLove+).
-- Ne modifie pas le masquage destinataire de la migration 167.
-- Prérequis : 167 (splove_can_read_received_plays), 160 (create_like_and_get_result courant).

-- ---------------------------------------------------------------------------
-- 1. Droit d'envoi : catalogue Play actif + même signal que la lecture reçue
--    (SPLove+ ou entitlement play non expiré — splove_can_read_received_plays).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_can_send_premium_play(p_uid uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_feature_active boolean;
BEGIN
  IF p_uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT f.is_active
  INTO v_feature_active
  FROM public.features f
  WHERE f.key = 'play'
  LIMIT 1;

  IF NOT FOUND OR v_feature_active IS DISTINCT FROM true THEN
    RETURN false;
  END IF;

  RETURN COALESCE(public.splove_can_read_received_plays(p_uid), false);
END;
$$;

COMMENT ON FUNCTION public.splove_can_send_premium_play(uuid) IS
  'true si la feature play est active et (SPLove+ ou entitlement play non expiré), aligné sur user_has_feature(''play'') pour un uid donné.';

REVOKE ALL ON FUNCTION public.splove_can_send_premium_play(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_can_send_premium_play(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.splove_can_send_premium_play(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.splove_can_send_premium_play(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.splove_like_play_type_is_premium(p_play_type text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT lower(btrim(coalesce(p_play_type, ''))) IN ('warmup', 'training', 'match', 'victory');
$$;

COMMENT ON FUNCTION public.splove_like_play_type_is_premium(text) IS
  'true pour warmup, training, match, victory (hors classic / vide / null).';

REVOKE ALL ON FUNCTION public.splove_like_play_type_is_premium(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.splove_like_play_type_is_premium(text) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. CHECK play_type : valeurs canoniques (aligné trigger ; historique NULL conservé)
-- ---------------------------------------------------------------------------
ALTER TABLE public.likes DROP CONSTRAINT IF EXISTS likes_play_type_check;

ALTER TABLE public.likes
  ADD CONSTRAINT likes_play_type_check
  CHECK (
    play_type IS NULL
    OR (
      btrim(play_type) <> ''
      AND lower(btrim(play_type)) IN ('classic', 'warmup', 'training', 'match', 'victory')
    )
  );

COMMENT ON CONSTRAINT likes_play_type_check ON public.likes IS
  'Play canonique lower(trim). NULL = classique historique. Aucune valeur hors liste.';

-- ---------------------------------------------------------------------------
-- 3. Garde universelle INSERT / UPDATE (play_type, liker, liked — contournement REST)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_enforce_premium_play_entitlement_on_like()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_liker uuid;
  v_play_norm text;
  v_old_premium boolean;
  v_new_premium boolean;
  v_has_liker_id boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF coalesce(auth.jwt() ->> 'role', '') = 'service_role' THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'likes'
      AND column_name = 'liker_id'
  ) INTO v_has_liker_id;

  IF NEW.play_type IS NOT NULL AND btrim(NEW.play_type) <> '' THEN
    v_play_norm := lower(btrim(NEW.play_type));
    IF v_play_norm NOT IN ('classic', 'warmup', 'training', 'match', 'victory') THEN
      RAISE EXCEPTION USING MESSAGE = 'PLAY_TYPE_INVALID', ERRCODE = 'P0001';
    END IF;
    NEW.play_type := v_play_norm;
  ELSIF NEW.play_type IS NOT NULL AND btrim(NEW.play_type) = '' THEN
    NEW.play_type := NULL;
  END IF;

  v_old_premium :=
    TG_OP = 'UPDATE' AND public.splove_like_play_type_is_premium(OLD.play_type);
  v_new_premium := public.splove_like_play_type_is_premium(NEW.play_type);

  IF TG_OP = 'UPDATE' AND (v_old_premium OR v_new_premium) THEN
    IF v_has_liker_id THEN
      IF OLD.liker_id IS DISTINCT FROM NEW.liker_id
         OR OLD.liked_id IS DISTINCT FROM NEW.liked_id THEN
        RAISE EXCEPTION USING MESSAGE = 'PLAY_LIKE_IDENTITY_IMMUTABLE', ERRCODE = 'P0001';
      END IF;
    ELSE
      IF OLD.from_user IS DISTINCT FROM NEW.from_user
         OR OLD.to_user IS DISTINCT FROM NEW.to_user THEN
        RAISE EXCEPTION USING MESSAGE = 'PLAY_LIKE_IDENTITY_IMMUTABLE', ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;

  IF NOT v_new_premium THEN
    RETURN NEW;
  END IF;

  IF v_has_liker_id THEN
    v_liker := NEW.liker_id;
  ELSE
    v_liker := NEW.from_user;
  END IF;

  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'PLAY_ENTITLEMENT_REQUIRED', ERRCODE = 'P0001';
  END IF;

  IF v_liker IS NULL OR v_liker IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION USING MESSAGE = 'PLAY_ENTITLEMENT_REQUIRED', ERRCODE = 'P0001';
  END IF;

  IF NOT public.splove_can_send_premium_play(v_liker) THEN
    RAISE EXCEPTION USING MESSAGE = 'PLAY_ENTITLEMENT_REQUIRED', ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.splove_enforce_premium_play_entitlement_on_like() IS
  'Premium : droit Play/SPLove+, JWT authentifié = liker, identités immuables. service_role exempté.';

REVOKE ALL ON FUNCTION public.splove_enforce_premium_play_entitlement_on_like() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_enforce_premium_play_entitlement_on_like() FROM anon;
REVOKE ALL ON FUNCTION public.splove_enforce_premium_play_entitlement_on_like() FROM authenticated;

DROP TRIGGER IF EXISTS trg_splove_enforce_premium_play_entitlement ON public.likes;
CREATE TRIGGER trg_splove_enforce_premium_play_entitlement
  BEFORE INSERT OR UPDATE
  ON public.likes
  FOR EACH ROW
  EXECUTE FUNCTION public.splove_enforce_premium_play_entitlement_on_like();

-- ---------------------------------------------------------------------------
-- 4. create_like_and_get_result — contrôle serveur avant toute écriture premium
--    (copie 160 + garde entitlement ; likes classiques inchangés)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_like_and_get_result(
  p_liked_id uuid,
  p_play_type text DEFAULT NULL
)
RETURNS TABLE (
  like_created boolean,
  is_match boolean,
  match_id uuid,
  conversation_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  me uuid := auth.uid();
  reciprocal boolean := false;
  ua uuid;
  ub uuid;
  mid uuid;
  cid uuid;
  me_profile_json jsonb;
  me_profile_completed boolean;
  me_is_active boolean;
  me_is_paused boolean;
  me_is_banned boolean;
  me_deleted_at text;
  target_profile_json jsonb;
  target_is_active boolean;
  target_is_paused boolean;
  target_is_banned boolean;
  target_deleted_at text;
  v_play text;
  v_prev_play text;
  v_name text;
BEGIN
  IF me IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_liked_id IS NULL OR p_liked_id = me THEN
    RAISE EXCEPTION 'Invalid liked user';
  END IF;

  v_play := lower(trim(coalesce(p_play_type, 'classic')));
  IF v_play NOT IN ('classic', 'warmup', 'training', 'match', 'victory') THEN
    v_play := 'classic';
  END IF;

  IF v_play IS DISTINCT FROM 'classic' AND NOT public.splove_can_send_premium_play(me) THEN
    RAISE EXCEPTION USING MESSAGE = 'PLAY_ENTITLEMENT_REQUIRED', ERRCODE = 'P0001';
  END IF;

  SELECT to_jsonb(p)
  INTO me_profile_json
  FROM public.profiles p
  WHERE p.id = me;

  me_profile_completed := COALESCE((me_profile_json ->> 'profile_completed')::boolean, false);
  me_is_active := COALESCE((me_profile_json ->> 'is_active')::boolean, true);
  me_is_paused := COALESCE((me_profile_json ->> 'is_paused')::boolean, false);
  me_is_banned := COALESCE((me_profile_json ->> 'is_banned')::boolean, false);
  me_deleted_at := NULLIF(COALESCE(me_profile_json ->> 'deleted_at', ''), '');

  IF me_profile_json IS NULL
     OR me_profile_completed IS DISTINCT FROM true
     OR me_is_active IS DISTINCT FROM true
     OR me_is_paused IS DISTINCT FROM false
     OR me_is_banned IS DISTINCT FROM false
     OR me_deleted_at IS NOT NULL
  THEN
    RAISE EXCEPTION USING MESSAGE = 'PROFILE_NOT_ALLOWED', ERRCODE = 'P0001';
  END IF;

  SELECT to_jsonb(p)
  INTO target_profile_json
  FROM public.profiles p
  WHERE p.id = p_liked_id;

  target_is_active := COALESCE((target_profile_json ->> 'is_active')::boolean, true);
  target_is_paused := COALESCE((target_profile_json ->> 'is_paused')::boolean, false);
  target_is_banned := COALESCE((target_profile_json ->> 'is_banned')::boolean, false);
  target_deleted_at := NULLIF(COALESCE(target_profile_json ->> 'deleted_at', ''), '');

  IF target_profile_json IS NULL
     OR target_is_active IS DISTINCT FROM true
     OR target_is_paused IS DISTINCT FROM false
     OR target_is_banned IS DISTINCT FROM false
     OR target_deleted_at IS NOT NULL
  THEN
    RAISE EXCEPTION USING MESSAGE = 'PROFILE_NOT_ALLOWED', ERRCODE = 'P0001';
  END IF;

  SELECT l.play_type INTO v_prev_play
  FROM public.likes l
  WHERE l.liker_id = me AND l.liked_id = p_liked_id;

  IF v_play = 'classic' THEN
    INSERT INTO public.likes (liker_id, liked_id)
    VALUES (me, p_liked_id)
    ON CONFLICT (liker_id, liked_id) DO NOTHING;
  ELSE
    INSERT INTO public.likes (liker_id, liked_id, play_type)
    VALUES (me, p_liked_id, v_play)
    ON CONFLICT (liker_id, liked_id) DO UPDATE SET
      play_type = EXCLUDED.play_type
    WHERE public.likes.play_type IS DISTINCT FROM EXCLUDED.play_type;
  END IF;

  IF v_play IS DISTINCT FROM 'classic' AND (v_prev_play IS NULL OR v_prev_play IS DISTINCT FROM v_play) THEN
    SELECT EXISTS (
      SELECT 1 FROM public.likes WHERE liker_id = p_liked_id AND liked_id = me
    ) INTO reciprocal;

    IF NOT reciprocal THEN
      v_name := public.splove_profile_first_name(me);
      PERFORM public.splove_upsert_notification(
        p_liked_id,
        'play_sent',
        'play_sent:' || me::text || ':' || v_play,
        jsonb_build_object(
          'route', '/likes-you',
          'actor_id', me,
          'actor_name', v_name,
          'play_type', v_play
        ),
        true
      );
      IF EXISTS (
        SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'splove_dispatch_push_notification'
      ) THEN
        PERFORM public.splove_dispatch_push_notification(
          p_liked_id, 'play_sent', '/likes-you', NULL, me, v_play, NULL
        );
      END IF;
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.likes WHERE liker_id = p_liked_id AND liked_id = me
  ) INTO reciprocal;

  IF NOT reciprocal THEN
    RETURN QUERY SELECT true, false, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;

  ua := LEAST(me, p_liked_id);
  ub := GREATEST(me, p_liked_id);

  INSERT INTO public.matches (id, user_a, user_b, initiator_user, status, expires_at)
  VALUES (gen_random_uuid(), ua, ub, me, 'active', NOW() + INTERVAL '48 hours')
  ON CONFLICT (user_a, user_b) DO NOTHING;

  SELECT m.id INTO mid
  FROM public.matches m
  WHERE m.user_a = ua AND m.user_b = ub
  LIMIT 1;

  IF mid IS NULL THEN
    RETURN QUERY SELECT true, false, NULL::uuid, NULL::uuid;
    RETURN;
  END IF;

  SELECT c.id INTO cid
  FROM public.conversations c
  WHERE c.match_id = mid
  LIMIT 1;

  IF cid IS NULL THEN
    cid := gen_random_uuid();
    INSERT INTO public.conversations (id, match_id)
    VALUES (cid, mid);
  END IF;

  PERFORM public.splove_link_coup_franc_on_match(ua, ub, mid, cid);

  RETURN QUERY SELECT true, true, mid, cid;
END;
$$;

COMMENT ON FUNCTION public.create_like_and_get_result(uuid, text) IS
  'Like RPC avec SPLove Play. Refuse un profil cible inactif, en pause, banni ou supprimé. Rattache Coup franc au match si présent. Premium exige Play ou SPLove+ actif (PLAY_ENTITLEMENT_REQUIRED).';

GRANT EXECUTE ON FUNCTION public.create_like_and_get_result(uuid, text) TO authenticated;