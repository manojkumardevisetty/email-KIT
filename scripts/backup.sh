#!/usr/bin/env bash
# Nightly encrypted backup to object storage (restic). Cron: 30 2 * * * /opt/gh-workspace/scripts/backup.sh >> /var/log/gh-backup.log 2>&1
# Files in the workspace already live in object storage; this backs up mail, databases and settings.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
export AWS_ACCESS_KEY_ID="$S3_ACCESS_KEY" AWS_SECRET_ACCESS_KEY="$S3_SECRET_KEY" RESTIC_REPOSITORY RESTIC_PASSWORD
restic snapshots >/dev/null 2>&1 || restic init
STAGE=/var/backups/gh-workspace; mkdir -p "$STAGE"; chmod 700 "$STAGE"
docker compose exec -T postgres pg_dumpall -U postgres | gzip > "$STAGE/postgres.sql.gz"
VOL() { docker volume inspect "gh-workspace_$1" -f '{{.Mountpoint}}'; }
restic backup --tag gh-workspace "$STAGE" "$(VOL stalwart_data)" "$(VOL caddy_data)" "$(VOL kuma_data)" \
  "$(VOL nextcloud_html)/config" .env livekit egress branding
restic forget --keep-daily 30 --keep-weekly 8 --keep-monthly 6 --prune
echo "$(date -Is) backup ok"
