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

# Secret for the consent journal of deleted accounts (lawyer task Б6): generated once here, never leaves the server.
if ! grep -q '^CONSENT_EMAIL_PEPPER=' .env.api; then
  umask 077
  echo "CONSENT_EMAIL_PEPPER=$(openssl rand -hex 32)" >> .env.api
  echo "  Consent journal secret generated (in .env.api on the server)"
fi

# Links in emails point to the website.
grep -q '^SITE_URL=' .env.api || echo "SITE_URL=https://uilearn.kz" >> .env.api
grep -q '^PASSWORD_DENYLIST_PATH=' .env.api || echo "PASSWORD_DENYLIST_PATH=/app/data/common-passwords.txt" >> .env.api

# Scheduled server tasks (UTC): off-site backup nightly, restore test monthly, monitoring every 5 minutes.
command -v age >/dev/null || apt-get install -yq age >/dev/null
cat > /etc/cron.d/uilearn <<'CRON'
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
30 21 * * * root /opt/uilearn/deploy/backup-offsite.sh >> /var/log/uilearn-backup.log 2>&1
0 22 2 * * root /opt/uilearn/deploy/restore-test.sh >> /var/log/uilearn-restore-test.log 2>&1
*/5 * * * * root /opt/uilearn/deploy/monitor.sh >> /var/log/uilearn-monitor.log 2>&1
CRON
chmod 644 /etc/cron.d/uilearn

# Video (LiveKit): key pair once, kept in .env.api; livekit.yaml rebuilt from it on every deploy.
if ! grep -q '^LIVEKIT_API_KEY=' .env.api || grep -q '^LIVEKIT_API_KEY=generated' .env.api; then
  umask 077
  sed -i '/^LIVEKIT_/d' .env.api
  printf 'LIVEKIT_URL=http://livekit:7880\nLIVEKIT_PUBLIC_URL=wss://%s\nLIVEKIT_API_KEY=API%s\nLIVEKIT_API_SECRET=%s\n' \
    "$(grep -oP '^RTC_ADDRESS=\K.*' .env 2>/dev/null || echo rtc.uilearn.kz)" "$(openssl rand -hex 6)" "$(openssl rand -hex 32)" >> .env.api
  echo "  Video keys generated (in .env.api on the server)"
fi
LK_KEY=$(grep -oP '^LIVEKIT_API_KEY=\K.*' .env.api)
LK_SECRET=$(grep -oP '^LIVEKIT_API_SECRET=\K.*' .env.api)
# The server sits behind PS's NAT (private 192.168.x): browsers must be told the public IP.
NODE_IP="${RTC_NODE_IP:-$(grep -oP '^RTC_NODE_IP=\K.*' .env 2>/dev/null || true)}"
[[ -n "$NODE_IP" ]] || { echo "RTC_NODE_IP (public IP) is unknown; run deploy.sh with root@PUBLIC_IP"; exit 1; }
grep -q '^RTC_NODE_IP=' .env || echo "RTC_NODE_IP=$NODE_IP" >> .env
grep -q '^RTC_ADDRESS=' .env || echo "RTC_ADDRESS=rtc.uilearn.kz" >> .env
umask 077
cat > livekit.yaml <<YAML
port: 7880
rtc:
  tcp_port: 7881
  udp_port: 7882
  use_external_ip: false
  node_ip: $NODE_IP
keys:
  $LK_KEY: $LK_SECRET
webhook:
  api_key: $LK_KEY
  urls:
    - http://api:3001/v1/webhooks/livekit
room:
  empty_timeout: 300
  max_participants: 3
logging:
  level: info
YAML
# LiveKit runs as a non-root user inside its container: it must be able to read its config.
chmod 644 livekit.yaml

docker compose up -d --build --remove-orphans

# Caddy reads its Caddyfile only when it starts, and the file is mounted on its own, so after rsync replaces it
# the running Caddy still sees the old copy. Restart Caddy when the file changed since its last restart
# (the site is offline for a few seconds; unchanged file = no restart).
CADDY_SUM=$(sha256sum Caddyfile | cut -d' ' -f1)
if [[ "$(cat .caddyfile.sum 2>/dev/null)" != "$CADDY_SUM" ]]; then
  echo "  Caddyfile changed: restarting Caddy"
  docker compose restart caddy
  echo "$CADDY_SUM" > .caddyfile.sum
fi
docker image prune -f >/dev/null
docker compose ps
