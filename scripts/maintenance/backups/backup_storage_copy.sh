#!/bin/zsh
# Copie locale de profile-photos et avatars.
# La source est toujours le bucket, la destination est toujours le Bureau.
# Les deux copies précèdent le contrôle. Le contrôle compare les empreintes MD5.
# N'appelle ni sync, ni move, ni delete, ni purge.
# Les clés restent dans la mémoire de ce processus : pas d'argument, pas de fichier du dépôt.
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

ORIGINAL="${HOME}/Desktop/SPLOVE-BACKUPS/2026-10-16-apres-154"
DEST="${ORIGINAL}/storage"
EMPTY_CONFIG=""
KEYS_READY=0

cleanup() {
  local ready="${KEYS_READY}"
  unset S3_ENDPOINT
  unset S3_REGION
  unset S3_ACCESS_KEY_ID
  unset S3_SECRET_ACCESS_KEY
  unset RCLONE_S3_PROVIDER
  unset RCLONE_S3_ENDPOINT
  unset RCLONE_S3_REGION
  unset RCLONE_S3_ACCESS_KEY_ID
  unset RCLONE_S3_SECRET_ACCESS_KEY
  unset RCLONE_S3_FORCE_PATH_STYLE
  unset RCLONE_CONFIG
  unset RCLONE_LOG_FILE
  unset RCLONE_LOG_LEVEL
  unset RCLONE_VERBOSE
  KEYS_READY=0
  if [[ -n "${EMPTY_CONFIG}" ]]; then
    rm -f "${EMPTY_CONFIG}"
    EMPTY_CONFIG=""
  fi
  if [[ "${ready}" == 1 ]]; then
    echo "Supprime cette clé dans Storage, page S3, si elle existe encore."
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if ! command -v rclone >/dev/null 2>&1; then
  echo "rclone est introuvable."
  exit 1
fi

case "${ORIGINAL}" in
  *2026-10-12-avant-154*|*2026-10-13-avant-156*|*2026-10-15-avant-154*)
    echo "Dossier protégé. Copie annulée."
    exit 1
    ;;
esac
if [[ "${ORIGINAL}" != "${HOME}/Desktop/SPLOVE-BACKUPS/2026-10-16-apres-154" ]]; then
  echo "Dossier refusé. Copie annulée."
  exit 1
fi

for required in roles.sql schema.sql data.sql; do
  if [[ ! -f "${ORIGINAL}/${required}" ]]; then
    echo "Sauvegarde SQL manquante : ${required}. Copie annulée."
    exit 1
  fi
done

unset RCLONE_LOG_FILE
unset RCLONE_LOG_LEVEL
unset RCLONE_VERBOSE

echo "Saisis l'endpoint affiché par Supabase."
read -r "S3_ENDPOINT?Endpoint S3 : "
S3_ENDPOINT="${S3_ENDPOINT%/}"
case "${S3_ENDPOINT}" in
  https://qkcmtnhkfhxnfsbybugf.storage.supabase.co/storage/v1/s3|https://qkcmtnhkfhxnfsbybugf.supabase.co/storage/v1/s3)
    echo "Endpoint accepté."
    ;;
  *)
    echo "Endpoint refusé. Copie annulée."
    exit 1
    ;;
esac

