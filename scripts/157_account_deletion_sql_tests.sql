-- Tests locaux après 157. Compte jetable. Pas de prod.

-- search_path et grants
-- SELECT p.proconfig
-- FROM pg_proc p
-- JOIN pg_namespace n ON n.oid = p.pronamespace
-- WHERE n.nspname = 'public' AND p.proname = 'commit_account_deletion';
-- -- attendu : {search_path=pg_catalog}

-- SELECT grantee, privilege_type
-- FROM information_schema.routine_privileges
-- WHERE routine_name = 'commit_account_deletion';
-- -- authenticated / anon absents ; service_role EXECUTE

-- SET ROLE authenticated;
-- SELECT public.commit_account_deletion('00000000-0000-0000-0000-000000000001'); -- permission denied
-- RESET ROLE;

-- Photos : claim n’écrit pas subscriptions (vérifier EXPLAIN / code).
-- BEGIN;
-- INSERT INTO public.account_deletion_requests (user_id, status)
-- VALUES ('<uid>', 'storage_pending');
-- SELECT * FROM public.claim_account_deletion_storage_jobs(5);
-- SELECT count(*) FROM public.subscriptions; -- inchangé
-- ROLLBACK;
