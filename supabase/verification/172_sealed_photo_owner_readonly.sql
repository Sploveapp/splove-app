-- Vérification lecture seule de 172_assign_sealed_photo_owner.sql
-- N'applique pas la migration. N'écrit aucune ligne. Ne touche pas aux photos.

SELECT EXISTS (
  SELECT 1
  FROM supabase_migrations.schema_migrations
  WHERE version = '172'
) AS migration_172_applied;

SELECT
  p.proname,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS security_definer
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'profile_photo_name_is_sealed',
    'profile_photo_parse_sealed_path',
    'sealed_profile_photo_submission_owner',
    'sealed_profile_photo_owner_is_consistent',
    'register_photo_moderation_submission_for_seal',
    'claim_sealed_profile_photo_owner',
    'assign_sealed_profile_photo_owner',
    'protect_sealed_profile_photo_publication'
  )
ORDER BY p.proname;

SELECT
  t.tgname,
  c.relname AS table_name,
  pg_get_triggerdef(t.oid) AS trigger_def
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace ns ON ns.oid = c.relnamespace
WHERE NOT t.tgisinternal
  AND t.tgname IN (
    'trg_storage_assign_sealed_profile_photo_owner',
    'trg_profiles_zz_require_sealed_owner'
  )
ORDER BY t.tgname;

SELECT
  polname,
  polcmd,
  polpermissive,
  pg_get_expr(polqual, polrelid) AS using_expr
FROM pg_policy
WHERE polrelid = 'storage.objects'::regclass
  AND polname IN (
    'profile_photos_select_own',
    'profile_photos_select_approved',
    'profile_photos_restrict_seal_delete',
    'profile_photos_restrict_seal_insert',
    'profile_photos_restrict_seal_update'
  )
ORDER BY polname;

SELECT id, public
FROM storage.buckets
WHERE id = 'profile-photos';

-- Les policies SELECT ne doivent jamais autoriser owner IS NULL.
SELECT polname
FROM pg_policy
WHERE polrelid = 'storage.objects'::regclass
  AND polcmd = 'r'
  AND pg_get_expr(polqual, polrelid) ILIKE '%owner IS NULL%';
