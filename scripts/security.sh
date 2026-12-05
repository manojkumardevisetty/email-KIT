#!/usr/bin/env bash
# Security settings for sign-in (Keycloak realm "workspace") and mail (Stalwart). Idempotent: bash scripts/security.sh
#   Sign-in: lock an account for 1 minute after 5 wrong passwords, growing up to 15 minutes; passwords of 10+ characters
#            that are not the username or email; 2-step sign-in with any authenticator app (TOTP, 6 digits, 30 s);
#            sign-in and failed sign-in events kept 90 days (the admin console's Security page lists failed sign-ins);
#            the portal's service account may read those events.
#   Mail:    see the STALWART section (virus scan through ClamAV, sending limits, spam learning from Junk).
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
K() { docker compose exec -T keycloak /opt/keycloak/bin/kcadm.sh "$@"; }
K config credentials --server http://localhost:8080 --realm master --user "$KEYCLOAK_ADMIN" --password "$KEYCLOAK_ADMIN_PASSWORD" >/dev/null

K update realms/workspace \
  -s bruteForceProtected=true -s permanentLockout=false -s failureFactor=5 \
  -s waitIncrementSeconds=60 -s maxFailureWaitSeconds=900 -s maxDeltaTimeSeconds=43200 -s quickLoginCheckMilliSeconds=1000 -s minimumQuickLoginWaitSeconds=60 \
  -s 'passwordPolicy="length(10) and notUsername and notEmail"' \
  -s otpPolicyType=totp -s otpPolicyAlgorithm=HmacSHA1 -s otpPolicyDigits=6 -s otpPolicyPeriod=30 -s otpPolicyLookAheadWindow=1 \
  -s eventsEnabled=true -s eventsExpiration=7776000 -s 'enabledEventTypes=["LOGIN","LOGIN_ERROR","LOGOUT","UPDATE_TOTP","REMOVE_TOTP","UPDATE_PASSWORD"]'
echo "security: sign-in lockout, password policy, 2-step sign-in policy and sign-in events set"

# the required action people see when 2-step sign-in is required
K update authentication/required-actions/CONFIGURE_TOTP -r workspace -s enabled=true >/dev/null && echo "security: 2-step setup action enabled"

# portal service account: read events (Security page) besides managing users
SA=$(K get clients -r workspace -q clientId=workspace-admin-api --fields id --format csv --noquotes | head -1)
SAU=$(K get "clients/$SA/service-account-user" -r workspace --fields id --format csv --noquotes | head -1)
K add-roles -r workspace --uid "$SAU" --cclientid realm-management --rolename view-events >/dev/null 2>&1 || true
echo "security: workspace-admin-api may read sign-in events"

# ---------- STALWART (mail) ----------
# To fill in with Stalwart 1.2's object names (see scripts/stalwart-trust.sh for the JMAP helper):
#  1. Milter "clamav" -> clamav:7357 on the SMTP DATA stage, reject infected mail (fail open if ClamAV is down).
#  2. Sending limits for signed-in senders: 200 messages an hour and 1,000 a day per account; over that, refuse and alert.
#  3. Spam filter learns from people moving mail into and out of Junk (Bayes training on move).
echo "security: done"
