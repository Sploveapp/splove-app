-- Contrôles lecture seule autour de la migration 170.
-- Ne modifie rien. Ne pas placer ce fichier dans supabase/migrations.
-- Exécutable avant application : 170 doit alors être absente.

SELECT EXISTS (
  SELECT 1
  FROM supabase_migrations.schema_migrations
  WHERE version = '170'
) AS migration_170_applied;

SELECT
  t.tgname,
  pg_get_triggerdef(t.oid) AS trigger_def
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace ns ON ns.oid = c.relnamespace
WHERE ns.nspname = 'public'
  AND c.relname = 'profiles'
  AND NOT t.tgisinternal
ORDER BY t.tgname;

SELECT
  polname,
  polcmd,
  pg_get_expr(polqual, polrelid) AS using_expr,
  pg_get_expr(polwithcheck, polrelid) AS check_expr
FROM pg_policy
WHERE polrelid = 'public.profiles'::regclass
ORDER BY polname;

-- Move : feed_profiles exige déjà les deux photos approved.
SELECT
  pg_get_viewdef('public.feed_profiles'::regclass, true)
    LIKE '%photo1_status%'
  AND pg_get_viewdef('public.feed_profiles'::regclass, true)
    LIKE '%photo2_status%'
  AND pg_get_viewdef('public.feed_profiles'::regclass, true)
    LIKE '%approved%' AS feed_requires_approved_photos;

-- Profils historiques incohérents : flags true, photos non approved.
-- Ils ne doivent pas apparaître dans feed_profiles.
SELECT
  left(p.id::text, 8) AS id8,
  p.profile_completed,
  p.onboarding_completed,
  p.onboarding_done,
  p.photo1_status,
  p.photo2_status,
  EXISTS (
    SELECT 1 FROM public.feed_profiles f WHERE f.id = p.id
  ) AS in_feed_profiles
FROM public.profiles p
WHERE (
    COALESCE(p.profile_completed, false)
    OR COALESCE(p.onboarding_completed, false)
    OR COALESCE(p.onboarding_done, false)
  )
  AND (
    lower(btrim(COALESCE(p.photo1_status, ''))) IS DISTINCT FROM 'approved'
    OR lower(btrim(COALESCE(p.photo2_status, ''))) IS DISTINCT FROM 'approved'
  )
ORDER BY p.updated_at DESC NULLS LAST;
