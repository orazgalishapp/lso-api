#!/usr/bin/env bash
# Run ON THE SERVER (as root), e.g. from the Mac:
#   ssh -t root@YOUR_SERVER_IP /opt/uilearn/deploy/set-telegram-bot.sh
# Switches on the UiLearn bot for students and teachers: asks for the @BotFather token without showing it, checks it
# with Telegram, stores it only in .env.api on the server and restarts the API. The token never leaves the server.
# NOT the monitoring bot (set-telegram.sh): that one needs its own token.
set -euo pipefail
cd "$(dirname "$0")"
ENV_FILE=.env.api
[ -f "$ENV_FILE" ] || { echo "No $ENV_FILE here"; exit 1; }

echo "People who link the bot get their first name, learning profile and lesson times through Telegram (servers abroad)."
read -rp "Has the lawyer approved the «telegram_link» consent text on the site? Type yes to go on: " ok
[ "$ok" = "yes" ] || { echo "Nothing changed."; exit 1; }

read -rsp "Bot token from @BotFather (not shown): " token; echo
[[ $token =~ ^[0-9]+:[A-Za-z0-9_-]{30,}$ ]] || { unset token; echo "That does not look like a bot token, nothing changed."; exit 1; }
if [ -f .env.monitor ] && grep -qF "TELEGRAM_BOT_TOKEN=$token" .env.monitor; then
  unset token; echo "This is the monitoring bot. Create a separate bot. Nothing changed."; exit 1
fi

echo "Checking with Telegram…"
# The address goes in through stdin, so the token is not visible in the process list.
answer=$(printf 'url = "https://api.telegram.org/bot%s/getMe"\n' "$token" | curl -sS --max-time 15 -K - || true)
username=$(printf '%s' "$answer" | grep -oE '"username":"[A-Za-z0-9_]+"' | head -1 | cut -d'"' -f4 || true)
[ -n "$username" ] || { unset token; echo "Telegram did not accept the token. Nothing changed."; exit 1; }

tmp=$(mktemp)
grep -vE '^TELEGRAM_BOT_(TOKEN|USERNAME)=' "$ENV_FILE" > "$tmp" || true
printf 'TELEGRAM_BOT_TOKEN=%s\nTELEGRAM_BOT_USERNAME=%s\n' "$token" "$username" >> "$tmp"
chmod 600 "$tmp"; mv "$tmp" "$ENV_FILE"
unset token
docker compose up -d api purge >/dev/null 2>&1
echo "Saved. @$username is on."
echo "To switch it off: remove TELEGRAM_BOT_TOKEN from $ENV_FILE and run: docker compose up -d api purge"
