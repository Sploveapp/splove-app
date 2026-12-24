-- SPLove 151 — unifier feature_activations et préparer les 5 achats unitaires.
-- Ne réaccorde pas splove_activate_feature, splove_grant_credit ni splove_complete_mock_purchase.
-- Ne modifie pas Play, Destination, Lieux communs ni Rappel intelligent.
--
-- Schémas connus, réunis ici :
--   092/093/096 : started_at, expires_at (classement Discover lit expires_at)
--   140+ et l'écran SPLove+ : starts_at, ends_at, status
-- Si la table n'a ni ends_at ni expires_at, la migration s'arrête avant tout ALTER.

-- ---------------------------------------------------------------------------
-- 0. Garde-fou : ne pas inventer un schéma inconnu
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_unknown text;
BEGIN
  IF to_regclass('public.feature_activations') IS NULL THEN
    RAISE EXCEPTION
      'SCHEMA: public.feature_activations absente — arrêt sans création parallèle';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'feature_activations'
      AND column_name IN ('ends_at', 'expires_at')
  ) THEN
    RAISE EXCEPTION
      'SCHEMA: feature_activations n''a ni ends_at ni expires_at — forme inconnue, arrêt';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'discover_user_has_splove_plus'
  ) THEN
    RAISE EXCEPTION
      'SCHEMA: public.discover_user_has_splove_plus absente — arrêt';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name = 'undo_swipe_credits'
  ) OR NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name = 'second_chance_credits'
  ) OR NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name = 'ghost_move_visible'
  ) THEN
    RAISE EXCEPTION
      'SCHEMA: profiles.undo_swipe_credits, second_chance_credits ou ghost_move_visible absent — arrêt';
  END IF;

  SELECT string_agg(c.column_name, ', ' ORDER BY c.column_name)
  INTO v_unknown
  FROM information_schema.columns c
  WHERE c.table_schema = 'public'
    AND c.table_name = 'feature_activations'
    AND c.is_nullable = 'NO'
    AND c.column_default IS NULL
    AND c.column_name NOT IN (
      'id',
      'user_id',
      'feature_type',
      'started_at',
      'starts_at',
      'expires_at',
      'ends_at',
      'status',
      'metadata',
      'created_at'
    );

  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION
      'SCHEMA: feature_activations a des colonnes NOT NULL inconnues (%) — arrêt',
      v_unknown;
  END IF;
END $$;
-- ---------------------------------------------------------------------------
-- 1. Colonnes manquantes, sans renommer ni supprimer les anciennes
-- ---------------------------------------------------------------------------
ALTER TABLE public.feature_activations
  ADD COLUMN IF NOT EXISTS starts_at timestamptz,
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS ends_at timestamptz,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS status text,
  ADD COLUMN IF NOT EXISTS metadata jsonb;
-- Stratégie d'unification :
--   - un seul horodatage renseigné : le recopier vers l'autre (la fenêtre ne raccourcit pas) ;
--   - ends_at ET expires_at déjà renseignés, même s'ils diffèrent : ne pas y toucher.
-- Le feed lit ends_at. Cette durée effective reste donc celle déjà en base.
UPDATE public.feature_activations
SET ends_at = expires_at
WHERE ends_at IS NULL
  AND expires_at IS NOT NULL;
UPDATE public.feature_activations
SET expires_at = ends_at
WHERE expires_at IS NULL
  AND ends_at IS NOT NULL;
UPDATE public.feature_activations
SET starts_at = COALESCE(starts_at, started_at, created_at, now())
WHERE starts_at IS NULL;
UPDATE public.feature_activations
SET started_at = COALESCE(started_at, starts_at, created_at, now())
WHERE started_at IS NULL;
UPDATE public.feature_activations
SET status = 'active'
WHERE status IS NULL
   OR btrim(status) = '';
UPDATE public.feature_activations
SET metadata = '{}'::jsonb
WHERE metadata IS NULL;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.feature_activations
    WHERE ends_at IS NULL
      AND expires_at IS NULL
  ) THEN
    RAISE EXCEPTION
      'SCHEMA: feature_activations a des lignes sans ends_at ni expires_at — arrêt';
  END IF;
END $$;
ALTER TABLE public.feature_activations
  ALTER COLUMN metadata SET DEFAULT '{}'::jsonb;
ALTER TABLE public.feature_activations
  ALTER COLUMN status SET DEFAULT 'active';
COMMENT ON TABLE public.feature_activations IS
  'Fenêtres Boost, Mode discret et Priorité. Le feed lit ends_at. Si ends_at et expires_at diffèrent déjà, les deux valeurs sont conservées. status NULL ou active = actif.';
CREATE INDEX IF NOT EXISTS idx_feature_activations_user_type_ends
  ON public.feature_activations (user_id, feature_type, ends_at DESC);
