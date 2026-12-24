-- Progression onboarding persistée (reprise après déconnexion / redémarrage).
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS onboarding_last_completed_step INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS onboarding_step1_sub_step INTEGER NOT NULL DEFAULT -1;

COMMENT ON COLUMN public.profiles.onboarding_last_completed_step IS
  'Dernière étape onboarding validée via Suivant (max atteint, ne diminue pas au Retour). 0 = aucune.';
COMMENT ON COLUMN public.profiles.onboarding_step1_sub_step IS
  'Dernière sous-étape validée de l''étape 1 (-1 = aucune).';
