#!/bin/sh
# Deux workers Docker simultanés — UUID fictifs, conteneur 54333 uniquement.
set -eu
CONTAINER="${SPLOVE_STORAGE_PURGE_CONTAINER:-splove-158-dev-20261024}"
U1="c1111111-1111-4111-8111-111111111111"
U2="c2222222-2222-4222-8222-222222222222"

psqlc() {
  docker exec -e PGPASSWORD=restore-test-local-only "$CONTAINER" \
    psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -Atq -c "$1"
}

psqlc "DELETE FROM public.account_deletion_requests WHERE user_id IN ('$U1'::uuid, '$U2'::uuid);
INSERT INTO public.account_deletion_requests (user_id, status, storage_attempts, next_retry_at)
VALUES ('$U1', 'storage_pending', 0, now() - interval '1 second');"

WORKER_SQL="BEGIN;
SELECT string_agg(user_id::text, ',') FROM public.claim_account_deletion_storage_jobs(1);
SELECT pg_sleep(2);
COMMIT;"

docker exec -e PGPASSWORD=restore-test-local-only "$CONTAINER" \
  psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -Atq -c "$WORKER_SQL" > /tmp/splove-159-w1.txt &
p1=$!
docker exec -e PGPASSWORD=restore-test-local-only "$CONTAINER" \
  psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -Atq -c "$WORKER_SQL" > /tmp/splove-159-w2.txt &
p2=$!
wait "$p1"
wait "$p2"

w1=$(tr -d '\n' < /tmp/splove-159-w1.txt)
w2=$(tr -d '\n' < /tmp/splove-159-w2.txt)
echo "worker1=$w1"
echo "worker2=$w2"

got1=0
got2=0
echo "$w1" | grep -q "$U1" && got1=1
echo "$w2" | grep -q "$U1" && got2=1
sum=$((got1 + got2))
if [ "$sum" -ne 1 ]; then
  echo "FAIL C1: expected exactly one worker to claim $U1 (got $sum)"
  psqlc "DELETE FROM public.account_deletion_requests WHERE user_id IN ('$U1'::uuid, '$U2'::uuid);"
  exit 1
fi
echo "PASS C1: SKIP LOCKED — un seul worker a le lease"

psqlc "DELETE FROM public.account_deletion_requests WHERE user_id IN ('$U1'::uuid, '$U2'::uuid);
INSERT INTO public.account_deletion_requests (user_id, status, storage_attempts, next_retry_at)
VALUES
  ('$U1', 'storage_pending', 0, now() - interval '1 second'),
  ('$U2', 'storage_pending', 0, now() - interval '1 second');"

docker exec -e PGPASSWORD=restore-test-local-only "$CONTAINER" \
  psql -U supabase_admin -d postgres -Atq -c "SELECT string_agg(left(user_id::text,8), ',') FROM public.claim_account_deletion_storage_jobs(1);" > /tmp/splove-159-w1b.txt &
q1=$!
docker exec -e PGPASSWORD=restore-test-local-only "$CONTAINER" \
  psql -U supabase_admin -d postgres -Atq -c "SELECT string_agg(left(user_id::text,8), ',') FROM public.claim_account_deletion_storage_jobs(1);" > /tmp/splove-159-w2b.txt &
q2=$!
wait "$q1"
wait "$q2"
a=$(tr -d '\n' < /tmp/splove-159-w1b.txt)
b=$(tr -d '\n' < /tmp/splove-159-w2b.txt)
echo "split1=$a"
echo "split2=$b"
if [ "$a" = "$b" ]; then
  echo "FAIL C2: both workers claimed the same keys"
  psqlc "DELETE FROM public.account_deletion_requests WHERE user_id IN ('$U1'::uuid, '$U2'::uuid);"
  exit 1
fi
echo "PASS C2: two due jobs split across workers"

psqlc "UPDATE public.account_deletion_requests SET status='completed', next_retry_at=NULL WHERE user_id IN ('$U1'::uuid, '$U2'::uuid);"
again=$(psqlc "SELECT count(*) FROM public.claim_account_deletion_storage_jobs(20) WHERE user_id IN ('$U1'::uuid, '$U2'::uuid);")
if [ "$again" != "0" ]; then
  echo "FAIL C3: completed rows were claimed again"
  exit 1
fi
echo "PASS C3: completed is idempotent (no re-claim)"

psqlc "DELETE FROM public.account_deletion_requests WHERE user_id IN ('$U1'::uuid, '$U2'::uuid);"
echo "ALL CONCURRENCY PASSED"
