-- Suspension commerciale temporaire : Destination, Boost, Priorité.
-- N'efface aucun profil, abonnement, crédit, entitlement, activation ni produit.
--
-- Le seuil n'est pas une date écrite à l'avance. effective_at est l'horloge
-- du moment où cette migration insère les lignes, donc l'activation réelle.
-- Un SPLove+ déjà commencé à cet instant conserve Destination, seule offre
-- des trois que l'abonnement accorde aujourd'hui. Boost et Priorité restent
-- des achats séparés : crédits, entitlement ou fenêtre déjà en cours.
--
-- Réactiver une offre (le client relit la table) :
--   UPDATE public.commerce_suspensions
--   SET suspended = false, updated_at = clock_timestamp()
--   WHERE feature_key = 'destination';
-- La suspendre de nouveau, plus tard, avec un nouveau seuil :
--   UPDATE public.commerce_suspensions
--   SET suspended = true,
--       effective_at = clock_timestamp(),
--       updated_at = clock_timestamp()
--   WHERE feature_key = 'destination';
-- Puis le même interrupteur dans src/constants/suspendedCommerce.ts.
--
-- Production : feature_activations a les deux familles de colonnes
-- (starts_at/ends_at/status et started_at/expires_at/metadata).
-- Cette migration n'écrit aucune activation.
-- Elle ne recrée pas splove_activate_feature ni splove_complete_mock_purchase,
-- absentes en production. Elle ne remplace pas discover_candidate_splove_ranking_flags,
-- get_discover_feed_alive, splove_set_ghost_mode ni discover_user_has_splove_plus.
-- user_has_feature(uid uuid, fkey text) existe en production, n'est pas modifiée,
-- et reste réservée à postgres et service_role.
-- En production, user_has_feature(text) appelle user_has_feature(auth.uid(), clé).
-- La suspension ne remplace ce relais que pour Destination, Boost et Priorité.
-- Play, Coup franc, Retour et Mode discret continuent d'appeler la signature (uuid, text).
-- Les RPC de simulation bêta restent en place, mais anon et authenticated
-- ne peuvent plus les exécuter. Les drapeaux et parrainages déjà enregistrés restent.
-- Play, Coup franc, Retour, Mode discret et la messagerie ne sont pas suspendus.

