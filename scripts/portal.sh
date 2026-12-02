#!/usr/bin/env bash
# Workspace home (app.BASE_DOMAIN): lets the shared sign-in client send people to the home page,
# lets the workspace app accept the user's sign-in token, writes the secrets to .env and starts the service.
# Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(id -u)" = 0 ] || { echo "Run as root (sudo -i)"; exit 1; }
set -a; . ./.env; set +a
gen() { openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c "${1:-40}"; }
setenv() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi; }

KC="docker compose exec -T keycloak /opt/keycloak/bin/kcadm.sh"
$KC config credentials --server http://localhost:8080 --realm master --user "$KEYCLOAK_ADMIN" --password "$KEYCLOAK_ADMIN_PASSWORD" >/dev/null
CID="$($KC get clients -r workspace -q clientId=workspace-app --fields id | jq -r '.[0].id')"
[ -n "$CID" ] && [ "$CID" != null ] || { echo "Sign-in client workspace-app not found: run scripts/setup.sh first"; exit 1; }
$KC update "clients/$CID" -r workspace \
  -s "redirectUris=[\"https://workspace.${BASE_DOMAIN}/apps/user_oidc/code\",\"https://app.${BASE_DOMAIN}/auth/callback\"]" \
  -s "webOrigins=[\"https://workspace.${BASE_DOMAIN}\",\"https://app.${BASE_DOMAIN}\"]" \
  -s 'attributes."post.logout.redirect.uris"="https://workspace.'"${BASE_DOMAIN}"'/*##https://app.'"${BASE_DOMAIN}"'/*"' >/dev/null
CSECRET="$($KC get "clients/$CID/client-secret" -r workspace | jq -r .value)"
# access tokens must name the workspace app as audience, or the workspace rejects them (401)
if ! $KC get "clients/$CID/protocol-mappers/models" -r workspace | jq -e '.[] | select(.name=="workspace-app audience")' >/dev/null; then
  $KC create "clients/$CID/protocol-mappers/models" -r workspace -s name="workspace-app audience" -s protocol=openid-connect \
    -s protocolMapper=oidc-audience-mapper -s 'config."included.client.audience"=workspace-app' \
    -s 'config."access.token.claim"=true' -s 'config."id.token.claim"=false' >/dev/null
fi

# the workspace app accepts the user's own sign-in token (used by the home page to read mail, calendar and files)
OCC="docker compose exec -T -u www-data nextcloud php occ"
$OCC user_oidc:provider GlobalHostia --clientid=workspace-app --clientsecret="$CSECRET" \
  --discoveryuri="https://id.${BASE_DOMAIN}/realms/workspace/.well-known/openid-configuration" \
  --scope="openid email profile" --unique-uid=0 --mapping-uid=preferred_username --mapping-display-name=name --mapping-email=email \
  --check-bearer=1 --bearer-provisioning=0 >/dev/null
# the home page talks to the workspace over the internal network as "nextcloud"
$OCC config:system:get trusted_domains | grep -qx nextcloud || $OCC config:system:set trusted_domains 9 --value=nextcloud >/dev/null

setenv PORTAL_OIDC_SECRET "$CSECRET"
grep -q '^PORTAL_SESSION_SECRET=..........' .env && ! grep -q '^PORTAL_SESSION_SECRET=change-me' .env || setenv PORTAL_SESSION_SECRET "$(gen 48)"
grep -q '^PORTAL_PORT=' .env || setenv PORTAL_PORT 3010
chmod 600 .env
docker compose up -d --build --no-deps portal   # --no-deps: never recreate the other services
echo "Workspace home: https://app.${BASE_DOMAIN}  (needs DNS app.${BASE_DOMAIN} -> server, and HTTPS in front: Caddy does it; with nginx proxy to 127.0.0.1:\${PORTAL_PORT:-3010})"
