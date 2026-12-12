#!/usr/bin/env bash
# Run ON THE SERVER (as root) once you have ordered S3 storage, e.g. from the Mac:
#   ssh -t root@YOUR_SERVER_IP /opt/uilearn/deploy/set-backup-storage.sh
# Asks for the storage address, bucket and keys (the secret key is not shown), stores them only in
# /opt/uilearn/deploy/.env.backup, and creates the backup encryption key if there is none yet.
set -euo pipefail
cd /opt/uilearn/deploy
command -v age >/dev/null || apt-get install -yq age >/dev/null
read -rp "S3 address (e.g. https://s3.ps.kz): " endpoint
read -rp "Bucket for backups: " bucket
read -rp "Region [kz-ala-1]: " region; region=${region:-kz-ala-1}
read -rp "Access key id: " key
read -rsp "Secret key (not shown): " secret; echo
[[ -n $endpoint && -n $bucket && -n $key && -n $secret ]] || { echo "Something is empty, nothing changed."; exit 1; }
umask 077
printf 'S3_ENDPOINT=%s\nS3_BUCKET=%s\nS3_REGION=%s\nAWS_ACCESS_KEY_ID=%s\nAWS_SECRET_ACCESS_KEY=%s\n' "$endpoint" "$bucket" "$region" "$key" "$secret" > .env.backup
unset secret
if [[ ! -f /root/backup-age.key ]]; then
  age-keygen -o /root/backup-age.key 2>/dev/null
  echo "New backup key: /root/backup-age.key"
fi
age-keygen -y /root/backup-age.key > backup-recipients.txt
echo
echo "Saved. IMPORTANT: copy the private key to your password manager or a USB stick:"
echo "   ssh root@YOUR_SERVER_IP cat /root/backup-age.key"
echo "Without it the backups cannot be opened. (Optional: add your own age public key as a 2nd line of"
echo "   /opt/uilearn/deploy/backup-recipients.txt so you can open backups without the server.)"
echo "Test now:  /opt/uilearn/deploy/backup-offsite.sh && /opt/uilearn/deploy/restore-test.sh"
