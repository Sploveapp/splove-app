-- Notify each beneficiary once, only for a server-granted Return.
-- Run atomically after 177. Never grant, reset or consume credits here.
LOCK TABLE public.referral_referee_return_rewards, public.referral_return_rewards,
  public.in_app_notifications IN SHARE ROW EXCLUSIVE MODE;

-- Reject any pre-existing noncanonical reserved rows rather than letting an
-- untrusted notification suppress a real gift during deduplication.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.in_app_notifications n
    WHERE (n.kind IN ('referral_sponsor_reward', 'referral_referee_reward')
      OR starts_with(coalesce(n.dedupe_key, ''), 'referral_return_reward:'))
      AND NOT EXISTS (
        SELECT 1 FROM (
          SELECT referrer_id AS user_id, recorded_at, 'referral_sponsor_reward' AS kind,
            'referral_return_reward:sponsor' AS dedupe_key
          FROM public.referral_return_rewards WHERE source = 'first_conversion'
          UNION ALL
          SELECT referee_id, recorded_at, 'referral_referee_reward', 'referral_return_reward:referee'
          FROM public.referral_referee_return_rewards
          WHERE source IN ('qualified_conversion', 'migration_176_conversion')
        ) r
        WHERE r.user_id = n.user_id AND r.kind = n.kind AND r.dedupe_key = n.dedupe_key
          AND r.recorded_at = n.created_at AND n.title = '' AND n.message = ''
          AND n.exempt_daily_cap IS TRUE AND n.payload = '{"route":"/splove-plus"}'::jsonb
      )
  ) THEN
    RAISE EXCEPTION 'Noncanonical reserved referral notification already exists';
  END IF;
END $$;

-- Existing notification RPCs accept generic kinds. Guard the reserved kinds
-- and keys at the table boundary; clients may only change read state.
CREATE OR REPLACE FUNCTION public.referral_return_reward_notification_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_new_reserved boolean := NEW.kind IN ('referral_sponsor_reward', 'referral_referee_reward')
    OR starts_with(coalesce(NEW.dedupe_key, ''), 'referral_return_reward:');
  v_recorded_at timestamptz;
  v_key text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF v_new_reserved OR OLD.kind IN ('referral_sponsor_reward', 'referral_referee_reward')
       OR starts_with(coalesce(OLD.dedupe_key, ''), 'referral_return_reward:') THEN
      IF (to_jsonb(NEW) - 'read') IS DISTINCT FROM (to_jsonb(OLD) - 'read') THEN
        RAISE EXCEPTION 'Reward notification metadata is server-owned' USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NOT v_new_reserved THEN RETURN NEW; END IF;
  -- Legitimate INSERTs are nested in the reward ledger trigger, or are the
  -- migration owner's backfill. A user-facing generic RPC is neither.
  IF pg_trigger_depth() < 2 AND (auth.uid() IS NOT NULL
      OR coalesce(auth.role(), '') IN ('authenticated', 'anon')) THEN
    RAISE EXCEPTION 'Reward notification requires a server grant' USING ERRCODE = '42501';
  END IF;
  IF NEW.kind = 'referral_sponsor_reward' THEN
    v_key := 'referral_return_reward:sponsor';
    SELECT recorded_at INTO v_recorded_at FROM public.referral_return_rewards
      WHERE referrer_id = NEW.user_id AND source = 'first_conversion';
  ELSIF NEW.kind = 'referral_referee_reward' THEN
    v_key := 'referral_return_reward:referee';
    SELECT recorded_at INTO v_recorded_at FROM public.referral_referee_return_rewards
      WHERE referee_id = NEW.user_id AND source IN ('qualified_conversion', 'migration_176_conversion');
  END IF;
  IF v_recorded_at IS NULL OR NEW.dedupe_key IS DISTINCT FROM v_key
    OR NEW.created_at IS DISTINCT FROM v_recorded_at
    OR NEW.title IS DISTINCT FROM '' OR NEW.message IS DISTINCT FROM ''
    OR NEW.read IS DISTINCT FROM false OR NEW.exempt_daily_cap IS DISTINCT FROM true
    OR NEW.payload IS DISTINCT FROM '{"route":"/splove-plus"}'::jsonb THEN
    RAISE EXCEPTION 'Invalid referral reward notification' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.referral_return_reward_notification_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_referral_return_reward_notification_guard ON public.in_app_notifications;
