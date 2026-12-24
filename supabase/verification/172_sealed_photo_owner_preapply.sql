-- Contrôles pré-application de 172.
-- Ce fichier n'applique pas 172. Il est prévu pour un dry-run transactionnel
-- après chargement de supabase/migrations/172_assign_sealed_photo_owner.sql.

SELECT
  has_function_privilege('anon', 'public.claim_sealed_profile_photo_owner(text,uuid)', 'EXECUTE') AS anon_claim,
  has_function_privilege('authenticated', 'public.claim_sealed_profile_photo_owner(text,uuid)', 'EXECUTE') AS auth_claim,
  has_function_privilege('service_role', 'public.claim_sealed_profile_photo_owner(text,uuid)', 'EXECUTE') AS service_claim,
  has_function_privilege('anon', 'public.register_photo_moderation_submission_for_seal(uuid,uuid,integer,text,text,text)', 'EXECUTE') AS anon_register,
  has_function_privilege('authenticated', 'public.register_photo_moderation_submission_for_seal(uuid,uuid,integer,text,text,text)', 'EXECUTE') AS auth_register,
  has_function_privilege('service_role', 'public.register_photo_moderation_submission_for_seal(uuid,uuid,integer,text,text,text)', 'EXECUTE') AS service_register;

SELECT
  pg_get_functiondef('public.sealed_profile_photo_submission_owner(text)'::regprocedure)
    LIKE '%photo_moderation_results%' AS owner_from_submission,
  pg_get_functiondef('public.sealed_profile_photo_submission_owner(text)'::regprocedure)
    LIKE '%photo_slot%' AS binds_slot,
  pg_get_functiondef('public.sealed_profile_photo_submission_owner(text)'::regprocedure)
    LIKE '%content_sha256%' AS binds_hash,
  pg_get_functiondef('public.sealed_profile_photo_submission_owner(text)'::regprocedure)
    LIKE '%r.id = v_parsed.result_id%' AS binds_result_id,
  pg_get_functiondef('public.assign_sealed_profile_photo_owner()'::regprocedure)
    LIKE '%authenticated%' AS trigger_rejects_authenticated,
  pg_get_functiondef('public.assign_sealed_profile_photo_owner()'::regprocedure)
    LIKE '%sealed_profile_photo_submission_owner%' AS trigger_uses_submission,
  pg_get_functiondef('public.claim_sealed_profile_photo_owner(text,uuid)'::regprocedure)
    LIKE '%service_role%' AS claim_requires_service_role;
