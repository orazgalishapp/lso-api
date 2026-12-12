#!/usr/bin/env bash
# Publish UiLearn (website + API) from this Mac to the PS Cloud server.
#   First time:  ./deploy/deploy.sh root@SERVER_IP --setup
#   Updates:     ./deploy/deploy.sh root@SERVER_IP
# Only COMMITTED code goes to the server (git archive), so unfinished work never ships by accident.
set -euo pipefail
SERVER="${1:?Usage: ./deploy/deploy.sh root@server-ip [--setup]}"
API_DIR="$(cd "$(dirname "$0")/.." && pwd)"
WEB_DIR="${WEB_DIR:-$HOME/lso-web}"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

if [[ "${2:-}" == "--setup" ]]; then
  echo "→ Setting up the server"
  ssh "$SERVER" 'bash -s' < "$API_DIR/deploy/setup-server.sh"
fi

echo "→ Packing committed code: api $(git -C "$API_DIR" rev-parse --short HEAD), web $(git -C "$WEB_DIR" rev-parse --short HEAD)"
mkdir -p "$TMP/api" "$TMP/web"
git -C "$API_DIR" archive HEAD | tar -x -C "$TMP/api"
git -C "$WEB_DIR" archive HEAD | tar -x -C "$TMP/web"
# The deploy kit itself may not be committed yet: take the API image recipe from this folder.
cp "$API_DIR/Dockerfile" "$API_DIR/.dockerignore" "$TMP/api/"
# The website bakes the API address in at build time (next.config.ts rewrites).
grep -q 'ARG LSO_API_URL' "$TMP/web/Dockerfile" || \
  sed -i '' 's|^RUN npm run build|ARG LSO_API_URL\nENV LSO_API_URL=$LSO_API_URL\nRUN npm run build|' "$TMP/web/Dockerfile"

echo "→ Copying to $SERVER"
rsync -az --delete "$TMP/api/" "$SERVER:/opt/uilearn/api/"
rsync -az --delete "$TMP/web/" "$SERVER:/opt/uilearn/web/"
rsync -az --exclude .env --exclude .env.api --exclude .env.db --exclude .env.backup --exclude .env.monitor --exclude backup-recipients.txt --exclude livekit.yaml "$API_DIR/deploy/" "$SERVER:/opt/uilearn/deploy/"

echo "→ Building and starting (3–8 minutes)"
ssh "$SERVER" "RTC_NODE_IP=${SERVER#*@} bash /opt/uilearn/deploy/remote-up.sh"
echo "✓ Done"
