-- Catalogue feature Play (abonnement individuel splove_play_monthly).
-- SPLove+ continue d'accorder Play via user_has_feature (discover_user_has_splove_plus).
-- L'achat Play écrit un entitlement `play` — jamais une ligne public.subscriptions.

INSERT INTO public.features (key, label, description, category, is_active)
VALUES (
  'play',
  'Play',
  'Envoi et lecture des Plays SPLove (abonnement mensuel individuel, aussi inclus dans SPLove+)',
  'engagement',
  true
)
ON CONFLICT (key) DO UPDATE SET
  label = EXCLUDED.label,
  description = EXCLUDED.description,
  category = EXCLUDED.category,
  is_active = EXCLUDED.is_active,
  updated_at = now();

COMMENT ON TABLE public.user_entitlements IS
  'Droit d’accès à une feature sans passer par l’abonnement SPLove+ (bêta, achat, abo Play, promo, etc.).';
