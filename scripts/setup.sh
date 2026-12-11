#!/usr/bin/env bash
# One-shot install: secrets -> configs -> start -> single sign-on -> branding.
# Safe to run again: it never overwrites secrets that are already set.
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(id -u)" = 0 ] || { echo "Run as root (sudo -i)"; exit 1; }
command -v docker >/dev/null || { echo "Docker missing: run scripts/install-docker.sh first"; exit 1; }

# ---------- 1. .env with generated secrets ----------
[ -f .env ] || cp .env.example .env
gen() { openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c "${1:-32}"; }
for k in POSTGRES_PASSWORD KEYCLOAK_DB_PASSWORD NEXTCLOUD_DB_PASSWORD VALKEY_PASSWORD LISTMONK_DB_PASSWORD KEYCLOAK_ADMIN_PASSWORD \
         NEXTCLOUD_ADMIN_PASSWORD LIVEKIT_API_SECRET PORTAL_SESSION_SECRET RESTIC_PASSWORD; do
  grep -q "^$k=change-me" .env && sed -i "s|^$k=change-me|$k=$(gen 40)|" .env
done
grep -q '^LIVEKIT_API_KEY=APIchange-me' .env && sed -i "s|^LIVEKIT_API_KEY=APIchange-me|LIVEKIT_API_KEY=API$(gen 12)|" .env
chmod 600 .env
# Nextcloud adds the scheme itself: give it the bare S3 host (S3_ENDPOINT keeps https:// for restic and the portal)
H="$(grep -m1 '^S3_ENDPOINT=' .env | cut -d= -f2- | sed 's/[[:space:]]*#.*//; s|^[a-z]*://||; s|/.*$||')"
if grep -q '^S3_HOST=' .env; then sed -i "s|^S3_HOST=.*|S3_HOST=$H|" .env; else echo "S3_HOST=$H" >> .env; fi
set -a; . ./.env; set +a
export VALKEY_PORT="${VALKEY_PORT:-6379}" EGRESS_HEALTH_PORT="${EGRESS_HEALTH_PORT:-9090}"
[ "${PUBLIC_IP}" != "203.0.113.10" ] || { echo "Edit .env: set BASE_DOMAIN and PUBLIC_IP first"; exit 1; }

# ---------- 2. render configs ----------
envsubst < livekit/livekit.yaml.template > livekit/livekit.yaml
envsubst < egress/egress.yaml.template > egress/egress.yaml
chmod 600 livekit/livekit.yaml egress/egress.yaml
chown 1001 egress/egress.yaml        # the recording container runs as uid 1001
# the recordings volume must be writable by the recorder (uid 1001) and readable by meet, transcriber and portal
docker compose run --rm --no-deps -u 0 --entrypoint sh egress -c 'chown 1001:0 /out && chmod 2775 /out' >/dev/null 2>&1 || echo "Note: could not set recordings folder permissions (run again after the first start)"

mkdir -p caddy/sites

# ---------- 3. start ----------
docker compose pull --ignore-buildable
docker compose build
docker compose up -d
echo "Waiting for the apps to start (first start takes a few minutes)..."
for i in $(seq 1 60); do
  docker compose exec -T keycloak bash -c 'exec 3<>/dev/tcp/127.0.0.1/8080' 2>/dev/null && break; sleep 5; done
for i in $(seq 1 60); do
  docker compose exec -T -u www-data nextcloud php occ status 2>/dev/null | grep -q 'installed: true' && break; sleep 5; done

# ---------- 4. single sign-on (realm "workspace", one Organization per client company) ----------
KC="docker compose exec -T keycloak /opt/keycloak/bin/kcadm.sh"
$KC config credentials --server http://localhost:8080 --realm master --user "$KEYCLOAK_ADMIN" --password "$KEYCLOAK_ADMIN_PASSWORD" >/dev/null
# admin (master) realm: lock after 5 wrong passwords; its pages are also blocked from outside in caddy/Caddyfile
$KC update realms/master -s bruteForceProtected=true -s failureFactor=5 -s permanentLockout=false -s waitIncrementSeconds=900 -s maxFailureWaitSeconds=86400 >/dev/null
if ! $KC get realms/workspace >/dev/null 2>&1; then
  $KC create realms -s realm=workspace -s enabled=true -s displayName="$BRAND_NAME" -s loginTheme=globalhostia \
    -s organizationsEnabled=true -s registrationAllowed=false -s resetPasswordAllowed=false -s rememberMe=true \
    -s bruteForceProtected=true -s sslRequired=external >/dev/null
  echo "Created SSO realm 'workspace'"