-- ---------------------------------------------------------------------------
-- 2. Toute écriture renseigne les deux horodatages et status
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.feature_activations_sync_window()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- Ne jamais écraser une fin déjà renseignée.
  -- Le feed lit ends_at : une ligne qui a déjà les deux valeurs différentes
  -- conserve exactement cette durée. On ne complète qu'un côté encore nul.
  IF NEW.ends_at IS NULL THEN
    NEW.ends_at := NEW.expires_at;
  END IF;
  IF NEW.expires_at IS NULL THEN
    NEW.expires_at := NEW.ends_at;
  END IF;
  IF NEW.starts_at IS NULL THEN
    NEW.starts_at := COALESCE(NEW.started_at, now());
  END IF;
  IF NEW.started_at IS NULL THEN
    NEW.started_at := COALESCE(NEW.starts_at, now());
  END IF;
  IF NEW.status IS NULL OR btrim(NEW.status) = '' THEN
    NEW.status := 'active';
  END IF;
  IF NEW.metadata IS NULL THEN
    NEW.metadata := '{}'::jsonb;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS feature_activations_sync_window ON public.feature_activations;
CREATE TRIGGER feature_activations_sync_window
  BEFORE INSERT OR UPDATE ON public.feature_activations
  FOR EACH ROW
  EXECUTE FUNCTION public.feature_activations_sync_window();
