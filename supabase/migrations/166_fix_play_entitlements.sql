BEGIN;

ALTER TABLE public.user_entitlements
ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb,
ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS user_entitlements_pair_unique
ON public.user_entitlements (user_id, feature_key);

COMMIT;
