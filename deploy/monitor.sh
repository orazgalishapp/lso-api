#!/usr/bin/env bash
# Runs ON THE SERVER every 5 minutes (cron from remote-up.sh). Sends a Telegram message when something breaks
# and once more when it is fixed (no repeats in between). Settings: .env.monitor (set-telegram.sh).
# Checks: API health (database + KeyDB), containers restarting/stopped, disk > 80 %, nightly backup missing,
# off-site backup missing (once configured), API restarts.
set -uo pipefail
cd /opt/uilearn/deploy
[[ -f .env.monitor ]] || exit 0
set -a; . ./.env.monitor; set +a
STATE=/opt/uilearn/backups/.monitor-state; touch "$STATE"
send() { curl -fsS -m 10 "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/sendMessage" --data-urlencode "chat_id=$TELEGRAM_CHAT_ID" --data-urlencode "text=$1" >/dev/null || true; }
if [[ ${1:-} == --test ]]; then send "UiLearn: monitoring is on ✅ ($(hostname))"; echo "Test message sent."; exit 0; fi

problems=()
health=$(docker compose exec -T api wget -qO- http://127.0.0.1:3001/health 2>/dev/null || echo fail)
[[ $health == *'"status":"ok"'* ]] || problems+=("API health: ${health:0:120}")
for svc in api web caddy db kv livekit purge backup; do
  st=$(docker compose ps --format '{{.Service}} {{.State}}' 2>/dev/null | awk -v s="$svc" '$1==s{print $2}')
  [[ $st == running ]] || problems+=("container $svc: ${st:-missing}")
done
disk=$(df --output=pcent / | tail -1 | tr -dc 0-9)
(( disk > 80 )) && problems+=("disk ${disk}% full")
latest=$(ls -1t /opt/uilearn/backups/*.dump 2>/dev/null | head -1)
if [[ -z $latest ]] || (( $(date +%s) - $(stat -c %Y "$latest") > 26*3600 )); then problems+=("nightly database backup missing"); fi
if [[ -f .env.backup ]]; then
  off=/opt/uilearn/backups/.last-offsite
  if [[ ! -f $off ]] || (( $(date +%s) - $(stat -c %Y "$off") > 26*3600 )); then problems+=("off-site backup missing (>26 h)"); fi
fi
restarts=$(docker inspect -f '{{.RestartCount}}' "$(docker compose ps -q api)" 2>/dev/null || echo 0)
prev=$(grep -oP '^restarts=\K.*' "$STATE" || echo "$restarts")
(( restarts > prev )) && problems+=("API restarted $((restarts - prev)) time(s)")

now=$(printf '%s\n' "${problems[@]:-}" | sort | tr '\n' '|')
was=$(grep -oP '^problems=\K.*' "$STATE" || true)
if [[ $now != "$was" ]]; then
  if [[ -n ${problems[*]:-} ]]; then send "UiLearn ⚠️ $(printf '\n• %s' "${problems[@]}")"; else send "UiLearn ✅ all fine again"; fi
fi
printf 'problems=%s\nrestarts=%s\n' "$now" "$restarts" > "$STATE"