CREATE TABLE IF NOT EXISTS public.commerce_suspensions (
  feature_key text PRIMARY KEY,
  suspended boolean NOT NULL,
  effective_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Les privilèges par défaut de postgres accordent encore des droits à anon
-- et authenticated au moment du CREATE TABLE. La migration 156 ne retire
-- ces écritures que pour les tables déjà nommées. Ici, le retrait est explicite.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.commerce_suspensions
FROM PUBLIC, anon, authenticated;

INSERT INTO public.commerce_suspensions (feature_key, suspended, effective_at)
VALUES
  ('destination', true, clock_timestamp()),
  ('boost', true, clock_timestamp()),
  ('priority', true, clock_timestamp())
ON CONFLICT (feature_key) DO NOTHING;

ALTER TABLE public.commerce_suspensions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "commerce_suspensions_select_authenticated" ON public.commerce_suspensions;
CREATE POLICY "commerce_suspensions_select_authenticated"
  ON public.commerce_suspensions FOR SELECT
  TO authenticated
  USING (true);

GRANT SELECT ON public.commerce_suspensions TO authenticated;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.commerce_suspensions
FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.commerce_feature_canon(p_feature_key text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE trim(COALESCE(p_feature_key, ''))
    WHEN 'destination' THEN 'destination'
    WHEN 'splove_destination_monthly' THEN 'destination'
    WHEN 'boost' THEN 'boost'
    WHEN 'boost_visibility' THEN 'boost'
    WHEN 'splove_boost_30m' THEN 'boost'
    WHEN 'priority' THEN 'priority'
    WHEN 'priority_meet' THEN 'priority'
    WHEN 'splove_priority_meet_24h' THEN 'priority'
    ELSE NULL
  END;
$$;

ALTER FUNCTION public.commerce_feature_canon(text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.commerce_feature_canon(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.commerce_feature_canon(text) FROM anon;
REVOKE ALL ON FUNCTION public.commerce_feature_canon(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.commerce_feature_canon(text) TO postgres;

CREATE OR REPLACE FUNCTION public.commerce_feature_is_suspended(p_feature_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT s.suspended
      FROM public.commerce_suspensions s
      WHERE s.feature_key = public.commerce_feature_canon(p_feature_key)
    ),
    false
  );
$$;

ALTER FUNCTION public.commerce_feature_is_suspended(text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.commerce_feature_is_suspended(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.commerce_feature_is_suspended(text) FROM anon;
REVOKE ALL ON FUNCTION public.commerce_feature_is_suspended(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.commerce_feature_is_suspended(text) TO postgres;
GRANT EXECUTE ON FUNCTION public.commerce_feature_is_suspended(text) TO service_role;

CREATE OR REPLACE FUNCTION public.commerce_suspension_effective_at(p_feature_key text)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.effective_at
  FROM public.commerce_suspensions s
  WHERE s.feature_key = public.commerce_feature_canon(p_feature_key)
    AND s.suspended
  LIMIT 1;
$$;

ALTER FUNCTION public.commerce_suspension_effective_at(text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.commerce_suspension_effective_at(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.commerce_suspension_effective_at(text) FROM anon;
REVOKE ALL ON FUNCTION public.commerce_suspension_effective_at(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.commerce_suspension_effective_at(text) TO postgres;
GRANT EXECUTE ON FUNCTION public.commerce_suspension_effective_at(text) TO service_role;

-- Destination suit l'offre SPLove+ déjà acquise : bêta, parrainage encore ouvert,
-- ou abonnement plus actif commencé avant effective_at.
-- Boost et Priorité suivent seulement un achat propre : entitlement, crédit ou fenêtre.
-- Un simple abonnement ne les ouvre pas. Lecture limitée au compte de la session.
-- service_role peut viser un uid explicite.
-- Appelée par user_has_feature(text), elle-même SECURITY DEFINER propriétaire postgres :
-- les REVOKE authenticated n'empêchent pas cet appel.
CREATE OR REPLACE FUNCTION public.viewer_keeps_suspended_commerce(
  p_uid uuid,
  p_feature_key text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_canon text := public.commerce_feature_canon(p_feature_key);
  v_effective timestamptz;
  v_beta boolean;
  v_ref timestamptz;
  v_boost_credits integer;
BEGIN
  IF p_uid IS NULL OR v_canon IS NULL THEN
    RETURN false;
  END IF;

  IF auth.uid() IS DISTINCT FROM p_uid
     AND COALESCE(auth.role(), '') IS DISTINCT FROM 'service_role' THEN
    RETURN false;
  END IF;

  IF NOT public.commerce_feature_is_suspended(v_canon) THEN
    RETURN true;
  END IF;

  SELECT
    COALESCE(p.beta_splove_plus_unlocked, false),
    p.referral_plus_until,
    COALESCE(p.boost_credits, 0)
  INTO v_beta, v_ref, v_boost_credits
  FROM public.profiles p
  WHERE p.id = p_uid;

  IF v_canon = 'destination' THEN
    IF v_beta IS TRUE THEN
      RETURN true;
    END IF;

    IF v_ref IS NOT NULL AND v_ref > now() THEN
      RETURN true;
    END IF;

    v_effective := public.commerce_suspension_effective_at(v_canon);

    IF EXISTS (
      SELECT 1
      FROM public.subscriptions s
      WHERE s.profile_id = p_uid
        AND s.plan = 'plus'
        AND s.status = 'active'
        AND (s.ends_at IS NULL OR s.ends_at > now())
        -- Une date de début absente ne prouve pas un droit acquis avant la suspension.
        AND s.started_at IS NOT NULL
        AND (v_effective IS NULL OR s.started_at < v_effective)
    ) THEN
      RETURN true;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.user_entitlements e
    WHERE e.user_id = p_uid
      AND e.feature_key IN (v_canon, CASE v_canon
        WHEN 'boost' THEN 'boost_visibility'
        WHEN 'priority' THEN 'priority_meet'
        ELSE v_canon
      END)
      AND (e.expires_at IS NULL OR e.expires_at > now())
  ) THEN
    RETURN true;
  END IF;

  IF v_canon = 'boost' AND v_boost_credits > 0 THEN
    RETURN true;
  END IF;

  IF v_canon IN ('boost', 'priority') AND EXISTS (
    SELECT 1
    FROM public.user_credits c
    WHERE c.user_id = p_uid
      AND c.credit_type = CASE v_canon
        WHEN 'boost' THEN 'boost_visibility'
        ELSE 'priority_meet'
      END
      AND c.quantity > 0
  ) THEN
    RETURN true;
  END IF;

  IF v_canon IN ('boost', 'priority') AND EXISTS (
    SELECT 1
    FROM public.feature_activations fa
    WHERE fa.user_id = p_uid
      AND fa.feature_type = CASE v_canon
        WHEN 'boost' THEN 'boost_visibility'
        ELSE 'priority_meet'
      END
      AND COALESCE(fa.ends_at, fa.expires_at) > now()
      AND COALESCE(fa.status, 'active') = 'active'
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

ALTER FUNCTION public.viewer_keeps_suspended_commerce(uuid, text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.viewer_keeps_suspended_commerce(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.viewer_keeps_suspended_commerce(uuid, text) FROM anon;
REVOKE ALL ON FUNCTION public.viewer_keeps_suspended_commerce(uuid, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.viewer_keeps_suspended_commerce(uuid, text) TO postgres;
GRANT EXECUTE ON FUNCTION public.viewer_keeps_suspended_commerce(uuid, text) TO service_role;

COMMENT ON FUNCTION public.viewer_keeps_suspended_commerce(uuid, text) IS
  'Droit conservé malgré la suspension. Refus si l''uid n''est pas celui de la session, sauf service_role.';

-- Remplace uniquement la signature (text). La signature (uuid, text) reste celle de production.
-- Hors suspension, le relais de production est conservé.
CREATE OR REPLACE FUNCTION public.user_has_feature(p_feature_key text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid uuid;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR p_feature_key IS NULL OR btrim(p_feature_key) = '' THEN
    RETURN false;
  END IF;

  IF public.commerce_feature_is_suspended(p_feature_key) THEN
    RETURN public.viewer_keeps_suspended_commerce(v_uid, p_feature_key);
  END IF;

  RETURN public.user_has_feature(v_uid, p_feature_key);
END;
$$;

COMMENT ON FUNCTION public.user_has_feature(text) IS
  'Relais vers user_has_feature(uuid, text). Destination, Boost et Priorité suspendus passent par viewer_keeps_suspended_commerce.';

ALTER FUNCTION public.user_has_feature(text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.user_has_feature(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.user_has_feature(text) FROM anon;
GRANT EXECUTE ON FUNCTION public.user_has_feature(text) TO postgres;
GRANT EXECUTE ON FUNCTION public.user_has_feature(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.user_has_feature(text) TO service_role;

-- Ferme l'auto-attribution. Ne remplace pas le corps des fonctions :
-- un compte qui a déjà beta_splove_plus_unlocked ou referral_plus_until le garde.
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
        'splove_beta_simulate_feature_activation',
        'splove_beta_simulate_splove_plus_pack'
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', r.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;
END $$;
