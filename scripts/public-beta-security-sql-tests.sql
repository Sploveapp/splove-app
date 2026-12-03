-- Tests manuels — sécurité bêta publique (migration 130)
-- Prérequis : supabase local, migration 130 appliquée, deux utilisateurs de test.

-- 1) RPC mock inaccessible à authenticated
-- SET ROLE authenticated;
-- SELECT public.splove_complete_mock_purchase('undo_1'); -- ERROR: permission denied
-- SELECT public.splove_grant_credit('undo_swipe', 1, 'test', null, '{}'::jsonb); -- ERROR
-- SELECT public.activate_beta_undo_swipe_return(); -- ERROR
-- SELECT public.splove_activate_feature('boost_visibility', 'beta', 30); -- ERROR

-- 2) Boost premium : pas d'insert direct
-- SET ROLE authenticated;
-- INSERT INTO public.profile_boosts (profile_id, starts_at, ends_at)
-- VALUES (auth.uid(), now(), now() + interval '30 minutes'); -- ERROR: new row violates RLS

-- 3) Modération messages
-- Message vide
-- INSERT INTO public.messages (conversation_id, sender_id, body) VALUES ('...', auth.uid(), '   '); -- ERROR 23514

-- Message trop long (>2000)
-- INSERT INTO public.messages (conversation_id, sender_id, body) VALUES ('...', auth.uid(), repeat('a', 2001)); -- ERROR

-- Lien interdit
-- INSERT INTO public.messages (conversation_id, sender_id, body) VALUES ('...', auth.uid(), 'voir https://evil.com'); -- ERROR

-- Expéditeur falsifié
-- INSERT INTO public.messages (conversation_id, sender_id, body) VALUES ('...', '00000000-0000-0000-0000-000000000001', 'hello'); -- ERROR 42501

-- Message valide
-- INSERT INTO public.messages (conversation_id, sender_id, body) VALUES ('...', auth.uid(), 'On se fait un footing samedi ?'); -- OK