fi
if ! $KC get clients -r workspace -q clientId=workspace-app --fields id | grep -q '"id"'; then
  $KC create clients -r workspace -s clientId=workspace-app -s name="$BRAND_NAME" -s enabled=true -s publicClient=false \
    -s standardFlowEnabled=true -s directAccessGrantsEnabled=false \
    -s "redirectUris=[\"https://workspace.${BASE_DOMAIN}/apps/user_oidc/code\"]" \
    -s "webOrigins=[\"https://workspace.${BASE_DOMAIN}\"]" >/dev/null
fi
CID="$($KC get clients -r workspace -q clientId=workspace-app --fields id | jq -r '.[0].id')"
CSECRET="$($KC get "clients/$CID/client-secret" -r workspace | jq -r .value)"
# allow sign-out to return to the workspace (otherwise "Invalid redirect uri" on logout)
$KC update "clients/$CID" -r workspace -s 'attributes."post.logout.redirect.uris"="https://workspace.'"${BASE_DOMAIN}"'/*"' >/dev/null

# ---------- 5. GlobalHostia Workspace (mail, calendar, contacts, files, chat) ----------
OCC="docker compose exec -T -u www-data nextcloud php occ"
for app in mail calendar contacts spreed deck theming_customcss user_oidc groupfolders; do $OCC app:install "$app" >/dev/null 2>&1 || $OCC app:enable "$app" >/dev/null 2>&1 || true; done
for app in firstrunwizard support nextcloud_announcements recommendations survey_client photos weather_status dashboard; do $OCC app:disable "$app" >/dev/null 2>&1 || true; done
$OCC config:system:set defaultapp --value=mail
$OCC config:system:set skeletondirectory --value=''
$OCC config:system:set knowledgebaseenabled --value=false --type=boolean
$OCC config:system:set maintenance_window_start --value=1 --type=integer
$OCC config:system:set default_phone_region --value=AE
$OCC config:system:set overwrite.cli.url --value="https://workspace.${BASE_DOMAIN}"
$OCC config:system:set memcache.local --value='\OC\Memcache\APCu'   # in-memory cache (APCu is in the image, apc.enable_cli=1)
# sharing stays inside each company (group); no public user search
$OCC config:app:set core shareapi_only_share_with_group_members --value=yes
$OCC config:app:set core shareapi_allow_share_dialog_user_enumeration --value=yes
$OCC config:app:set core shareapi_restrict_user_enumeration_to_group --value=yes
# brand
bash scripts/branding.sh
# sign in through the GlobalHostia login page
$OCC user_oidc:provider GlobalHostia --clientid=workspace-app --clientsecret="$CSECRET" \
  --discoveryuri="https://id.${BASE_DOMAIN}/realms/workspace/.well-known/openid-configuration" \
  --scope="openid email profile" --unique-uid=0 --mapping-uid=preferred_username --mapping-display-name=name --mapping-email=email >/dev/null
$OCC config:app:set user_oidc allow_multiple_user_backends --value=0   # go straight to the GlobalHostia login
# workspace home (app.BASE_DOMAIN)
bash scripts/portal.sh

# ---------- 6. done ----------
cat <<TXT

  ${BRAND_NAME} is up.
    Home (start page for everyone)           https://app.${BASE_DOMAIN}
    Workspace (mail, calendar, files, chat)  https://workspace.${BASE_DOMAIN}
    Meetings                                 https://meet.${BASE_DOMAIN}
    Sign-in / company & user admin           https://id.${BASE_DOMAIN}/admin   (blocked from outside: add your IP to KC_ADMIN_IPS in .env, user: ${KEYCLOAK_ADMIN})
    Mail server admin                        https://${MAIL_HOST}       (password: docker compose logs stalwart | grep -i password)
    Status page                              https://status.${BASE_DOMAIN}

  Next: README steps 5-8 (mail certificate, DNS records, first company, IP warm-up).
  All passwords are in .env (chmod 600). Keep a copy in your password manager.
TXT

# Mail admin behind the proxy: real client IPs for scan-bans, Docker bridge gateways never banned
bash scripts/stalwart-trust.sh || echo "stalwart-trust: run 'bash scripts/stalwart-trust.sh' once STALWART_ADMIN_PASSWORD is in .env"
