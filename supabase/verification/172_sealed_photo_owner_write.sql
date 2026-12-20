-- Tests d'écriture 172. À exécuter seulement APRÈS application explicite de 172.
-- Transaction annulée : ROLLBACK final. Ne pas lancer sur les photos de Sam.
-- Ne pas appliquer 172 depuis ce fichier.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'claim_sealed_profile_photo_owner'
  ) THEN
    RAISE EXCEPTION '172_not_applied';
  END IF;
END $$;

-- Les contrôles ci-dessous doivent être faits après INSERT Storage d'un sceau
-- par service_role, sur un compte de test isolé, jamais sur Sam :
-- 1) owner et owner_id = UUID du dossier = profiles.id
-- 2) claim_sealed_profile_photo_owner réussit pour le vrai titulaire
-- 3) claim refuse un autre user_id (sealed_owner_mismatch)
-- 4) un objet non scellé uploadé par service_role peut rester owner NULL
-- 5) SELECT authenticated d'un objet owner NULL reste refusé
-- 6) INSERT / UPDATE / DELETE authenticated d'un sceau restent refusés

SELECT
  public.profile_photo_name_is_sealed(
    '00000000-0000-0000-0000-000000000001/seal_s1_00000000000000000000000000000002_0123456789abcdef'
  ) AS is_sealed,
  public.sealed_profile_photo_submission_owner(
    '00000000-0000-0000-0000-000000000001/seal_s1_00000000000000000000000000000002_0123456789abcdef'
  ) AS owner_without_submission,
  has_function_privilege('authenticated', 'public.claim_sealed_profile_photo_owner(text,uuid)', 'EXECUTE') AS auth_claim,
  has_function_privilege('anon', 'public.claim_sealed_profile_photo_owner(text,uuid)', 'EXECUTE') AS anon_claim,
  has_function_privilege('service_role', 'public.claim_sealed_profile_photo_owner(text,uuid)', 'EXECUTE') AS service_claim;

ROLLBACK;
