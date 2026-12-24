#!/bin/zsh
# Export en lecture seule du schéma et des données Auth.
# N'écrit rien dans la base. Ne touche pas roles.sql, schema.sql ni data.sql.
# Ne supprime pas le conteneur splove-restore-test-20261013.
# Le mot de passe reste en mémoire : pas d'argument, pas de journal, pas de fichier du dépôt.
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
DEST="${HOME}/Desktop/SPLOVE-BACKUPS/2026-10-16-apres-154/auth"
ORIGINAL="${HOME}/Desktop/SPLOVE-BACKUPS/2026-10-16-apres-154"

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

for required in roles.sql schema.sql data.sql; do
  if [[ ! -f "${ORIGINAL}/${required}" ]]; then
    echo "Fichier original manquant : ${required}. Export annulé."
    exit 1
  fi
done

case "$ORIGINAL" in
  *2026-10-12-avant-154*|*2026-10-13-avant-156*|*2026-10-15-avant-154*)
    echo "Dossier protégé. Export annulé."
    exit 1
    ;;
esac
if [[ "$ORIGINAL" != "${HOME}/Desktop/SPLOVE-BACKUPS/2026-10-16-apres-154" ]]; then
  echo "Dossier refusé. Export annulé."
  exit 1
fi
if [[ -e "$DEST/auth-schema.sql" || -e "$DEST/auth-data.sql" ]]; then
  echo "L'export Auth existe déjà. Il n'est pas écrasé."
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
    echo "Hôte refusé. Utilise le Session pooler, port 5432."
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
    rm -f "$DEST/auth-schema.sql" "$DEST/auth-data.sql"
    echo "Export Auth interrompu. Les fichiers Auth incomplets ont été supprimés."
    exit 1
  fi
}

cd "$ROOT"
run_dump "Export du schéma Auth…" \
  db dump --db-url "$URL" --schema auth -f "$DEST/auth-schema.sql"
run_dump "Export des données Auth…" \
  db dump --db-url "$URL" --data-only --use-copy --schema auth -f "$DEST/auth-data.sql"

unset DB_PASSWORD
unset PGPASSWORD

chmod 600 "$DEST/auth-schema.sql" "$DEST/auth-data.sql"

echo
echo "Vérification locale. Aucune ligne de données n'est affichée."
shasum -a 256 "$DEST/auth-schema.sql" "$DEST/auth-data.sql"
wc -c "$DEST/auth-schema.sql" "$DEST/auth-data.sql"
echo "Tables du schéma Auth :"
grep -E '^CREATE TABLE ' "$DEST/auth-schema.sql" | sed -E 's/ \(.*/ /' 
echo "Copies des données Auth :"
grep -E '^COPY ' "$DEST/auth-data.sql" | sed -E 's/ \(.*//'
echo
echo "Les trois fichiers SQL d'origine n'ont pas été modifiés."
echo "Ne colle pas ces fichiers dans le chat et ne les ajoute pas à git."
