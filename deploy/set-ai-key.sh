#!/usr/bin/env bash
# Run ON THE SERVER (as root), e.g. from the Mac:
#   ssh -t root@YOUR_SERVER_IP /opt/uilearn/deploy/set-ai-key.sh
# Switches the real AI teacher on: asks for the Claude API key without showing it, checks it with Anthropic
# (a free model lookup), stores it only in .env.api on the server and restarts the API. The key never leaves the server.
# Students still have to agree to «Использование ИИ» before anything of theirs is sent (no name, contacts removed).
set -euo pipefail
cd "$(dirname "$0")"
ENV_FILE=.env.api
[ -f "$ENV_FILE" ] || { echo "No $ENV_FILE here"; exit 1; }

echo "This sends lesson text (no names, contacts removed) to Anthropic (USA) for students who agree to «Использование ИИ»."
read -rp "Is the privacy policy on the site updated for this? Type yes to go on: " ok
[ "$ok" = "yes" ] || { echo "Nothing changed."; exit 1; }

echo "Model: 1) claude-haiku-5-5 (cheapest)  2) claude-sonnet-5-5  3) claude-opus-5-5 (best)"
read -rp "Choose 1, 2 or 3 [3]: " m
case "${m:-3}" in 1) model=claude-haiku-5-5;; 2) model=claude-sonnet-5-5;; 3) model=claude-opus-5-5;; *) echo "Unknown choice, nothing changed."; exit 1;; esac

read -rsp "Claude API key (not shown): " key; echo
[ -n "$key" ] || { echo "Empty key, nothing changed."; exit 1; }
case "$key" in *"'"*|*" "*) echo "That does not look like a key, nothing changed."; exit 1;; esac

echo "Checking the key with Anthropic…"
if ! AI_TRY_KEY="$key" AI_TRY_MODEL="$model" docker compose exec -T -e AI_TRY_KEY -e AI_TRY_MODEL api node -e '
const Anthropic = require("@anthropic-ai/sdk").default;
new Anthropic({ apiKey: process.env.AI_TRY_KEY }).models.retrieve(process.env.AI_TRY_MODEL)
  .then(() => process.exit(0)).catch((err) => { console.error("Anthropic said: " + (err.status ?? "") + " " + err.message); process.exit(1); });
'; then
  unset key
  echo "Check failed — nothing changed."
  exit 1
fi
echo "Key OK."
tmp=$(mktemp)
grep -vE '^(AI_PROVIDER|AI_EXTERNAL_APPROVED|ANTHROPIC_API_KEY|AI_MODEL)=' "$ENV_FILE" > "$tmp"
printf "AI_PROVIDER=anthropic\nAI_EXTERNAL_APPROVED=true\nAI_MODEL=%s\nANTHROPIC_API_KEY='%s'\n" "$model" "$key" >> "$tmp"
chmod 600 "$tmp"; mv "$tmp" "$ENV_FILE"
unset key
docker compose up -d api >/dev/null 2>&1
echo "Saved. The AI teacher is on ($model). API restarted."
echo "To switch it off: set AI_PROVIDER=fake in $ENV_FILE and run: docker compose up -d api"
