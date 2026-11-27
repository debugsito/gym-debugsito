#!/usr/bin/env bash
# Build + rsync a debugsito:~/gym + registrar en Caddy de inventario
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
HOST="${DEPLOY_HOST:-debugsito}"
REMOTE="${DEPLOY_REMOTE:-~/gym}"

cd "$ROOT"
npm run build

ssh "$HOST" "mkdir -p ~/gym/web ~/gym/api ~/gym/api-data"
rsync -avz --delete \
  "$ROOT/dist/" \
  "${HOST}:${REMOTE}/web/"

rsync -avz \
  "$ROOT/deploy/Caddyfile" \
  "$ROOT/deploy/compose.yml" \
  "${HOST}:${REMOTE}/"

rsync -avz \
  "$ROOT/deploy/api/server.py" \
  "${HOST}:${REMOTE}/api/"

ssh "$HOST" 'bash -s' <<'REMOTE'
set -euo pipefail
CF=/home/server/inventario/caddy/Caddyfile
BLOCK='gym.debugsito.click {
	# RUTA — entrenamiento para bajar de peso / sesión de gym.
	reverse_proxy gym:80
}'
if ! grep -q 'gym.debugsito.click' "$CF"; then
  printf '\n%s\n' "$BLOCK" >> "$CF"
  echo "Caddyfile: añadido gym.debugsito.click"
else
  echo "Caddyfile: gym.debugsito.click ya existe"
fi
cd ~/gym && docker compose up -d --force-recreate
cd /home/server/inventario && docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile 2>/dev/null \
  || docker compose restart caddy
REMOTE

echo "Publicado → https://gym.debugsito.click"
