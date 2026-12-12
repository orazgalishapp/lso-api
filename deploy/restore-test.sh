#!/usr/bin/env bash
# Runs ON THE SERVER once a month (cron from remote-up.sh), or by hand. Proves a backup can really be restored:
# downloads the newest off-site copy (or uses the newest local dump), decrypts it, restores it into a throw-away
# database container and compares row counts of the main tables with the live database. Nothing live is touched.
set -euo pipefail
cd /opt/uilearn/deploy
tmp=$(mktemp -d); NAME=uilearn-restore-test
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT

if [[ -f .env.backup && -f /root/backup-age.key ]]; then
  set -a; . ./.env.backup; set +a
  REGION=${S3_REGION:-kz-ala-1}
  s3() { docker run --rm -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_DEFAULT_REGION="$REGION" -v "$tmp:/work" amazon/aws-cli --endpoint-url "$S3_ENDPOINT" "$@"; }
  f=$(s3 s3 ls "s3://$S3_BUCKET/daily/" | awk '{print $4}' | grep -E '\.dump\.age$' | sort | tail -1)
  [[ -n $f ]] || { echo "No off-site copy found"; exit 1; }
  s3 s3 cp "s3://$S3_BUCKET/daily/$f" /work/backup.age --only-show-errors
  age -d -i /root/backup-age.key -o "$tmp/backup.dump" "$tmp/backup.age"
  src="off-site $f"
else
  cp "$(ls -1t /opt/uilearn/backups/*.dump | head -1)" "$tmp/backup.dump"
  src="local $(ls -1t /opt/uilearn/backups/*.dump | head -1)"
fi

docker run -d --name "$NAME" -e POSTGRES_PASSWORD=restore -e POSTGRES_USER=lso -e POSTGRES_DB=lso -v "$tmp:/work:ro" pgvector/pgvector:pg16 >/dev/null
for _ in $(seq 1 30); do docker exec "$NAME" pg_isready -U lso >/dev/null 2>&1 && break; sleep 2; done
docker exec "$NAME" pg_restore -U lso -d lso --no-owner /work/backup.dump

TABLES="users bookings tutor_profiles user_consents tutor_subscription_payments admin_audit_log"
q() { echo "select '$1', count(*) from $1;"; }
SQL=$(for t in $TABLES; do q "$t"; done)
restored=$(docker exec "$NAME" psql -U lso -d lso -At -F' ' -c "$SQL")
live=$(set -a; . ./.env.db; set +a; docker compose exec -T db psql -U lso -d lso -At -F' ' -c "$SQL")
echo "Restore test from $src"
printf '%-32s %10s %10s\n' table backup live
fail=0
while read -r t n; do
  l=$(echo "$live" | awk -v t="$t" '$1==t{print $2}')
  printf '%-32s %10s %10s\n' "$t" "$n" "$l"
  # The backup is up to a day old: it may have fewer rows, never zero users when live has users.
  if [[ $t == users && $n -eq 0 && ${l:-0} -gt 0 ]]; then fail=1; fi
done <<<"$restored"
if (( fail )); then echo "RESTORE TEST FAILED"; exit 1; fi
date -u +%FT%TZ > /opt/uilearn/backups/.last-restore-test
echo "Restore test OK"
