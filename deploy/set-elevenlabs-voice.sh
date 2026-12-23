#!/usr/bin/env bash
# Run ON THE SERVER (as root), e.g. from the Mac:
#   ssh -t root@YOUR_SERVER_IP /opt/uilearn/deploy/set-elevenlabs-voice.sh
# Switches on Асель's Russian voice in lessons (ElevenLabs, Elena Gromova): asks for the ElevenLabs key without showing
# it, checks that this voice works with the plan (one short word), stores the key in .env and restarts the API.
# The Azure key (set-azure-voice.sh) must be there too: Azure reads the English words.
set -euo pipefail
cd "$(dirname "$0")"
ENV_FILE=.env
[ -f "$ENV_FILE" ] || { echo "No $ENV_FILE here"; exit 1; }
grep -qE '^AZURE_SPEECH_KEY=.+' .env.api || { echo "First set the Azure key: set-azure-voice.sh"; exit 1; }

echo "The Russian text the teacher says (contacts removed) goes to ElevenLabs abroad. The student's voice is never sent."
read -rsp "ElevenLabs key (not shown): " key; echo
[[ $key =~ ^sk_[A-Za-z0-9]{20,}$ ]] || { unset key; echo "An ElevenLabs key starts with sk_ and is shown only once, when it is created (the list shows the key's ID instead). Nothing changed."; exit 1; }

echo "Checking with ElevenLabs…"
# The key goes in through stdin, so it is not visible in the process list.
code=$(printf 'header = "xi-api-key: %s"\n' "$key" | curl -sS --max-time 30 -K - -o /dev/null -w '%{http_code}' \
  -H 'Content-Type: application/json' -d '{"model_id":"eleven_multilingual_v2","text":"Привет!"}' \
  'https://api.elevenlabs.io/v1/text-to-speech/0ArNnoIAWKlT4WweaVMY?output_format=mp3_24000_48' || true)
case "$code" in
  200) ;;
  402) unset key; echo "ElevenLabs says this voice needs a paid plan (402). Nothing changed."; exit 1 ;;
  *) unset key; echo "ElevenLabs answered $code (400 or 401 = wrong key or the key may not make speech). Nothing changed."; exit 1 ;;
esac

tmp=$(mktemp)
grep -vE '^ELEVENLABS_API_KEY=' "$ENV_FILE" > "$tmp" || true
printf 'ELEVENLABS_API_KEY=%s\n' "$key" >> "$tmp"
chmod 600 "$tmp"; mv "$tmp" "$ENV_FILE"
unset key
docker compose up -d api >/dev/null 2>&1
echo "Saved. Асель's Russian is read by Elena (up to 75,000 characters a month, then by Azure)."
echo "To switch it off: empty ELEVENLABS_API_KEY in $ENV_FILE and run: docker compose up -d api"
