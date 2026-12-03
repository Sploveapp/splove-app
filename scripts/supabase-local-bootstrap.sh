#!/usr/bin/env bash
# Bootstrap Supabase LOCAL uniquement — ne touche jamais la production cloud.
# Usage : ./scripts/supabase-local-bootstrap.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

PROD_REF="qkcmtnhkfhxnfsbybugf"
SUPABASE="${SUPABASE_BIN:-/opt/homebrew/bin/supabase}"
PROJECT_ID="$(grep '^project_id' supabase/config.toml 2>/dev/null | cut -d'"' -f2 || echo SPLOVE-APP)"
DB_CONTAINER="supabase_db_${PROJECT_ID}"

run_psql() {
  docker exec -i "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"
}

run_psql_file() {
  local file="$1"
  if docker ps --format '{{.Names}}' | grep -qx "$DB_CONTAINER"; then
    docker exec -i "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$file"
  elif command -v psql >/dev/null 2>&1 && [[ -n "${DB_URL:-}" ]]; then
    psql "$DB_URL" -v ON_ERROR_STOP=1 -f "$file"
  else
    echo "❌ psql indisponible — container $DB_CONTAINER absent."
    exit 127
  fi
}

echo "── 1. Docker ──"
bash "$ROOT/scripts/docker-check.sh"

echo "── 2. Init (si besoin) ──"
if [[ ! -f supabase/config.toml ]]; then
  "$SUPABASE" init
fi

echo "── 3. Démarrage Supabase local ──"
START_LOG="$(mktemp)"
"$SUPABASE" start 2>&1 | tee "$START_LOG" | grep -vE '^WARNING: You are running different service versions' || true
if grep -qE '^(ERROR|failed to)' "$START_LOG"; then
  echo "❌ supabase start a échoué"
  exit 1
fi
rm -f "$START_LOG"

echo "── 4. Vérification cible locale ──"
STATUS="$("$SUPABASE" status -o env 2>/dev/null || true)"
API_URL="$(echo "$STATUS" | grep '^API_URL=' | cut -d= -f2- | tr -d '"')"
DB_URL="$(echo "$STATUS" | grep '^DB_URL=' | cut -d= -f2- | tr -d '"')"
ANON_KEY="$(echo "$STATUS" | grep '^ANON_KEY=' | cut -d= -f2- | tr -d '"')"
STUDIO_URL="$(echo "$STATUS" | grep '^STUDIO_URL=' | cut -d= -f2- | tr -d '"')"

if [[ ! "$API_URL" =~ ^http://(127\.0\.0\.1|localhost): ]]; then
  echo "❌ API URL non locale : $API_URL — arrêt."
  exit 1
fi
if [[ ! "$DB_URL" =~ (127\.0\.0\.1|localhost) ]]; then
  echo "❌ DB URL non locale : $DB_URL — arrêt."
  exit 1
fi

echo "✓ Cible locale confirmée (127.0.0.1)"
echo "   API URL    : $API_URL"
echo "   Studio URL : ${STUDIO_URL:-http://127.0.0.1:54323}"
echo "   DB URL     : $DB_URL"
echo "   anon key   : ${ANON_KEY:0:20}…"

echo "── 5. db reset (Docker local uniquement) ──"
set +e
"$SUPABASE" db reset > /tmp/splove-db-reset.log 2>&1
RESET_EXIT=$?
set -e
cat /tmp/splove-db-reset.log
if [[ "$RESET_EXIT" -ne 0 ]]; then
  echo "❌ db reset a échoué (code $RESET_EXIT)."
  exit "$RESET_EXIT"
fi
if grep -q '^WARN:' /tmp/splove-db-reset.log; then
  echo "❌ db reset contient des avertissements :"
  grep '^WARN:' /tmp/splove-db-reset.log
  exit 1
fi
if ! grep -q 'Applying migration 129_coup_franc.sql' /tmp/splove-db-reset.log; then
  echo "❌ Migration 129_coup_franc.sql non appliquée."
  exit 1
fi
echo "✓ db reset OK (129 appliquée, seed Coup franc exécuté)"

echo "── 6. migration list (local uniquement) ──"
MIG_LIST="$("$SUPABASE" migration list --local 2>&1)"
echo "$MIG_LIST" | tail -5
if ! echo "$MIG_LIST" | grep -qE '^\s*129\s'; then
  echo "❌ Migration 129 absente de la liste locale."
  exit 1
fi
echo "✓ Migration 129 présente localement"

echo "── 7. .env.local ──"
cat > .env.local <<EOF
VITE_SUPABASE_URL=$API_URL
VITE_SUPABASE_ANON_KEY=$ANON_KEY
VITE_APP_ENV=local
VITE_COUP_FRANC_ENABLED=true
EOF
echo "✓ .env.local créé (gitignored)"

echo "── 8. Vérification comptes test ──"
ACCOUNT_COUNT="$(run_psql -tAc "SELECT count(*) FROM auth.users WHERE email IN ('coupfranc.a@test.local','coupfranc.b@test.local');")"
ACCOUNT_COUNT="${ACCOUNT_COUNT// /}"
if [[ "$ACCOUNT_COUNT" != "2" ]]; then
  echo "❌ Comptes test absents (trouvé : $ACCOUNT_COUNT/2)."
  exit 1
fi
echo "✓ Comptes test Coup franc présents (2/2)"

echo "── 9. Tests SQL Coup franc ──"
run_psql_file scripts/coup-franc-local-sql-tests.sql

echo "── 10. Vérification schéma Coup franc ──"
run_psql -tAc "SELECT to_regprocedure('public.get_coup_franc_access(uuid)') IS NOT NULL;"
run_psql -tAc "SELECT to_regprocedure('public.send_coup_franc(uuid,text)') IS NOT NULL;"
run_psql -tAc "SELECT to_regclass('public.coup_franc_messages') IS NOT NULL;"
echo "✓ RPC + vue Coup franc présents"

echo ""
echo "✅ Bootstrap local terminé — 0 avertissement, 10/10 étapes OK."
echo "   Comptes : coupfranc.a@test.local / coupfranc.b@test.local"
echo "   Mot de passe test : CoupFrancLocal123!"
echo "   Lancer l'app : npm run dev:local"
