#!/usr/bin/env bash
# Run ON THE SERVER (as root), e.g. from the Mac:
#   ssh -t root@YOUR_SERVER_IP /opt/uilearn/deploy/set-smtp-password.sh
# Asks for the mailbox password without showing it, stores it only in .env.api on the server,
# switches email sending to SMTP and restarts the API. The password never leaves the server.
set -euo pipefail
cd "$(dirname "$0")"
ENV_FILE=.env.api
[ -f "$ENV_FILE" ] || { echo "No $ENV_FILE here"; exit 1; }
user=$(grep -E '^SMTP_USER=' "$ENV_FILE" | cut -d= -f2- || true)
echo "Mailbox: ${user:-<SMTP_USER not set>}"
read -rsp "Password (not shown): " p1; echo
read -rsp "Same password again:  " p2; echo
[ -n "$p1" ] || { echo "Empty password, nothing changed."; exit 1; }
[ "$p1" = "$p2" ] || { echo "The two passwords differ, nothing changed."; exit 1; }
case "$p1" in *"'"*) echo "Password contains a single quote ('), which this file can't store. Change it in Plesk and run again."; exit 1;; esac
tmp=$(mktemp)
grep -vE '^(SMTP_PASS|EMAIL_PROVIDER)=' "$ENV_FILE" > "$tmp"
printf "EMAIL_PROVIDER=smtp\nSMTP_PASS='%s'\n" "$p1" >> "$tmp"
chmod 600 "$tmp"; mv "$tmp" "$ENV_FILE"
unset p1 p2
docker compose up -d api purge >/dev/null 2>&1
echo "Saved. Email sending is now on (SMTP). API restarted."
