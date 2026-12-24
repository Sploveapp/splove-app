-- Apple IAP — idempotence UPSERT par originalTransactionId (provider = apple).
-- Ne modifie pas discover_user_has_splove_plus ni les droits bêta/parrainage.

CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_apple_external_id
  ON public.subscriptions (provider, external_id)
  WHERE provider = 'apple' AND external_id IS NOT NULL;

COMMENT ON INDEX public.idx_subscriptions_apple_external_id IS
  'Une transaction Apple (originalTransactionId) ne peut être liée qu''à une seule ligne subscription.';
