ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS subscriptions_select_active_public
ON public.subscriptions;

DROP POLICY IF EXISTS subscriptions_select_own
ON public.subscriptions;

CREATE POLICY subscriptions_select_own
ON public.subscriptions
FOR SELECT TO authenticated
USING (profile_id = auth.uid());

DROP POLICY IF EXISTS subscriptions_select_own_guard
ON public.subscriptions;

CREATE POLICY subscriptions_select_own_guard
ON public.subscriptions
AS RESTRICTIVE
FOR SELECT TO authenticated
USING (profile_id = auth.uid());

REVOKE ALL ON public.subscriptions
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.subscriptions TO authenticated;
