-- Run AFTER 177 and its setup in the same outer transaction. Roll back all fixtures and DDL.
DO $$
DECLARE
  f1 uuid := current_setting('splove.dual.friend1')::uuid;
  s uuid := current_setting('splove.dual.sponsor')::uuid;
BEGIN
  IF (SELECT undo_swipe_credits FROM public.profiles WHERE id=s) IS DISTINCT FROM 5
    OR (SELECT undo_swipe_credits FROM public.profiles WHERE id=f1) IS DISTINCT FROM 3
    OR NOT EXISTS (SELECT 1 FROM public.referral_referee_return_rewards WHERE referee_id=f1 AND source='migration_176_conversion')
    OR EXISTS (SELECT 1 FROM public.referral_referee_return_rewards WHERE referee_id=s) THEN
    RAISE EXCEPTION 'FAIL backfill';
  END IF;
  IF EXISTS (SELECT 1 FROM public.referral_referee_return_rewards r
    LEFT JOIN public.referral_registration_claims q USING (referee_id)
    WHERE q.completed_at IS NULL) THEN
    RAISE EXCEPTION 'FAIL historical account incorrectly rewarded';
  END IF;
  IF NULLIF(current_setting('splove.dual.real_friend_before',true),'') IS NOT NULL THEN
    IF (SELECT undo_swipe_credits FROM public.profiles WHERE id='b6571b24-636f-45a7-989e-2e86f50b3afd')
         IS DISTINCT FROM current_setting('splove.dual.real_friend_before')::int + 1
      OR (SELECT COALESCE(undo_swipe_credits,0) FROM public.profiles WHERE id='c16cdd67-122f-4782-bf06-fd62b0f07b11')
         IS DISTINCT FROM current_setting('splove.dual.real_sponsor_before')::int THEN
      RAISE EXCEPTION 'FAIL existing local referral backfill';
    END IF;
    RAISE NOTICE 'PASS existing filleul-2512 credited once, existing sponsor balance preserved';
  END IF;
  IF has_table_privilege('authenticated','public.referral_referee_return_rewards','INSERT, UPDATE, DELETE, SELECT, TRUNCATE')
    OR has_table_privilege('anon','public.referral_referee_return_rewards','INSERT, UPDATE, DELETE, SELECT, TRUNCATE')
    OR has_function_privilege('authenticated','public.referral_award_referee_return()','EXECUTE')
    OR has_function_privilege('anon','public.referral_award_referee_return()','EXECUTE') THEN
    RAISE EXCEPTION 'FAIL client can access reward ledger or function';
  END IF;
  RAISE NOTICE 'PASS qualified 176 backfill only, ledger private, sponsor credits unchanged';
END $$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  n text;
  j jsonb;
  code text;
BEGIN
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  FOREACH n IN ARRAY ARRAY['friend2','friend3','friend4','incomplete'] LOOP
    PERFORM set_config('request.jwt.claim.sub',current_setting('splove.dual.' || n),true);
    code := CASE WHEN n IN ('friend3','friend4') THEN current_setting('splove.dual.selfcode') ELSE current_setting('splove.dual.code') END;
    j := public.claim_referral_invite(code);
    IF j->>'reserved' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL reservation %: %',n,j; END IF;
    j := public.complete_referral(auth.uid(),NULL);
    IF j->>'error' IS DISTINCT FROM 'profile_not_ready' THEN RAISE EXCEPTION 'FAIL early reward %: %',n,j; END IF;
  END LOOP;
  RAISE NOTICE 'PASS no early award before validated registration';
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.role','',true), set_config('request.jwt.claim.sub','',true);
UPDATE public.profiles SET photo1_status='approved', photo2_status='approved',
  profile_completed=true, onboarding_completed=true, onboarding_done=true
WHERE id IN (SELECT current_setting('splove.dual.' || n)::uuid FROM unnest(ARRAY['friend2','friend3','friend4','noinvite']) n);
UPDATE public.profiles SET photo1_status='approved', photo2_status='rejected',
  profile_completed=true, onboarding_completed=true, onboarding_done=true
WHERE id=current_setting('splove.dual.incomplete')::uuid;

