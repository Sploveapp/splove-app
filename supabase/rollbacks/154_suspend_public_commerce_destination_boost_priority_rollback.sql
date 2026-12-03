-- Retour arrière de la migration 154.
-- Ce fichier n'est pas dans supabase/migrations : un db push ne le lance pas.
-- Il ne supprime aucun profil, abonnement, crédit, entitlement ni activation.
-- Il ne recrée pas splove_activate_feature ni splove_complete_mock_purchase.
-- Il ne rend pas aux clients l'exécution de splove_beta_simulate_feature_activation
-- ni de splove_beta_simulate_splove_plus_pack.
-- Il ne modifie pas discover_candidate_splove_ranking_flags, le fil Move,
-- splove_set_ghost_mode, ni user_has_feature(uid uuid, fkey text).
--
-- user_has_feature(text) est restaurée telle qu'exportée en production le 15 octobre 2026 :
-- un relais SQL vers user_has_feature(auth.uid(), p_feature_key).
-- Propriétaire postgres. EXECUTE pour postgres, authenticated et service_role.
-- anon et PUBLIC n'ont pas ce droit. La signature (uuid, text) n'est pas modifiée.
-- Ne jamais supprimer user_has_feature sans préciser la signature (text) ou (uuid, text).

-- ---------------------------------------------------------------------------
-- 1. user_has_feature(text) — définition de production
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.user_has_feature(p_feature_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.user_has_feature(auth.uid(), p_feature_key);
$function$;

COMMENT ON FUNCTION public.user_has_feature(text) IS 'API client. user_has_feature(auth.uid(), clé). Même règle que la signature uuid.';

REVOKE ALL ON FUNCTION public.user_has_feature(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.user_has_feature(text) FROM anon;
GRANT EXECUTE ON FUNCTION public.user_has_feature(text) TO postgres;
GRANT ALL ON FUNCTION public.user_has_feature(text) TO authenticated;
GRANT ALL ON FUNCTION public.user_has_feature(text) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Rouvrir les trois offres pour l'application déjà installée
-- ---------------------------------------------------------------------------
UPDATE public.commerce_suspensions
SET suspended = false,
    updated_at = clock_timestamp()
WHERE feature_key IN ('destination', 'boost', 'priority');

-- ---------------------------------------------------------------------------
-- 3. Suppression différée des objets créés par 154.
--    Ne pas l'exécuter avec l'application actuelle : sans la table, elle
--    retombe sur ses interrupteurs locaux, qui restent sur suspendu.
--    Ne pas supprimer user_has_feature, sous aucune signature.
--
-- DROP FUNCTION IF EXISTS public.viewer_keeps_suspended_commerce(uuid, text);
-- DROP FUNCTION IF EXISTS public.commerce_suspension_effective_at(text);
-- DROP FUNCTION IF EXISTS public.commerce_feature_is_suspended(text);
-- DROP FUNCTION IF EXISTS public.commerce_feature_canon(text);
-- DROP TABLE IF EXISTS public.commerce_suspensions;
-- ---------------------------------------------------------------------------
