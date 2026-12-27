LOCK TABLE public.likes IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.likes
    WHERE from_user IS NULL OR to_user IS NULL
       OR (liker_id IS NOT NULL AND liker_id IS DISTINCT FROM from_user)
       OR (liked_id IS NOT NULL AND liked_id IS DISTINCT FROM to_user)
       OR from_user = to_user
  ) THEN
    RAISE EXCEPTION 'LIKES_EXISTING_IDENTITIES_CONFLICT';
  END IF;
END $$;

UPDATE public.likes
SET liker_id = from_user, liked_id = to_user
WHERE liker_id IS NULL OR liked_id IS NULL;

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

DROP TRIGGER IF EXISTS a00_splove_sync_like_identity_181
ON public.likes;

CREATE TRIGGER a00_splove_sync_like_identity_181
BEFORE INSERT OR UPDATE ON public.likes
FOR EACH ROW
EXECUTE FUNCTION public.splove_sync_like_identity_181();

ALTER TABLE public.likes
  ALTER COLUMN liker_id SET NOT NULL,
  ALTER COLUMN liked_id SET NOT NULL;

ALTER TABLE public.likes
DROP CONSTRAINT IF EXISTS likes_identity_aliases_match_181;

ALTER TABLE public.likes
ADD CONSTRAINT likes_identity_aliases_match_181
CHECK (
  from_user = liker_id
  AND to_user = liked_id
  AND liker_id <> liked_id
);
