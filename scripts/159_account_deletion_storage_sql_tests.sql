-- Tests 159 — conteneur isolé 54333 uniquement, UUID fictifs.
-- Ne pas exécuter sur 54322 / 54330 / 54331 / 54332 / prod.
\set ON_ERROR_STOP on

CREATE TABLE IF NOT EXISTS public._159_test_results (
  test text PRIMARY KEY,
  status text NOT NULL,
  detail text
);
DELETE FROM public._159_test_results;

DO $$
DECLARE
  v_id uuid;
  v_blocked boolean := false;
  v_key text;
  v_n int;
BEGIN
  IF to_regclass('public.account_deletion_ops_events') IS NULL
     OR to_regprocedure('public.record_account_deletion_ops_event(text,text,integer,text)') IS NULL THEN
    INSERT INTO public._159_test_results VALUES ('S1','failed','ops objects missing');
    RETURN;
  END IF;
  BEGIN
    PERFORM public.enable_account_deletion_storage_purge_cron();
  EXCEPTION WHEN OTHERS THEN
    v_blocked := SQLERRM ILIKE '%storage_purge_cron_disabled%';
  END;
  IF v_blocked THEN
    INSERT INTO public._159_test_results VALUES ('S1','passed','ops table present; cron enable refused');
  ELSE
    INSERT INTO public._159_test_results VALUES ('S1','failed','cron enable did not refuse');
  END IF;

  BEGIN
    PERFORM public.record_account_deletion_ops_event(
      'storage_repeated_failure', 'bad@key!', 5, 'x'
    );
    INSERT INTO public._159_test_results VALUES ('S2','failed','accepted PII-like user_key');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public._159_test_results VALUES ('S2','passed','invalid user_key rejected');
  END;

  v_id := public.record_account_deletion_ops_event(
    'storage_repeated_failure', '11111111', 5, 'storage_prefix_not_empty'
  );
  SELECT e.user_key INTO v_key
  FROM public.account_deletion_ops_events e WHERE e.id = v_id;
  IF v_key = '11111111' THEN
    INSERT INTO public._159_test_results VALUES ('S3','passed','alert stored with 8-char key only');
  ELSE
    INSERT INTO public._159_test_results VALUES ('S3','failed','key='||coalesce(v_key,'null'));
  END IF;

  INSERT INTO public.account_deletion_requests (user_id, status, storage_attempts, next_retry_at)
  VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'storage_pending', 6, now() - interval '1 second')
  ON CONFLICT (user_id) DO UPDATE
    SET status = 'storage_pending', storage_attempts = 6, next_retry_at = now() - interval '1 second';
  SELECT count(*) INTO v_n FROM public.list_account_deletion_storage_stuck(now());
  IF v_n >= 1 THEN
    INSERT INTO public._159_test_results VALUES ('S4','passed','stuck jobs detectable without email');
  ELSE
    INSERT INTO public._159_test_results VALUES ('S4','failed','stuck list empty');
  END IF;

  IF to_regclass('cron.job') IS NOT NULL THEN
    SELECT count(*) INTO v_n FROM cron.job
     WHERE command ILIKE '%purge_account_deletion_evidence%';
    IF v_n > 0 THEN
      INSERT INTO public._159_test_results VALUES ('S5','failed','evidence cron job exists');
      RETURN;
    END IF;
  END IF;
  INSERT INTO public._159_test_results VALUES ('S5','passed','evidence purge not scheduled');
END;
$$;

DELETE FROM public.account_deletion_requests
 WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
DELETE FROM public.account_deletion_ops_events
 WHERE user_key IN ('11111111', 'aaaaaaaa');

SELECT test, status, detail FROM public._159_test_results ORDER BY test;
