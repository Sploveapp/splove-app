#!/bin/zsh
# Sauvegarde logique en lecture seule de la base Supabase de production.
# N'applique aucune migration et n'écrit rien dans la base.
# Le mot de passe reste en mémoire : pas d'argument, pas de journal, pas de fichier.
# Avec --db-url, le CLI n'utilise pas --password. Il lit PGPASSWORD.
set -euo pipefail
umask 077

if [[ "${ZSH_EVAL_CONTEXT:-}" == *file* ]]; then
  echo "Lance ce script comme une commande. Ne le source pas."
  return 1 2>/dev/null || exit 1
fi

if [[ -o xtrace ]]; then
  echo "Le mode trace est actif. Relance cette fenêtre sans set -x."
  exit 1
fi

PROJECT_REF="qkcmtnhkfhxnfsbybugf"
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
DEST="${HOME}/Desktop/SPLOVE-BACKUPS/2026-10-16-apres-154"

cleanup() {
  unset DB_PASSWORD
  unset PGPASSWORD
  unset URL
}
trap cleanup EXIT

if ! docker info >/dev/null 2>&1; then
  echo "Docker n'est pas démarré. Ouvre Docker Desktop, attends qu'il soit prêt, puis relance ce script."
  exit 1
fi

if ! command -v supabase >/dev/null 2>&1; then
  echo "La commande supabase est introuvable."
  exit 1
fi

case "$DEST" in
  *2026-10-12-avant-154*|*2026-10-13-avant-156*|*2026-10-15-avant-154*)
    echo "Dossier protégé. Export annulé."
    exit 1
    ;;
esac
if [[ "$DEST" != "${HOME}/Desktop/SPLOVE-BACKUPS/2026-10-16-apres-154" ]]; then
  echo "Dossier refusé. Export annulé."
  exit 1
fi
if [[ -e "$DEST/roles.sql" || -e "$DEST/schema.sql" || -e "$DEST/data.sql" ]]; then
  echo "Une sauvegarde existe déjà dans ce dossier. Elle n'est pas écrasée."
  exit 1
fi

mkdir -p "$DEST"
chmod 700 "$DEST"

echo "Colle seulement l'hôte indiqué dans Connect → Session pooler."
echo "Exemple de forme : aws-0-REGION.pooler.supabase.com"
echo "N'ajoute ni utilisateur, ni mot de passe, ni barre."
read -r "DB_HOST?Hôte : "

case "$DB_HOST" in
  *pooler.supabase.com)
    DB_USER="postgres.${PROJECT_REF}"
    ;;
  "db.${PROJECT_REF}.supabase.co"|"db.${PROJECT_REF}.supabase.com")
    DB_USER="postgres"
    ;;
  *)
    echo "Hôte refusé. Utilise le Session pooler (port 5432), ou la connexion directe si elle répond en IPv6."
    exit 1
    ;;
esac

read -rs "DB_PASSWORD?Mot de passe de la base, saisie masquée : "
echo
if [[ -z "${DB_PASSWORD}" ]]; then
  echo "Mot de passe vide."
  exit 1
fi

URL="postgresql://${DB_USER}@${DB_HOST}:5432/postgres"

run_dump() {
  local label="$1"
  shift
  echo "$label"
  if ! PGPASSWORD="$DB_PASSWORD" supabase "$@"; then
    rm -f "$DEST/roles.sql" "$DEST/schema.sql" "$DEST/data.sql"
    echo "Export interrompu. Les fichiers incomplets ont été supprimés."
    exit 1
  fi
}

cd "$ROOT"
run_dump "Export des rôles…" \
  db dump --db-url "$URL" --role-only -f "$DEST/roles.sql"
run_dump "Export du schéma, y compris les droits…" \
  db dump --db-url "$URL" -f "$DEST/schema.sql"
run_dump "Export des données…" \
  db dump --db-url "$URL" --data-only --use-copy \
  -x "storage.buckets_vectors" -x "storage.vector_indexes" \
  -f "$DEST/data.sql"

unset DB_PASSWORD
unset PGPASSWORD

chmod 600 "$DEST"/*.sql

echo
echo "Vérification locale. Aucune ligne de données n'est affichée."
shasum -a 256 "$DEST/roles.sql" "$DEST/schema.sql" "$DEST/data.sql"
wc -c "$DEST/roles.sql" "$DEST/schema.sql" "$DEST/data.sql"

echo
echo "Repères dans le schéma :"
grep -c "user_has_feature" "$DEST/schema.sql" | awk '{print "user_has_feature:", $1}'
grep -c "commerce_suspensions" "$DEST/schema.sql" | awk '{print "commerce_suspensions dans le schéma:", $1}'
grep -c "commerce_suspensions" "$DEST/data.sql" | awk '{print "commerce_suspensions dans les données:", $1}'
grep -c "GRANT " "$DEST/schema.sql" | awk '{print "GRANT:", $1}'
grep -c "ENABLE ROW LEVEL SECURITY" "$DEST/schema.sql" | awk '{print "RLS:", $1}'
grep -c "CREATE POLICY" "$DEST/schema.sql" | awk '{print "policies:", $1}'

echo
echo "Tables présentes dans les données (noms seuls) :"
grep -E '^COPY ' "$DEST/data.sql" | sed -E 's/ \(.*//' | sort

echo
echo "Dossier : $DEST"
echo "Ne colle pas ces fichiers dans le chat et ne les ajoute pas à git."
