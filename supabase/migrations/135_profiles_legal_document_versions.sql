-- Versions CGU / Politique de confidentialité acceptées par l'utilisateur.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS accepted_terms_version text,
  ADD COLUMN IF NOT EXISTS accepted_privacy_version text;

COMMENT ON COLUMN public.profiles.accepted_terms_version IS 'Version CGU acceptée (ex. 1.0).';
COMMENT ON COLUMN public.profiles.accepted_privacy_version IS 'Version Politique de confidentialité acceptée (ex. 1.0).';