SET LOCAL ROLE authenticated;
DO $$
DECLARE j jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.dual.incomplete'),true);
  j := public.complete_referral(auth.uid(),NULL);
  IF j->>'error' IS DISTINCT FROM 'profile_not_ready' THEN RAISE EXCEPTION 'FAIL rejected photo: %',j; END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.dual.noinvite'),true);
  j := public.complete_referral(auth.uid(),NULL);
  IF j->>'no_referral' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL no reservation: %',j; END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.dual.friend2'),true);
  j := public.complete_referral(auth.uid(),NULL);
  IF j->>'reward_granted' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'FAIL second sponsor award: %',j; END IF;
  j := public.get_my_referral_status();
  IF j->>'referee_reward_received' IS DISTINCT FROM 'true' OR j->>'reward_received' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'FAIL second referee state: %',j;
  END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.dual.friend3'),true);
  j := public.complete_referral(auth.uid(),NULL);
  IF j->>'reward_granted' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL referee becomes sponsor: %',j; END IF;
  j := public.complete_referral(auth.uid(),NULL);
  IF j->>'already_completed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FAIL duplicate completion: %',j; END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.dual.friend1'),true);
  j := public.get_my_referral_status();
  IF j->>'reward_received' IS DISTINCT FROM 'true' OR j->>'referee_reward_received' IS DISTINCT FROM 'true'
    OR j->>'successful_referrals' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'FAIL both roles: %',j; END IF;
  RAISE NOTICE 'PASS second friend earns own Return, previous referee earns sponsor Return, retry cannot double-credit';
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.role','',true), set_config('request.jwt.claim.sub','',true);
DO $$
BEGIN
  IF (SELECT undo_swipe_credits FROM public.profiles WHERE id=current_setting('splove.dual.sponsor')::uuid) IS DISTINCT FROM 5
    OR (SELECT undo_swipe_credits FROM public.profiles WHERE id=current_setting('splove.dual.friend1')::uuid) IS DISTINCT FROM 4
    OR (SELECT undo_swipe_credits FROM public.profiles WHERE id=current_setting('splove.dual.friend2')::uuid) IS DISTINCT FROM 1
    OR (SELECT undo_swipe_credits FROM public.profiles WHERE id=current_setting('splove.dual.friend3')::uuid) IS DISTINCT FROM 1
    OR (SELECT undo_swipe_credits FROM public.profiles WHERE id=current_setting('splove.dual.incomplete')::uuid) IS DISTINCT FROM 0
    OR (SELECT undo_swipe_credits FROM public.profiles WHERE id=current_setting('splove.dual.noinvite')::uuid) IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'FAIL exact balances before spending';
  END IF;
  -- Simulate spending a Return and losing the original conversion record.
  UPDATE public.profiles SET undo_swipe_credits=undo_swipe_credits-1 WHERE id=current_setting('splove.dual.friend1')::uuid;
  DELETE FROM public.referral_conversions WHERE referee_id=current_setting('splove.dual.friend3')::uuid;
END $$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE j jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.dual.friend4'),true);
  j := public.complete_referral(auth.uid(),NULL);
  IF j->>'reward_granted' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'FAIL sponsor credited again after spending: %',j; END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('splove.dual.friend1'),true);
  j := public.get_my_referral_status();
  IF j->>'reward_received' IS DISTINCT FROM 'true' OR j->>'referee_reward_received' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'FAIL lost lifetime flags: %',j;
  END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.role','',true), set_config('request.jwt.claim.sub','',true);
DO $$
DECLARE n text; k text; v_before jsonb; v_after jsonb;
BEGIN
  IF (SELECT undo_swipe_credits FROM public.profiles WHERE id=current_setting('splove.dual.friend1')::uuid) IS DISTINCT FROM 3
    OR (SELECT undo_swipe_credits FROM public.profiles WHERE id=current_setting('splove.dual.friend4')::uuid) IS DISTINCT FROM 1
    OR NOT EXISTS (SELECT 1 FROM public.referral_referee_return_rewards WHERE referee_id=current_setting('splove.dual.friend3')::uuid AND source='qualified_conversion') THEN
    RAISE EXCEPTION 'FAIL final lifetime reward';
  END IF;
  FOREACH n IN ARRAY ARRAY['sponsor','friend1','friend2','friend3','friend4','noinvite','incomplete'] LOOP
    v_before := current_setting('splove.dual.before_' || n)::jsonb;
    SELECT to_jsonb(p) INTO v_after FROM public.profiles p WHERE p.id=current_setting('splove.dual.' || n)::uuid;
    FOREACH k IN ARRAY ARRAY['boost_credits','second_chance_credits','rewind_credits','referral_plus_until','beta_splove_plus_unlocked'] LOOP
      IF v_before->k IS DISTINCT FROM v_after->k THEN RAISE EXCEPTION 'FAIL unrelated entitlement %: %',n,k; END IF;
    END LOOP;
  END LOOP;
  RAISE NOTICE 'PASS maximum two lifetime Returns by distinct roles; no third reward, no other paid entitlement changed';
END $$;