REVOKE ALL ON FUNCTION public.feature_activations_sync_window() FROM PUBLIC;
-- ---------------------------------------------------------------------------
-- 3. Classement Discover : même fenêtre que le feed et l'écran
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.discover_candidate_splove_ranking_flags(p_candidate_ids uuid[])
RETURNS TABLE (
  profile_id uuid,
  boost_active boolean,
  priority_meet_active boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    x.candidate_id AS profile_id,
    EXISTS (
      SELECT 1
      FROM public.feature_activations fa
      WHERE fa.user_id = x.candidate_id
        AND fa.feature_type = 'boost_visibility'
        AND COALESCE(fa.status, 'active') = 'active'
        AND COALESCE(fa.ends_at, fa.expires_at) > now()
    ) AS boost_active,
    EXISTS (
      SELECT 1
      FROM public.feature_activations fa
      WHERE fa.user_id = x.candidate_id
        AND fa.feature_type = 'priority_meet'
        AND COALESCE(fa.status, 'active') = 'active'
        AND COALESCE(fa.ends_at, fa.expires_at) > now()
    ) AS priority_meet_active
  FROM unnest(coalesce(p_candidate_ids, '{}'::uuid[])) AS x(candidate_id);
$$;
COMMENT ON FUNCTION public.discover_candidate_splove_ranking_flags(uuid[]) IS
  'Boost et Priorité actifs : status actif et COALESCE(ends_at, expires_at) > now().';
REVOKE ALL ON FUNCTION public.discover_candidate_splove_ranking_flags(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.discover_candidate_splove_ranking_flags(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.discover_candidate_splove_ranking_flags(uuid[]) TO service_role;
-- ---------------------------------------------------------------------------
-- 4. Écriture interne d'une fenêtre (pas exposée au client)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._splove_start_timed_window(
  p_uid uuid,
  p_feature_type text,
  p_minutes int,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_exp timestamptz;
BEGIN
  IF p_uid IS NULL THEN
    RAISE EXCEPTION 'splove_activation_auth' USING ERRCODE = '42501';
  END IF;
  IF p_feature_type NOT IN ('boost_visibility', 'ghost_mode', 'priority_meet') THEN
    RAISE EXCEPTION 'splove_activation_unknown_feature' USING ERRCODE = '22023';
  END IF;
  IF p_minutes IS NULL OR p_minutes <= 0 THEN
    RAISE EXCEPTION 'splove_activation_bad_duration' USING ERRCODE = '22023';
  END IF;

  v_exp := now() + (p_minutes * interval '1 minute');

  INSERT INTO public.feature_activations (
    user_id,
    feature_type,
    starts_at,
    started_at,
    ends_at,
    expires_at,
    status,
    metadata
  ) VALUES (
    p_uid,
    p_feature_type,
    now(),
    now(),
    v_exp,
    v_exp,
    'active',
    COALESCE(p_metadata, '{}'::jsonb)
  );

  IF p_feature_type = 'ghost_mode' THEN
    UPDATE public.profiles
    SET ghost_move_visible = false
    WHERE id = p_uid;
  END IF;

  RETURN v_exp;
END;
$$;
REVOKE ALL ON FUNCTION public._splove_start_timed_window(uuid, text, int, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._splove_start_timed_window(uuid, text, int, jsonb) FROM anon;
REVOKE ALL ON FUNCTION public._splove_start_timed_window(uuid, text, int, jsonb) FROM authenticated;
REVOKE ALL ON FUNCTION public._splove_start_timed_window(uuid, text, int, jsonb) FROM service_role;
-- Appelable seulement par le propriétaire (les RPC SECURITY DEFINER tournent sous ce rôle).
-- Jamais par anon, authenticated ou service_role.
DO $$
BEGIN
  IF CURRENT_USER IN ('anon', 'authenticated', 'service_role') THEN
    RAISE EXCEPTION
      'SCHEMA: _splove_start_timed_window ne doit pas être accordée à %',
      CURRENT_USER;
  END IF;
  EXECUTE format(
    'GRANT EXECUTE ON FUNCTION public._splove_start_timed_window(uuid, text, int, jsonb) TO %I',
    CURRENT_USER
  );
END $$;
-- ---------------------------------------------------------------------------
-- 5. Activation gratuite réservée à un SPLove+ vérifié côté serveur
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_activate_plus_timed_feature(p_feature_type text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_minutes int;
  v_existing timestamptz;
  v_exp timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'auth');
  END IF;

  v_minutes := CASE p_feature_type
    WHEN 'boost_visibility' THEN 30
    WHEN 'ghost_mode' THEN 24 * 60
    WHEN 'priority_meet' THEN 24 * 60
    ELSE NULL
  END;

  IF v_minutes IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unknown_feature');
  END IF;

  IF NOT public.discover_user_has_splove_plus(v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'splove_plus_required');
  END IF;

  SELECT COALESCE(fa.ends_at, fa.expires_at)
  INTO v_existing
  FROM public.feature_activations fa
  WHERE fa.user_id = v_uid
    AND fa.feature_type = p_feature_type
    AND COALESCE(fa.status, 'active') = 'active'
    AND COALESCE(fa.ends_at, fa.expires_at) > now()
  ORDER BY COALESCE(fa.ends_at, fa.expires_at) DESC
  LIMIT 1;

  IF v_existing IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_active', true,
      'feature_type', p_feature_type,
      'ends_at', v_existing
    );
  END IF;

  v_exp := public._splove_start_timed_window(
    v_uid,
    p_feature_type,
    v_minutes,
    jsonb_build_object('source', 'splove_plus')
  );

  RETURN jsonb_build_object(
    'ok', true,
    'already_active', false,
    'feature_type', p_feature_type,
    'ends_at', v_exp,
    'expires_at', v_exp
  );
END;
$$;
COMMENT ON FUNCTION public.splove_activate_plus_timed_feature(text) IS
  'SPLove+ uniquement (discover_user_has_splove_plus). Boost 30 min, Mode discret 24 h, Priorité 24 h. Aucune durée client.';
REVOKE ALL ON FUNCTION public.splove_activate_plus_timed_feature(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_activate_plus_timed_feature(text) FROM anon;
GRANT EXECUTE ON FUNCTION public.splove_activate_plus_timed_feature(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.splove_activate_plus_timed_feature(text) TO service_role;
-- ---------------------------------------------------------------------------
-- 6. Idempotence des transactions Apple (consommables)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.splove_apple_consumable_fulfillments (
  transaction_id text PRIMARY KEY,
  -- Nullable : à la suppression du profil, user_id passe à NULL et la transaction reste.
  user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  product_id text NOT NULL,
  original_transaction_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT splove_apple_consumable_fulfillments_product_check CHECK (
    product_id IN (
      'splove_boost_30m',
      'splove_second_chance_1',
      'splove_undo_1',
      'splove_ghost_24h',
      'splove_priority_meet_24h'
    )
  )
);
COMMENT ON TABLE public.splove_apple_consumable_fulfillments IS
  'Une ligne par transaction Apple consommable déjà honorée. transaction_id reste après suppression du profil (user_id devient NULL) et ne peut pas être réhonorée.';
ALTER TABLE public.splove_apple_consumable_fulfillments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.splove_apple_consumable_fulfillments FROM PUBLIC;
REVOKE ALL ON TABLE public.splove_apple_consumable_fulfillments FROM anon;
REVOKE ALL ON TABLE public.splove_apple_consumable_fulfillments FROM authenticated;
-- ---------------------------------------------------------------------------
-- 7. Honorer un achat déjà validé par une Edge Function (service_role seul)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splove_fulfill_verified_apple_consumable(
  p_user_id uuid,
  p_product_id text,
  p_transaction_id text,
  p_original_transaction_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx text := NULLIF(btrim(COALESCE(p_transaction_id, '')), '');
  v_product text := NULLIF(btrim(COALESCE(p_product_id, '')), '');
  v_inserted text;
  v_owner uuid;
  v_existing_product text;
  v_exp timestamptz;
  v_credits int;
BEGIN
  IF p_user_id IS NULL OR v_tx IS NULL OR v_product IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_arguments');
  END IF;

  IF v_product NOT IN (
    'splove_boost_30m',
    'splove_second_chance_1',
    'splove_undo_1',
    'splove_ghost_24h',
    'splove_priority_meet_24h'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unknown_product');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'profile_missing');
  END IF;

  INSERT INTO public.splove_apple_consumable_fulfillments (
    transaction_id,
    user_id,
    product_id,
    original_transaction_id
  ) VALUES (
    v_tx,
    p_user_id,
    v_product,
    NULLIF(btrim(COALESCE(p_original_transaction_id, '')), '')
  )
  ON CONFLICT (transaction_id) DO NOTHING
  RETURNING transaction_id INTO v_inserted;

  IF v_inserted IS NULL THEN
    SELECT f.user_id, f.product_id
    INTO v_owner, v_existing_product
    FROM public.splove_apple_consumable_fulfillments f
    WHERE f.transaction_id = v_tx;

    IF v_owner IS DISTINCT FROM p_user_id THEN
      RETURN jsonb_build_object('ok', false, 'error', 'transaction_user_mismatch');
    END IF;
    IF v_existing_product IS DISTINCT FROM v_product THEN
      RETURN jsonb_build_object('ok', false, 'error', 'transaction_product_mismatch');
    END IF;
    RETURN jsonb_build_object(
      'ok', true,
      'already_fulfilled', true,
      'product_id', v_product,
      'transaction_id', v_tx
    );
  END IF;

  CASE v_product
    WHEN 'splove_boost_30m' THEN
      v_exp := public._splove_start_timed_window(
        p_user_id,
        'boost_visibility',
        30,
        jsonb_build_object('source', 'apple_consumable', 'transaction_id', v_tx)
      );
      RETURN jsonb_build_object(
        'ok', true,
        'already_fulfilled', false,
        'product_id', v_product,
        'feature_type', 'boost_visibility',
        'ends_at', v_exp
      );

    WHEN 'splove_ghost_24h' THEN
      v_exp := public._splove_start_timed_window(
        p_user_id,
        'ghost_mode',
        24 * 60,
        jsonb_build_object('source', 'apple_consumable', 'transaction_id', v_tx)
      );
      RETURN jsonb_build_object(
        'ok', true,
        'already_fulfilled', false,
        'product_id', v_product,
        'feature_type', 'ghost_mode',
        'ends_at', v_exp
      );

    WHEN 'splove_priority_meet_24h' THEN
      v_exp := public._splove_start_timed_window(
        p_user_id,
        'priority_meet',
        24 * 60,
        jsonb_build_object('source', 'apple_consumable', 'transaction_id', v_tx)
      );
      RETURN jsonb_build_object(
        'ok', true,
        'already_fulfilled', false,
        'product_id', v_product,
        'feature_type', 'priority_meet',
        'ends_at', v_exp
      );

    WHEN 'splove_second_chance_1' THEN
      UPDATE public.profiles
      SET second_chance_credits = COALESCE(second_chance_credits, 0) + 1
      WHERE id = p_user_id
      RETURNING second_chance_credits INTO v_credits;
      IF NOT FOUND OR v_credits IS NULL THEN
        RAISE EXCEPTION 'splove_profile_credit_not_applied'
          USING ERRCODE = 'P0001';
      END IF;
      RETURN jsonb_build_object(
        'ok', true,
        'already_fulfilled', false,
        'product_id', v_product,
        'second_chance_credits', v_credits
      );

    WHEN 'splove_undo_1' THEN
      UPDATE public.profiles
      SET undo_swipe_credits = COALESCE(undo_swipe_credits, 0) + 1
      WHERE id = p_user_id
      RETURNING undo_swipe_credits INTO v_credits;
      IF NOT FOUND OR v_credits IS NULL THEN
        RAISE EXCEPTION 'splove_profile_credit_not_applied'
          USING ERRCODE = 'P0001';
      END IF;
      RETURN jsonb_build_object(
        'ok', true,
        'already_fulfilled', false,
        'product_id', v_product,
        'undo_swipe_credits', v_credits
      );

    ELSE
      RAISE EXCEPTION 'splove_unknown_product' USING ERRCODE = '22023';
  END CASE;
END;
$$;
COMMENT ON FUNCTION public.splove_fulfill_verified_apple_consumable(uuid, text, text, text) IS
  'service_role seulement, après validation JWS. Idempotent sur transaction_id. N''accepte pas Play ni Destination.';
REVOKE ALL ON FUNCTION public.splove_fulfill_verified_apple_consumable(uuid, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.splove_fulfill_verified_apple_consumable(uuid, text, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.splove_fulfill_verified_apple_consumable(uuid, text, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.splove_fulfill_verified_apple_consumable(uuid, text, text, text) TO service_role;
-- ---------------------------------------------------------------------------
-- 8. Les RPC révoquées restent inaccessibles au client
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
        'splove_activate_feature'
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', r.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;
END $$
