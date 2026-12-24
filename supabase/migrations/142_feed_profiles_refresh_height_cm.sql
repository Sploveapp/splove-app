-- Rafraîchir feed_profiles pour exposer les colonnes profiles ajoutées après le dernier CREATE VIEW
-- (ex. height_cm en 099). SELECT p.* fige la liste de colonnes jusqu'au prochain CREATE OR REPLACE.

CREATE OR REPLACE VIEW public.feed_profiles
WITH (security_invoker = true) AS
SELECT p.*
FROM public.profiles p
WHERE EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.id)
  AND COALESCE(p.photo1_status, 'pending') = 'approved';

GRANT SELECT ON public.feed_profiles TO authenticated;
