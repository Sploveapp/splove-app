-- Vérification lecture seule de 171_secure_human_photo_review.sql
-- N'applique pas la migration. N'écrit aucune ligne. Ne touche pas aux photos.

SELECT
  p.proname,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS security_definer
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'lock_photo_moderation_slot',
    'photo_moderation_sealed_path',
    'moderate_photo_commit',
    'moderate_photo_revert_bytes_changed',
    'review_profile_photo_commit',
    'review_profile_photo_revert_bytes_changed'
  )
ORDER BY p.proname;

SELECT
  polname,
  polcmd,
  polpermissive
FROM pg_policy
WHERE polrelid = 'storage.objects'::regclass
  AND polname LIKE 'profile_photos_restrict_seal_%'
ORDER BY polname;
