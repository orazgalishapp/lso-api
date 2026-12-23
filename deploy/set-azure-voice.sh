#!/usr/bin/env bash
# Run ON THE SERVER (as root), e.g. from the Mac:
#   ssh -t root@YOUR_SERVER_IP /opt/uilearn/deploy/set-azure-voice.sh
# Switches on the Azure voices (Асель in lessons, club partners): asks for the Azure Speech key without showing it,
# checks it by making one short phrase, stores it only in .env.api on the server and restarts the API.
set -euo pipefail
cd "$(dirname "$0")"
ENV_FILE=.env.api
[ -f "$ENV_FILE" ] || { echo "No $ENV_FILE here"; exit 1; }

echo "The text the teacher says (contacts removed) goes to Microsoft Azure abroad. The student's voice is never sent."
read -rp "Azure region, e.g. westeurope: " region
[[ $region =~ ^[a-z0-9]{3,40}$ ]] || { echo "That does not look like a region, nothing changed."; exit 1; }
read -rsp "Azure Speech key (not shown): " key; echo
[[ $key =~ ^[A-Za-z0-9]{20,}$ ]] || { unset key; echo "That does not look like an Azure key, nothing changed."; exit 1; }

echo "Checking with Azure…"
# The key goes in through stdin, so it is not visible in the process list.
code=$(printf 'header = "Ocp-Apim-Subscription-Key: %s"\n' "$key" | curl -sS --max-time 20 -K - -o /dev/null -w '%{http_code}' \
  -H 'Content-Type: application/ssml+xml' -H 'X-Microsoft-OutputFormat: audio-24khz-48kbitrate-mono-mp3' -A voice-client \
  -d '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-US"><voice name="en-US-AvaMultilingualNeural">Hello!</voice></speak>' \
  "https://$region.tts.speech.microsoft.com/cognitiveservices/v1" || true)
[ "$code" = 200 ] || { unset key; echo "Azure answered $code (401 = wrong key or region). Nothing changed."; exit 1; }

tmp=$(mktemp)
grep -vE '^AZURE_SPEECH_(KEY|REGION)=' "$ENV_FILE" > "$tmp" || true
printf 'AZURE_SPEECH_KEY=%s\nAZURE_SPEECH_REGION=%s\n' "$key" "$region" >> "$tmp"
chmod 600 "$tmp"; mv "$tmp" "$ENV_FILE"
unset key
docker compose up -d api >/dev/null 2>&1
echo "Saved. The Azure voices are on (up to 500,000 characters a month, then the browser voice)."
echo "To switch them off: remove AZURE_SPEECH_KEY from $ENV_FILE and run: docker compose up -d api"
