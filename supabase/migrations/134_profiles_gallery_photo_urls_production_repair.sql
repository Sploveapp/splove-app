-- Repair production (qkcmtnhkfhxnfsbybugf) : colonnes galerie 3–5 manquantes.
-- Migration 132 locale jamais enregistrée/appliquée côté distant (historique CLI désynchronisé).
-- Idempotent : safe à ré-appliquer.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS photo_3_url TEXT,
  ADD COLUMN IF NOT EXISTS photo_4_url TEXT,
  ADD COLUMN IF NOT EXISTS photo_5_url TEXT;

COMMENT ON COLUMN public.profiles.photo_3_url IS '3e photo galerie (ordre onboarding)';
COMMENT ON COLUMN public.profiles.photo_4_url IS '4e photo galerie (ordre onboarding)';
COMMENT ON COLUMN public.profiles.photo_5_url IS '5e photo galerie (ordre onboarding)';
