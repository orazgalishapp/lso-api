#!/usr/bin/env bash
# Run ON THE SERVER (as root):  ssh -t root@YOUR_SERVER_IP /opt/uilearn/deploy/set-telegram.sh
# 1) In Telegram, talk to @BotFather → /newbot → copy the token. 2) Send any message to your new bot.
# Use a SEPARATE bot, not the UiLearn bot for students and teachers (set-telegram-bot.sh): one token has one reader.
# This script asks for the token (not shown), finds your chat, saves both only on the server and sends a test.
set -euo pipefail
cd /opt/uilearn/deploy
read -rsp "Bot token (not shown): " token; echo
chat=$(curl -fsS "https://api.telegram.org/bot$token/getUpdates" | grep -oE '"chat":\{"id":-?[0-9]+' | tail -1 | grep -oE -- '-?[0-9]+$' || true)
[[ -n $chat ]] || { echo "No message found. Send any message to your bot in Telegram, then run this again."; exit 1; }
umask 077
printf 'TELEGRAM_BOT_TOKEN=%s\nTELEGRAM_CHAT_ID=%s\n' "$token" "$chat" > .env.monitor
unset token
./monitor.sh --test
