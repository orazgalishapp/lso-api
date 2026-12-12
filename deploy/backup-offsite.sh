#!/usr/bin/env bash
# Runs ON THE SERVER every night (cron from remote-up.sh). Takes the newest local database dump
# (/opt/uilearn/backups, made by the `backup` container), encrypts it with age and uploads it to S3-compatible
# storage in Kazakhstan (PS Object Storage; later also a second provider through the same script).
# Keeps 30 daily and 12 monthly copies. Settings: /opt/uilearn/deploy/.env.backup (set-backup-storage.sh).
# The decryption key is /root/backup-age.key (server) — keep a copy offline too, without it backups are useless.
set -euo pipefail
cd /opt/uilearn/deploy
ENV=.env.backup
[[ -f $ENV ]] || { echo "Off-site backup not configured yet (run set-backup-storage.sh). Skipped."; exit 0; }
# shellcheck disable=SC1090
set -a; . "./$ENV"; set +a
: "${S3_ENDPOINT:?}" "${S3_BUCKET:?}" "${AWS_ACCESS_KEY_ID:?}" "${AWS_SECRET_ACCESS_KEY:?}"
REGION=${S3_REGION:-kz-ala-1}
RECIPIENTS=/opt/uilearn/deploy/backup-recipients.txt
[[ -s $RECIPIENTS ]] || { echo "No $RECIPIENTS (public keys). Run set-backup-storage.sh."; exit 1; }
command -v age >/dev/null || apt-get install -yq age >/dev/null

latest=$(ls -1t /opt/uilearn/backups/*.dump 2>/dev/null | head -1 || true)
[[ -n $latest ]] || { echo "No local dump found"; exit 1; }
# A dump older than 26 hours means the nightly backup container is not working.
if (( $(date +%s) - $(stat -c %Y "$latest") > 26*3600 )); then echo "Newest dump is older than 26 h: $latest"; exit 1; fi

tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
day=$(date -u +%F); month=$(date -u +%Y-%m)
age -R "$RECIPIENTS" -o "$tmp/lso-$day.dump.age" "$latest"
sha256sum "$tmp/lso-$day.dump.age" | cut -d' ' -f1 > "$tmp/lso-$day.dump.age.sha256"

s3() {
  docker run --rm -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_DEFAULT_REGION="$REGION" -v "$tmp:/work" \
    amazon/aws-cli --endpoint-url "$S3_ENDPOINT" "$@"
}
s3 s3 cp "/work/lso-$day.dump.age" "s3://$S3_BUCKET/daily/lso-$day.dump.age" --only-show-errors
s3 s3 cp "/work/lso-$day.dump.age.sha256" "s3://$S3_BUCKET/daily/lso-$day.dump.age.sha256" --only-show-errors
# First night of the month: also a monthly copy.
if [[ $(date -u +%d) == "01" ]] || ! s3 s3 ls "s3://$S3_BUCKET/monthly/lso-$month.dump.age" >/dev/null 2>&1; then
  s3 s3 cp "/work/lso-$day.dump.age" "s3://$S3_BUCKET/monthly/lso-$month.dump.age" --only-show-errors
fi

# Keep 30 daily and 12 monthly copies (names sort by date).
prune() { # prefix keep
  s3 s3 ls "s3://$S3_BUCKET/$1/" | awk '{print $4}' | grep -E '\.dump\.age$' | sort | head -n -"$2" | while read -r f; do
    s3 s3 rm "s3://$S3_BUCKET/$1/$f" --only-show-errors
    s3 s3 rm "s3://$S3_BUCKET/$1/$f.sha256" --only-show-errors 2>/dev/null || true
  done
}
prune daily 30
prune monthly 12
date -u +%FT%TZ > /opt/uilearn/backups/.last-offsite
echo "Off-site backup done: daily/lso-$day.dump.age ($(du -h "$tmp/lso-$day.dump.age" | cut -f1))"
