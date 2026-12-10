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

# service account the company admin page uses to add, reset and suspend users (only in this realm)
if ! $KC get clients -r workspace -q clientId=workspace-admin-api --fields id | jq -e '.[0].id' >/dev/null; then
  $KC create clients -r workspace -s clientId=workspace-admin-api -s enabled=true -s publicClient=false \
    -s serviceAccountsEnabled=true -s standardFlowEnabled=false -s directAccessGrantsEnabled=false >/dev/null
fi
$KC add-roles -r workspace --uusername service-account-workspace-admin-api --cclientid realm-management \
  --rolename manage-users --rolename view-users --rolename query-users --rolename view-clients --rolename manage-clients >/dev/null 2>&1 || true
AID="$($KC get clients -r workspace -q clientId=workspace-admin-api --fields id | jq -r '.[0].id')"
ASECRET="$($KC get "clients/$AID/client-secret" -r workspace | jq -r .value)"
# users carry their company (attribute "company"); the token passes it on so the workspace puts them in their company group
$KC get users/profile -r workspace | jq '.unmanagedAttributePolicy="ADMIN_EDIT"' | $KC update users/profile -r workspace -f - >/dev/null 2>&1 || true
if ! $KC get "clients/$CID/protocol-mappers/models" -r workspace | jq -e '.[] | select(.name=="company")' >/dev/null; then
  $KC create "clients/$CID/protocol-mappers/models" -r workspace -s name=company -s protocol=openid-connect \
    -s protocolMapper=oidc-usermodel-attribute-mapper -s 'config."user.attribute"=company' -s 'config."claim.name"=company' \
    -s 'config."jsonType.label"=String' -s 'config."access.token.claim"=true' -s 'config."id.token.claim"=true' -s 'config."userinfo.token.claim"=true' >/dev/null
fi

# the access token carries the person's full name ("name"), so bearer requests from the apps and the AI connector keep the
# workspace display name right (user_oidc only maps it from the token; Mail uses it as the sender name)
if ! $KC get "clients/$CID/protocol-mappers/models" -r workspace | jq -e '.[] | select(.name=="full name")' >/dev/null; then
  $KC create "clients/$CID/protocol-mappers/models" -r workspace -s name="full name" -s protocol=openid-connect \
    -s protocolMapper=oidc-full-name-mapper -s 'config."access.token.claim"=true' -s 'config."id.token.claim"=true' -s 'config."userinfo.token.claim"=true' >/dev/null
fi

# the workspace app accepts the user's own sign-in token (used by the home page to read mail, calendar and files);
# bearer provisioning: user_oidc updates display name, email and company group from that token, not only on web sign-in
OCC="docker compose exec -T -u www-data nextcloud php occ"
$OCC user_oidc:provider GlobalHostia --clientid=workspace-app --clientsecret="$CSECRET" \
  --discoveryuri="https://id.${BASE_DOMAIN}/realms/workspace/.well-known/openid-configuration" \
  --scope="openid email profile" --unique-uid=0 --mapping-uid=preferred_username --mapping-display-name=name --mapping-email=email \
  --check-bearer=1 --bearer-provisioning=1 --group-provisioning=1 --mapping-groups=company --group-whitelist-regex='/^(?!admin$)/' >/dev/null
# the home page talks to the workspace over the internal network as "nextcloud"
$OCC config:system:get trusted_domains | grep -qx nextcloud || $OCC config:system:set trusted_domains 9 --value=nextcloud >/dev/null
$OCC config:system:set overwritehost --value="workspace.${BASE_DOMAIN}" >/dev/null       # share links and emails use the public address, not the internal name
$OCC config:system:set overwriteprotocol --value=https >/dev/null

setenv PORTAL_OIDC_SECRET "$CSECRET"
setenv PORTAL_ADMIN_SECRET "$ASECRET"

# One password for sign-in and mail: passwords are changed only through the portal (/password), which sets them on the
# sign-in server and the mail server together. So: a client that may only check a password (direct grant, no other
# flow), Keycloak's own "forgot password" and "update password" off (they would change the sign-in copy alone).
if ! $KC get clients -r workspace -q clientId=workspace-pwcheck --fields id | jq -e '.[0].id' >/dev/null; then
  $KC create clients -r workspace -s clientId=workspace-pwcheck -s enabled=true -s publicClient=false \
    -s serviceAccountsEnabled=false -s standardFlowEnabled=false -s implicitFlowEnabled=false -s directAccessGrantsEnabled=true >/dev/null
fi
PID="$($KC get clients -r workspace -q clientId=workspace-pwcheck --fields id | jq -r '.[0].id')"
setenv PWCHECK_SECRET "$($KC get "clients/$PID/client-secret" -r workspace | jq -r .value)"
$KC update realms/workspace -s resetPasswordAllowed=false >/dev/null
$KC update authentication/required-actions/UPDATE_PASSWORD -r workspace -s enabled=false >/dev/null 2>&1 || true
# AI connector link (globalhostia.com connector ↔ this portal): shared secret + long-lived sign-in (offline_access) for the link
grep -q '^WORKSPACE_LINK_SECRET=.\{32,\}' .env || setenv WORKSPACE_LINK_SECRET "$(gen 48)"
OFF="$($KC get client-scopes -r workspace | jq -r '.[] | select(.name=="offline_access") | .id')"
[ -n "$OFF" ] && $KC update "clients/$CID/optional-client-scopes/$OFF" -r workspace >/dev/null 2>&1 || true
grep -q '^PORTAL_SESSION_SECRET=..........' .env && ! grep -q '^PORTAL_SESSION_SECRET=change-me' .env || setenv PORTAL_SESSION_SECRET "$(gen 48)"
grep -q '^PORTAL_PORT=' .env || setenv PORTAL_PORT 3010
chmod 600 .env
docker compose up -d --build --no-deps portal   # --no-deps: never recreate the other services
# mail admin behind the proxy: real client IPs for scan-bans, Docker bridge gateways never banned
bash scripts/stalwart-trust.sh
echo "Workspace home: https://app.${BASE_DOMAIN}  (needs DNS app.${BASE_DOMAIN} -> server, and HTTPS in front: Caddy does it; with nginx proxy to 127.0.0.1:\${PORTAL_PORT:-3010})"
