#!/bin/zsh
# Compare les empreintes de la sauvegarde du 15 octobre à celle du 13 octobre.
# Les deux dossiers sont locaux. Aucun accès S3, aucune clé, aucune migration.
# Seuls les fichiers déchargés par iCloud sont rapatriés. Un fichier déjà
# lisible n'est ni relu pour être remplacé, ni supprimé.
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

NEW="${HOME}/Desktop/SPLOVE-BACKUPS/2026-10-15-avant-154/storage"
OLD="${HOME}/Desktop/SPLOVE-BACKUPS/2026-10-13-avant-156/storage"

if ! command -v brctl >/dev/null 2>&1; then
  echo "brctl est introuvable. Contrôle annulé."
  exit 1
fi

for root in "$NEW" "$OLD"; do
  for bucket in profile-photos avatars; do
    if [[ ! -d "${root}/${bucket}" ]]; then
      echo "Dossier local manquant. Contrôle annulé."
      exit 1
    fi
  done
done

echo "Rapatriement des fichiers déchargés par iCloud. Aucun fichier n'est supprimé."
python3 - "$NEW" "$OLD" <<'PY'
import hashlib, os, subprocess, sys, time
from pathlib import Path

new_root = Path(sys.argv[1])
old_root = Path(sys.argv[2])
flag = 0x40000000
buckets = ("profile-photos", "avatars")

def files_in(base):
    return [path for path in base.rglob("*") if path.is_file()]

def files(root):
    found = []
    for bucket in buckets:
        found.extend(files_in(root / bucket))
    return found

def dataless(paths):
    return [path for path in paths if os.stat(path).st_flags & flag]

pending = dataless(files(new_root) + files(old_root))
print(f"Fichiers à rapatrier : {len(pending)}")
for path in pending:
    subprocess.run(
        ["brctl", "download", str(path)],
        check=False,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

for _ in range(60):
    pending = dataless(files(new_root) + files(old_root))
    if not pending:
        print("Tous les fichiers sont de nouveau lisibles sur le disque.")
        break
    time.sleep(5)
else:
    print(f"Il reste {len(pending)} fichier(s) non lisible(s). Contrôle annulé.")
    raise SystemExit(1)

def digest(path):
    hasher = hashlib.md5()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            hasher.update(chunk)
    return hasher.hexdigest()

failed = False
for bucket in buckets:
    new_base = new_root / bucket
    old_base = old_root / bucket
    new_map = {path.relative_to(new_base).as_posix(): path for path in files_in(new_base)}
    old_map = {path.relative_to(old_base).as_posix(): path for path in files_in(old_base)}
    only_new = set(new_map) - set(old_map)
    only_old = set(old_map) - set(new_map)
    mismatch = 0
    for name in set(new_map) & set(old_map):
        if digest(new_map[name]) != digest(old_map[name]):
            mismatch += 1
    print(
        f"{bucket} : {len(new_map)} fichiers, "
        f"seulement le 15 octobre {len(only_new)}, "
        f"seulement le 13 octobre {len(only_old)}, "
        f"empreintes différentes {mismatch}"
    )
    failed = failed or only_new or only_old or mismatch

if failed:
    print("Vérification incomplète. Aucun fichier n'a été supprimé.")
    raise SystemExit(1)

print("Empreintes conformes. Aucun accès Supabase n'a été utilisé.")
PY
