#!/usr/bin/env bash
# Apply sign-in theme changes (keycloak/themes/globalhostia). Keycloak keeps gzip copies of theme files in
# /opt/keycloak/data/tmp/kc-gzip-cache that survive restarts, so browsers keep getting the old files until it is cleared.
#   bash scripts/keycloak-theme.sh
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose exec -T keycloak rm -rf /opt/keycloak/data/tmp/kc-gzip-cache
docker compose restart keycloak
echo "keycloak-theme: gzip cache cleared, Keycloak restarted (sign-in pages now serve the current theme)"
