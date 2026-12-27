-- SPLove : pont de compatibilite des likes de PRODUCTION.
-- VERSION DEFINITIVE : COMMIT.
-- Aucune migration n'est marquee comme appliquee.
-- Ne pas executer avant verification d'une sauvegarde restaurable.
-- Prend un verrou exclusif temporaire : choisir un moment calme.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
SET LOCAL idle_in_transaction_session_timeout = '30s';

LOCK TABLE public.likes IN ACCESS EXCLUSIVE MODE;

DO $check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'public.likes'::regclass
      AND attname = 'liker_id' AND atttypid = 'uuid'::regtype
      AND attnotnull AND NOT attisdropped
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'public.likes'::regclass
      AND attname = 'liked_id' AND atttypid = 'uuid'::regtype
      AND attnotnull AND NOT attisdropped
  ) THEN RAISE EXCEPTION 'SPLove181: production identity schema changed'; END IF;

  IF EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'public.likes'::regclass
      AND attname IN ('from_user','to_user') AND NOT attisdropped
  ) OR to_regprocedure('public.splove_sync_like_identity_181()') IS NOT NULL
  THEN RAISE EXCEPTION 'SPLove181: aliases or compatibility function already exist; stop'; END IF;

  -- Do not backfill if a business UPDATE trigger could have side effects.
  IF EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.likes'::regclass
      AND NOT tgisinternal AND tgenabled <> 'D'
      AND (tgtype::integer & 16) <> 0
  ) THEN RAISE EXCEPTION 'SPLove181: unexpected UPDATE trigger; stop'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attname='liker_id'
    JOIN pg_attribute b ON b.attrelid=i.indrelid AND b.attname='liked_id'
    WHERE i.indrelid='public.likes'::regclass
      AND i.indisunique AND i.indisvalid AND i.indisready AND i.indimmediate
      AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=2
      AND ((i.indkey[0]=a.attnum AND i.indkey[1]=b.attnum)
        OR (i.indkey[0]=b.attnum AND i.indkey[1]=a.attnum))
  ) THEN RAISE EXCEPTION 'SPLove181: historical unique identity key missing'; END IF;
END;
$check$;

-- Historical likes, IDs, timestamps, intents and expiration are preserved.
-- Only the two new alias columns are populated.
ALTER TABLE public.likes ADD COLUMN from_user uuid, ADD COLUMN to_user uuid;
UPDATE public.likes SET from_user=liker_id, to_user=liked_id;
ALTER TABLE public.likes
  ALTER COLUMN from_user SET NOT NULL,
  ALTER COLUMN to_user SET NOT NULL,
  ADD CONSTRAINT likes_from_user_to_user_bridge_181 UNIQUE (from_user,to_user),
  ADD CONSTRAINT likes_identity_aliases_match_181
    CHECK (from_user=liker_id AND to_user=liked_id AND liker_id<>liked_id);

-- Exact function definition from the already-tested migration 181.
CREATE OR REPLACE FUNCTION public.splove_sync_like_identity_181()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
  NEW.liker_id := coalesce(NEW.liker_id, NEW.from_user);
  NEW.liked_id := coalesce(NEW.liked_id, NEW.to_user);
  NEW.from_user := coalesce(NEW.from_user, NEW.liker_id);
  NEW.to_user := coalesce(NEW.to_user, NEW.liked_id);

  IF NEW.liker_id IS NULL OR NEW.liked_id IS NULL
     OR NEW.from_user IS DISTINCT FROM NEW.liker_id
     OR NEW.to_user IS DISTINCT FROM NEW.liked_id
     OR NEW.liker_id = NEW.liked_id THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514', MESSAGE = 'LIKE_IDENTITY_INVALID';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.liker_id IS DISTINCT FROM OLD.liker_id
       OR NEW.liked_id IS DISTINCT FROM OLD.liked_id
       OR NEW.from_user IS DISTINCT FROM OLD.from_user
       OR NEW.to_user IS DISTINCT FROM OLD.to_user THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514', MESSAGE = 'LIKE_IDENTITY_IMMUTABLE';
    END IF;
  END IF;

  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.splove_sync_like_identity_181()
FROM PUBLIC, anon, authenticated;

CREATE TRIGGER a00_splove_sync_like_identity_181
BEFORE INSERT OR UPDATE ON public.likes
FOR EACH ROW EXECUTE FUNCTION public.splove_sync_like_identity_181();

DO $verify$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.likes
    WHERE from_user IS DISTINCT FROM liker_id OR to_user IS DISTINCT FROM liked_id
  ) THEN RAISE EXCEPTION 'SPLove181: identity mismatch'; END IF;
  RAISE NOTICE 'PASS: existing identities are synchronized; transaction will commit.';
END;
$verify$;

COMMIT;
