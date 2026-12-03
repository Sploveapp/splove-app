#!/usr/bin/env bash
# Vérifie Docker via la CLI uniquement (jamais de chemin socket hardcodé).
# Retourne 0 si docker info + docker ps fonctionnent.
set -euo pipefail

_docker_ready() {
  docker info >/dev/null 2>&1 && docker ps >/dev/null 2>&1
}

if _docker_ready; then
  ctx="$(docker context show 2>/dev/null || echo default)"
  echo "✓ Docker OK (context: $ctx)"
  exit 0
fi

echo "⚠️  Contexte Docker actif inaccessible — essai des autres contextes…" >&2
while IFS= read -r ctx; do
  [[ -z "$ctx" ]] && continue
  docker context use "$ctx" >/dev/null 2>&1 || continue
  if _docker_ready; then
    echo "✓ Docker OK (context: $ctx)"
    exit 0
  fi
done < <(docker context ls --format '{{.Name}}' 2>/dev/null || true)

echo "❌ Docker indisponible (docker info / docker ps) :" >&2
docker info 2>&1 | tail -8 >&2 || true
exit 1
