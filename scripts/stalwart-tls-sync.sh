#!/usr/bin/env bash
# Copies Caddy's Let's Encrypt certificate for MAIL_HOST to a folder Stalwart 1.x (uid 2000) can read.
# Restarts Stalwart only when the certificate changed. Daily from /etc/cron.d/gh-stalwart-tls (rebuild.sh installs it).
set -euo pipefail
cd "$(dirname "$0")/.."
MAIL_HOST="$(grep -m1 '^MAIL_HOST=' .env | cut -d= -f2 | sed 's/[[:space:]]*#.*//; s/[[:space:]]//g')"
SRC="$(docker volume inspect "$(basename "$PWD")_caddy_data" -f '{{.Mountpoint}}' 2>/dev/null || docker volume inspect gh-workspace_caddy_data -f '{{.Mountpoint}}')/caddy/certificates/acme-v02.api.letsencrypt.org-directory/$MAIL_HOST"
DST=/etc/gh-stalwart-tls
install -d -m 750 -o root -g 2000 "$DST"
[ -s "$SRC/$MAIL_HOST.crt" ] && [ -s "$SRC/$MAIL_HOST.key" ] || { echo "no Caddy certificate for $MAIL_HOST yet"; exit 1; }
if ! cmp -s "$SRC/$MAIL_HOST.crt" "$DST/cert.pem"; then
  install -m 600 -o 2000 -g 2000 "$SRC/$MAIL_HOST.crt" "$DST/cert.pem"
  install -m 600 -o 2000 -g 2000 "$SRC/$MAIL_HOST.key" "$DST/key.pem"
  echo "$(date -u +%FT%TZ) certificate updated: $(openssl x509 -in "$DST/cert.pem" -noout -enddate)"
  [ "${1:-}" = "--no-restart" ] || docker compose restart stalwart >/dev/null
else
  echo "$(date -u +%FT%TZ) certificate unchanged"
fi
