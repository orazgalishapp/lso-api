#!/usr/bin/env bash
# Put the Claude API key on the server without it appearing on screen, in chat or in git.
#   ./deploy/set-claude-key.sh root@SERVER_IP
# Writes ANTHROPIC_API_KEY and AI_MODEL to /opt/uilearn/deploy/.env.api
# and restarts the API. AI_PROVIDER stays as it is: the API refuses to start with AI_PROVIDER=anthropic
# while AI_EXTERNAL_APPROVED=false. To turn real AI on (after decision №4 and the lawyer's text), set BOTH
# AI_PROVIDER=anthropic and AI_EXTERNAL_APPROVED=true in .env.api, then: docker compose up -d api
set -euo pipefail
SERVER="${1:?Usage: ./deploy/set-claude-key.sh root@server-ip}"
MODEL="${AI_MODEL:-claude-sonnet-5-5}"

read -r -s -p "Paste the Claude API key (sk-ant-…), then Enter: " KEY; echo
[[ "$KEY" == sk-ant-* ]] || { echo "✗ That doesn't look like a Claude key (should start with sk-ant-)"; exit 1; }

printf '%s\n' "$KEY" | ssh "$SERVER" "MODEL='$MODEL' bash -c '
  set -euo pipefail
  read -r KEY
  F=/opt/uilearn/deploy/.env.api
  sed -i -E \"/^#? ?(ANTHROPIC_API_KEY|AI_MODEL)=/d\" \"\$F\"
  printf \"ANTHROPIC_API_KEY=%s\nAI_MODEL=%s\n\" \"\$KEY\" \"\$MODEL\" >> \"\$F\"
  grep -q \"^AI_PROVIDER=\" \"\$F\" || echo \"AI_PROVIDER=fake\" >> \"\$F\"
  grep -q \"^AI_EXTERNAL_APPROVED=\" \"\$F\" || echo \"AI_EXTERNAL_APPROVED=false\" >> \"\$F\"
  chmod 600 \"\$F\"
  cd /opt/uilearn/deploy && docker compose up -d api >/dev/null
'"
unset KEY
echo "✓ Key saved on the server, model $MODEL. Real AI is still off (AI_PROVIDER=fake) until decision №4."
