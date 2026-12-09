#!/usr/bin/env bash
# Runs on the server (deploy.sh calls it): first-time secrets, then build and (re)start everything.
set -euo pipefail
cd /opt/uilearn/deploy

if [[ ! -f .env ]]; then
  cp example.env .env
  PASS=$(openssl rand -hex 8)
  HASH=$(docker run --rm caddy:2-alpine caddy hash-password --plaintext "$PASS")
  sed -i "s|^DEMO_PASSWORD_HASH=.*|DEMO_PASSWORD_HASH='$HASH'|" .env
  umask 077
  printf 'login: uilearn\npassword: %s\n' "$PASS" > /root/site-password.txt
  echo "  Site password saved on the server in /root/site-password.txt"
fi
if [[ ! -f .env.api ]]; then
  # Secrets are generated here, on the server, and never leave it.
  umask 077
  DBPASS=$(openssl rand -hex 24)
  printf 'POSTGRES_USER=lso\nPOSTGRES_DB=lso\nPOSTGRES_PASSWORD=%s\n' "$DBPASS" > .env.db
  cp example.env.api .env.api
  sed -i "s|^DATABASE_URL=.*|DATABASE_URL=postgres://lso:$DBPASS@db:5432/lso|" .env.api
  sed -i "s|^REDIS_URL=.*|REDIS_URL=redis://kv:6379|" .env.api
  sed -i "s|^OTP_PEPPER=.*|OTP_PEPPER=$(openssl rand -hex 32)|" .env.api
  mkdir -p /opt/uilearn/backups
fi

docker compose up -d --build --remove-orphans
docker image prune -f >/dev/null
docker compose ps