echo "Saisis la région affichée par Supabase."
read -r "S3_REGION?Région S3 : "
S3_REGION="${S3_REGION//[$' \t\r\n']/}"
if [[ "${S3_REGION}" == [a-z][a-z0-9-]*[0-9] && ${#S3_REGION} -le 32 && "${S3_REGION}" != *[!a-z0-9-]* && "${S3_REGION}" == *-* ]]; then
  echo "Région acceptée."
else
  echo "Région refusée. Copie annulée."
  exit 1
fi

read -rs "S3_ACCESS_KEY_ID?Identifiant de la clé, saisie masquée : "
echo
read -rs "S3_SECRET_ACCESS_KEY?Clé secrète, saisie masquée : "
echo

if [[ -z "${S3_ACCESS_KEY_ID}" || -z "${S3_SECRET_ACCESS_KEY}" ]]; then
  echo "Clé incomplète. Copie annulée."
  exit 1
fi
if [[ ${#S3_ACCESS_KEY_ID} -lt 16 || ${#S3_ACCESS_KEY_ID} -gt 256 || "${S3_ACCESS_KEY_ID}" == *$'\n'* || "${S3_ACCESS_KEY_ID}" == *" "* ]]; then
  echo "Identifiant refusé. Copie annulée."
  exit 1
fi
if [[ ${#S3_SECRET_ACCESS_KEY} -lt 16 || ${#S3_SECRET_ACCESS_KEY} -gt 512 || "${S3_SECRET_ACCESS_KEY}" == *$'\n'* || "${S3_SECRET_ACCESS_KEY}" == *" "* ]]; then
  echo "Clé secrète refusée. Copie annulée."
  exit 1
fi
KEYS_READY=1

EMPTY_CONFIG="$(mktemp)"
chmod 600 "${EMPTY_CONFIG}"
export RCLONE_CONFIG="${EMPTY_CONFIG}"
export RCLONE_S3_PROVIDER="Other"
export RCLONE_S3_ENDPOINT="${S3_ENDPOINT}"
export RCLONE_S3_REGION="${S3_REGION}"
export RCLONE_S3_ACCESS_KEY_ID="${S3_ACCESS_KEY_ID}"
export RCLONE_S3_SECRET_ACCESS_KEY="${S3_SECRET_ACCESS_KEY}"
export RCLONE_S3_FORCE_PATH_STYLE="true"

run_rclone() {
  local joined=" $* "
  if [[ "$joined" == *" sync "* || "$joined" == *" move "* || "$joined" == *" delete "* || "$joined" == *" purge "* || "$joined" == *" --delete"* ]]; then
    echo "Commande rclone refusée."
    exit 1
  fi
  rclone "$@"
}

remote_size() {
  local bucket="$1"
  run_rclone size ":s3:${bucket}" --json
}

copy_bucket() {
  local bucket="$1"
  local source=":s3:${bucket}"
  local target="${DEST}/${bucket}"
  if [[ "${source}" != :s3:* || "${target}" != "${DEST}/"* ]]; then
    echo "Sens de copie refusé."
    exit 1
  fi
  mkdir -p "${target}"
  chmod 700 "${target}"
  echo "Copie de ${bucket}."
  run_rclone copy "${source}" "${target}" \
    --immutable \
    --ignore-existing \
    --retries 5 \
    --low-level-retries 10 \
    --quiet
}

check_bucket() {
  local bucket="$1"
  local target="${DEST}/${bucket}"
  echo "Contrôle des empreintes de ${bucket}."
  if ! run_rclone check ":s3:${bucket}" "${target}" --one-way --quiet; then
    verify_failed=1
  fi
}

mkdir -p "${DEST}"
chmod 700 "${DEST}"
verify_failed=0

copy_bucket profile-photos
copy_bucket avatars
find "${DEST}" -type d -exec chmod 700 {} +
find "${DEST}" -type f -exec chmod 600 {} +

check_bucket profile-photos
check_bucket avatars

PROFILE_REMOTE="$(remote_size profile-photos)"
AVATARS_REMOTE="$(remote_size avatars)"
PROFILE_LOCAL="$(rclone size "${DEST}/profile-photos" --json)"
AVATARS_LOCAL="$(rclone size "${DEST}/avatars" --json)"

if ! python3 - "${PROFILE_REMOTE}" "${PROFILE_LOCAL}" "${AVATARS_REMOTE}" "${AVATARS_LOCAL}" <<'PY'
import json, sys
labels = ("profile-photos", "avatars")
pairs = ((sys.argv[1], sys.argv[2]), (sys.argv[3], sys.argv[4]))
failed = False
for label, (remote_raw, local_raw) in zip(labels, pairs):
    remote = json.loads(remote_raw)
    local = json.loads(local_raw)
    same = remote["count"] == local["count"] and remote["bytes"] == local["bytes"]
    state = "identique" if same else "différent"
    print(f"{label} : {local['count']} fichiers, {local['bytes']} octets, {state}")
    failed = failed or not same
if failed:
    raise SystemExit(1)
PY
then
  verify_failed=1
fi

if [[ "${verify_failed}" == 1 ]]; then
  echo "Vérification incomplète. Aucun fichier local n'a été supprimé."
  exit 1
fi

echo
echo "Sauvegarde locale terminée. Supprime maintenant cette clé dans Storage, page S3."
echo "Ne colle aucune clé ni aucun nom de fichier ici."
read -r "REVOKE_DONE?Quand la clé est supprimée, appuie sur Entrée : "

if run_rclone size :s3:profile-photos --json >/dev/null 2>&1; then
  echo "La clé répond encore. Supprime-la dans Supabase avant de fermer cette fenêtre."
  exit 1
fi

echo "La clé ne répond plus. Cette fenêtre peut être fermée."
