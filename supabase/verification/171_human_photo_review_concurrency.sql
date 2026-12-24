-- Tests de concurrence 171. À exécuter seulement APRÈS application explicite de 171.
-- Ne pas appliquer 171 depuis ce fichier. Ne pas toucher aux photos de Sam.
--
-- Protocole deux sessions, même user_id / photo_slot :
--
-- Session A :
--   BEGIN;
--   SELECT public.lock_photo_moderation_slot('<user>'::uuid, 2);
--   -- ne pas COMMIT tout de suite
--
-- Session B :
--   BEGIN;
--   SELECT pg_try_advisory_xact_lock(hashtext('<user>'), 2);
--   -- doit renvoyer false tant que A tient le verrou
--   ROLLBACK;
--
-- Session A :
--   INSERT d'un nouveau photo_moderation_results pour ce slot, puis COMMIT.
--
-- Session B ensuite :
--   BEGIN;
--   SELECT public.review_profile_photo_commit(... ancien result_id ..., 'approved', ...);
--   -- doit échouer stale_submission
--   ROLLBACK;
--
-- Vérification locale du prédicat de verrou, sans écriture métier :

SELECT
  hashtext('00000000-0000-0000-0000-000000000001') AS lock_key_user,
  2 AS lock_key_slot,
  'FOR UPDATE sur les seules lignes existantes ne bloque pas une INSERT concurrente' AS pourquoi_advisory;
