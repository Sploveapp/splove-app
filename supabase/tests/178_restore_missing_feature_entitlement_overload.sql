-- LOCAL ONLY: run inside BEGIN/ROLLBACK, after 178.
-- The two accounts are existing local TEST profiles. No new account, match
-- or permanent swipe is created. Do not use this fixture on production.
DO $$
DECLARE
  f uuid := 'b6571b24-636f-45a7-989e-2e86f50b3afd';
  s uuid := 'c16cdd67-122f-4782-bf06-fd62b0f07b11';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id=f AND email='filleul-2512@example.com')
    OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id=s AND email='moderation-2412@example.com') THEN
    RAISE EXCEPTION 'Expected local test accounts do not exist; stop';
  END IF;
  IF (SELECT undo_swipe_credits FROM public.profiles WHERE id=f) IS DISTINCT FROM 1
    OR (SELECT undo_swipe_credits FROM public.profiles WHERE id=s) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'Expected exactly one existing Return per test account; stop';
  END IF;
  IF has_function_privilege('authenticated', 'public.user_has_feature(uuid,text)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.user_has_feature(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Private uid-overload is callable by clients';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.user_has_feature(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Public session-bound interface unavailable';
  END IF;
  RAISE NOTICE 'PASS existing balances preserved; private function not callable by clients';
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true),
       set_config('request.jwt.claim.sub','b6571b24-636f-45a7-989e-2e86f50b3afd',true);
DO $$
DECLARE j jsonb;
BEGIN
  IF public.user_has_feature('__splove_missing_feature_test__') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Unknown feature was granted';
  END IF;
  IF public.user_has_feature('undo_swipe_return') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Test account has an unlimited entitlement; cannot test consumable-only behavior';
  END IF;
  j := public.get_discover_rewind_status();
  IF j->>'undo_credits' IS DISTINCT FROM '1'
    OR j->>'has_undo_feature' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Reward not recognized as consumable: %', j;
  END IF;
  RAISE NOTICE 'PASS Return status recognizes the one earned credit, not unlimited access';

  j := public.record_discover_swipe('c16cdd67-122f-4782-bf06-fd62b0f07b11','pass',0,false);
  IF j->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Test swipe failed: %',j; END IF;
  j := public.get_discover_rewind_status();
  IF j->>'can_rewind' IS DISTINCT FROM 'true' OR j->>'undo_credits' IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'Cannot use earned Return: %',j;
  END IF;
  j := public.rewind_last_discover_swipe();
  IF j->>'ok' IS DISTINCT FROM 'true' OR j->>'target_id' IS DISTINCT FROM 'c16cdd67-122f-4782-bf06-fd62b0f07b11' THEN
    RAISE EXCEPTION 'Server failed to restore target: %',j;
  END IF;
  j := public.get_discover_rewind_status();
  IF j->>'undo_credits' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'Credit not consumed exactly once: %',j;
  END IF;
  RAISE NOTICE 'PASS server restores the passed profile and debits exactly one Return';
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.role','',true), set_config('request.jwt.claim.sub','',true);
DO $$
BEGIN
  IF (SELECT undo_swipe_credits FROM public.profiles WHERE id='b6571b24-636f-45a7-989e-2e86f50b3afd') IS DISTINCT FROM 0
    OR (SELECT undo_swipe_credits FROM public.profiles WHERE id='c16cdd67-122f-4782-bf06-fd62b0f07b11') IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'Unexpected balance after simulated debit';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.referral_referee_return_rewards WHERE referee_id='b6571b24-636f-45a7-989e-2e86f50b3afd')
    OR NOT EXISTS (SELECT 1 FROM public.referral_return_rewards WHERE referrer_id='c16cdd67-122f-4782-bf06-fd62b0f07b11') THEN
    RAISE EXCEPTION 'Lifetime reward history lost';
  END IF;
  RAISE NOTICE 'PASS other account and lifetime reward records unchanged; ROLLBACK will restore the test credit';
END $$;
