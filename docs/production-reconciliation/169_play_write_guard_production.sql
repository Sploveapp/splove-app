BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
CREATE OR REPLACE FUNCTION public.splove_can_read_received_plays(p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    COALESCE(public.discover_user_has_splove_plus(p_uid), false)
    OR EXISTS (
      SELECT 1
      FROM public.user_entitlements e
      WHERE e.user_id = p_uid
        AND e.feature_key = 'play'
        AND (e.expires_at IS NULL OR e.expires_at > now())
    );
$$;

COMMENT ON FUNCTION public.splove_can_read_received_plays(uuid) IS
  'Vrai si SPLove+ (discover_user_has_splove_plus : abo actif, bêta, parrainage non expiré) ou entitlement play non expiré. Réservé au service_role.';

REVOKE ALL ON FUNCTION public.splove_can_read_received_plays(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_can_read_received_plays(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.splove_can_read_received_plays(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.splove_can_read_received_plays(uuid) TO service_role;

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



CREATE TRIGGER trg_splove_enforce_premium_play_entitlement
BEFORE INSERT OR UPDATE ON public.likes
FOR EACH ROW
EXECUTE FUNCTION public.splove_enforce_premium_play_entitlement_on_like();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE COALESCE(public.user_has_feature(p.id, 'play'), false)
      IS DISTINCT FROM public.splove_can_send_premium_play(p.id)
  ) THEN
    RAISE EXCEPTION 'PLAY_RIGHTS_MISMATCH';
  END IF;
END $$;

COMMIT;