CREATE TRIGGER trg_referral_return_reward_notification_guard
BEFORE INSERT OR UPDATE ON public.in_app_notifications
FOR EACH ROW EXECUTE FUNCTION public.referral_return_reward_notification_guard();

CREATE OR REPLACE FUNCTION public.referral_emit_return_reward_notification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_user_id uuid;
  v_kind text;
  v_key text;
BEGIN
  IF TG_TABLE_NAME = 'referral_return_rewards' AND NEW.source = 'first_conversion' THEN
    v_user_id := NEW.referrer_id;
    v_kind := 'referral_sponsor_reward';
    v_key := 'referral_return_reward:sponsor';
  ELSIF TG_TABLE_NAME = 'referral_referee_return_rewards'
    AND NEW.source IN ('qualified_conversion', 'migration_176_conversion') THEN
    v_user_id := NEW.referee_id;
    v_kind := 'referral_referee_reward';
    v_key := 'referral_return_reward:referee';
  ELSE
    RETURN NEW;
  END IF;
  INSERT INTO public.in_app_notifications
    (user_id, kind, title, message, read, exempt_daily_cap, payload, dedupe_key, created_at)
  VALUES (v_user_id, v_kind, '', '', false, true, '{"route":"/splove-plus"}'::jsonb, v_key, NEW.recorded_at)
  ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.referral_emit_return_reward_notification() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_referral_referee_return_notification ON public.referral_referee_return_rewards;
CREATE TRIGGER trg_referral_referee_return_notification
AFTER INSERT ON public.referral_referee_return_rewards
FOR EACH ROW EXECUTE FUNCTION public.referral_emit_return_reward_notification();
DROP TRIGGER IF EXISTS trg_referral_sponsor_return_notification ON public.referral_return_rewards;
CREATE TRIGGER trg_referral_sponsor_return_notification
AFTER INSERT ON public.referral_return_rewards
FOR EACH ROW EXECUTE FUNCTION public.referral_emit_return_reward_notification();

-- Existing real awards also get their notification. Historical sponsor ledger
-- entries that did not grant a Return are excluded. Never re-open a read event.
INSERT INTO public.in_app_notifications
  (user_id, kind, title, message, read, exempt_daily_cap, payload, dedupe_key, created_at)
SELECT referee_id, 'referral_referee_reward', '', '', false, true, '{"route":"/splove-plus"}'::jsonb,
  'referral_return_reward:referee', recorded_at
FROM public.referral_referee_return_rewards WHERE source IN ('qualified_conversion', 'migration_176_conversion')
UNION ALL
SELECT referrer_id, 'referral_sponsor_reward', '', '', false, true, '{"route":"/splove-plus"}'::jsonb,
  'referral_return_reward:sponsor', recorded_at
FROM public.referral_return_rewards WHERE source = 'first_conversion'
ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;

-- Match the existing bell filter, including its new gifts; retain user scope.
CREATE OR REPLACE FUNCTION public.mark_all_in_app_notifications_read()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  UPDATE public.in_app_notifications n SET read = true
  WHERE n.user_id = auth.uid() AND n.read = false
    AND n.kind IN (
      'new_like', 'play_sent', 'new_match', 'new_message',
      'activity_proposed', 'activity_accepted', 'activity_counter', 'meetup_confirmed',
      'coup_franc_received', 'referral_sponsor_reward', 'referral_referee_reward'
    );
END $$;
REVOKE ALL ON FUNCTION public.mark_all_in_app_notifications_read() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_all_in_app_notifications_read() TO authenticated;
