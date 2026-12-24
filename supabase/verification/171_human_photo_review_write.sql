-- Tests d'écriture 171. À exécuter seulement APRÈS application explicite de 171.
-- Transaction annulée : ROLLBACK final. Ne pas lancer sur les photos de Sam.
-- Ce fichier est préparé, pas exécuté tant que 171 n'est pas appliquée.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'review_profile_photo_commit'
  ) THEN
    RAISE EXCEPTION '171_not_applied';
  END IF;
END $$;

-- Les appels ci-dessous doivent être faits en service_role.
-- 1) Un patch / chemin scellé incohérent doit échouer avec publish_path_mismatch.
-- 2) Une approbation d'un result_id qui n'est plus le dernier doit échouer avec stale_submission.
-- 3) Un revert sans staff, avec un autre reviewed_by, ou si une soumission plus récente existe,
--    doit échouer (moderator_not_staff / moderator_mismatch / newer_decision_present).
-- 4) Un commit réussi écrit reviewed_by, reviewed_at, et le chemin scellé dans provider_labels.

SELECT
  public.photo_moderation_sealed_path(
    '00000000-0000-0000-0000-000000000001'::uuid,
    2,
    '00000000-0000-0000-0000-000000000002'::uuid,
    '0123456789abcdef0123456789abcdef'
  ) AS expected_seal_path;

ROLLBACK;
