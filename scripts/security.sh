#!/usr/bin/env bash
# Security settings for sign-in (Keycloak realm "workspace") and mail (Stalwart). Idempotent: bash scripts/security.sh
#   Sign-in: passkeys (flow browser-passkey); lock an account for 1 minute after 5 wrong passwords, growing up to 15 minutes; passwords of 10+ characters
#            that are not the username or email; 2-step sign-in with any authenticator app (TOTP, 6 digits, 30 s);
#            sign-in and failed sign-in events kept 90 days (the admin console's Security page lists failed sign-ins);
#            the portal's service account may read those events.
#   Mail:    virus scan through ClamAV, sending limits per account, spam learning from Junk (STALWART section).
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
command -v jq >/dev/null || { echo "security: needs jq (apt install jq)"; exit 1; }
K() { docker compose exec -T keycloak /opt/keycloak/bin/kcadm.sh "$@"; }
K config credentials --server http://localhost:8080 --realm master --user "$KEYCLOAK_ADMIN" --password "$KEYCLOAK_ADMIN_PASSWORD" >/dev/null

K update realms/workspace \
  -s bruteForceProtected=true -s permanentLockout=false -s failureFactor=5 \
  -s waitIncrementSeconds=60 -s maxFailureWaitSeconds=900 -s maxDeltaTimeSeconds=43200 -s quickLoginCheckMilliSeconds=1000 -s minimumQuickLoginWaitSeconds=60 \
  -s 'passwordPolicy="length(10) and notUsername and notEmail"' \
  -s otpPolicyType=totp -s otpPolicyAlgorithm=HmacSHA1 -s otpPolicyDigits=6 -s otpPolicyPeriod=30 -s otpPolicyLookAheadWindow=1 \
  -s eventsEnabled=true -s eventsExpiration=7776000 -s 'enabledEventTypes=["LOGIN","LOGIN_ERROR","LOGOUT","UPDATE_TOTP","REMOVE_TOTP","UPDATE_PASSWORD","UPDATE_CREDENTIAL","REMOVE_CREDENTIAL"]'
echo "security: sign-in lockout, password policy, 2-step sign-in policy and sign-in events set"

# the required action people see when 2-step sign-in is required
K update authentication/required-actions/CONFIGURE_TOTP -r workspace -s enabled=true >/dev/null && echo "security: 2-step setup action enabled"

# ---------- passkeys (Face ID / fingerprint / Windows Hello instead of a password) ----------
# Flow "browser-passkey": email first, then the person's passkey if they have one, else password (+ their 2-step code).
# People add a passkey in Account -> Signing in (or the Settings link in the app). Roll back: K update realms/workspace -s browserFlow=browser
BASE_HOST="${DOMAIN:-${BASE_DOMAIN:-globalhostia.com}}"
K update realms/workspace -s "webAuthnPolicyPasswordlessRpEntityName=GlobalHostia Workspace" -s "webAuthnPolicyPasswordlessRpId=${BASE_HOST}" \
  -s webAuthnPolicyPasswordlessUserVerificationRequirement=required -s webAuthnPolicyPasswordlessRequireResidentKey=Yes \
  -s 'webAuthnPolicyPasswordlessSignatureAlgorithms=["ES256","RS256"]' >/dev/null
K update authentication/required-actions/webauthn-register-passwordless -r workspace -s enabled=true >/dev/null 2>&1 \
  || K create authentication/register-required-action -r workspace -s providerId=webauthn-register-passwordless -s name="Passkey" >/dev/null
if ! K get authentication/flows -r workspace --fields alias --format csv --noquotes | grep -qx browser-passkey; then
  F=authentication/flows
  K create $F -r workspace -s alias=browser-passkey -s providerId=basic-flow -s topLevel=true -s builtIn=false -s "description=Email, then passkey or password (+2-step)" >/dev/null
  K create $F/browser-passkey/executions/execution -r workspace -s provider=auth-cookie >/dev/null
  K create $F/browser-passkey/executions/flow -r workspace -s alias=bp-forms -s type=basic-flow -s provider=registration-page-form >/dev/null
  K create $F/bp-forms/executions/execution -r workspace -s provider=auth-username-form >/dev/null
  K create $F/bp-forms/executions/flow -r workspace -s alias=bp-how -s type=basic-flow -s provider=registration-page-form >/dev/null
  K create $F/bp-how/executions/execution -r workspace -s provider=webauthn-authenticator-passwordless >/dev/null
  K create $F/bp-how/executions/flow -r workspace -s alias=bp-password -s type=basic-flow -s provider=registration-page-form >/dev/null
  K create $F/bp-password/executions/execution -r workspace -s provider=auth-password-form >/dev/null
  K create $F/bp-password/executions/flow -r workspace -s alias=bp-otp -s type=basic-flow -s provider=registration-page-form >/dev/null
  K create $F/bp-otp/executions/execution -r workspace -s provider=conditional-user-configured >/dev/null
  K create $F/bp-otp/executions/execution -r workspace -s provider=auth-otp-form >/dev/null
  # requirements: cookie | forms (alternatives); inside forms: email, then passkey | password(+2-step when set up)
  setreq() { local id; id=$(K get "$F/$1/executions" -r workspace | jq -r --arg n "$2" '.[] | select(.displayName==$n or .alias==$n or .providerId==$n) | .id' | head -1)
    [ -n "$id" ] && K update "$F/$1/executions" -r workspace -b "{\"id\":\"$id\",\"requirement\":\"$3\"}" >/dev/null; }
  setreq browser-passkey auth-cookie ALTERNATIVE; setreq browser-passkey bp-forms ALTERNATIVE
  setreq bp-forms auth-username-form REQUIRED; setreq bp-forms bp-how REQUIRED
  setreq bp-how webauthn-authenticator-passwordless ALTERNATIVE; setreq bp-how bp-password ALTERNATIVE
  setreq bp-password auth-password-form REQUIRED; setreq bp-password bp-otp CONDITIONAL
  setreq bp-otp conditional-user-configured REQUIRED; setreq bp-otp auth-otp-form REQUIRED
fi
K update realms/workspace -s browserFlow=browser-passkey >/dev/null && echo "security: passkeys on (sign-in flow browser-passkey)"

# portal service account: read events (Security page) besides managing users
SA=$(K get clients -r workspace -q clientId=workspace-admin-api --fields id --format csv --noquotes | head -1)
SAU=$(K get "clients/$SA/service-account-user" -r workspace --fields id --format csv --noquotes | head -1)
K add-roles -r workspace --uid "$SAU" --cclientid realm-management --rolename view-events >/dev/null 2>&1 || true
echo "security: workspace-admin-api may read sign-in events"

# ---------- STALWART (mail) ----------
#  1. Milter "clamav" -> clamav:7357 at the SMTP DATA stage. clamav/clamav-milter.conf refuses infected mail (5xx);
#     tempFailOnError=false lets mail through when ClamAV cannot be reached (fail open).
#  2. Sending limits for signed-in senders (key authenticatedAs): 200 messages an hour and 1,000 a day per account;
#     message 201 in the hour is refused with a 4xx (the sender's app retries later).
#  3. Spam learning: Stalwart 1.2 has no switch for it - moving mail into Junk (IMAP, JMAP, Mail, the portal) stores a
#     spam training sample (x:SpamTrainingSample) and moving it out of Junk a ham sample; x:SpamClassifier retrains
#     from them every trainInterval (12 h) once it has minSpamSamples/minHamSamples. Set here: keep samples 180 days.
command -v jq >/dev/null || { echo "security: needs jq (apt install jq)"; exit 1; }
if [ -z "${STALWART_ADMIN_PASSWORD:-}" ]; then echo "security: STALWART_ADMIN_PASSWORD not set - mail part skipped"; echo "security: done"; exit 0; fi
J() {
  docker compose exec -T -e U="${STALWART_ADMIN_USER:-admin}:${STALWART_ADMIN_PASSWORD}" -e B="$1" stalwart sh -c \
    'curl -sf -u "$U" -H "Content-Type: application/json" http://127.0.0.1:8080/jmap/ -d "{\"using\":[\"urn:ietf:params:jmap:core\"],\"methodCalls\":$B}"' </dev/null
}
# create or update one object (found by a jq test on the list) - $1 object, $2 jq select, $3 JSON body
upsert() {
  local id; id=$(J "[[\"$1/get\",{},\"0\"]]" | jq -r ".methodResponses[0][1].list[] | select($2) | .id" | head -1)
  if [ -n "$id" ]; then J "[[\"$1/set\",{\"update\":{\"$id\":$3}},\"0\"]]" | jq -e ".methodResponses[0][1].updated | has(\"$id\")" >/dev/null
  else J "[[\"$1/set\",{\"create\":{\"n\":$3}},\"0\"]]" | jq -e '.methodResponses[0][1].created.n' >/dev/null; fi
}
upsert x:MtaMilter '.host=="clamav"' '{"host":"clamav","port":7357,"enable":{"else":"true"},"stages":{"data":true},"protocolVersion":"v6","tempFailOnError":false,"useTls":false,"connectTimeout":5000,"commandTimeout":30000,"dataTimeout":60000}' \
  && echo "security: virus scan (ClamAV milter at DATA, fail open)"
SENDER='{"else":"!is_empty(authenticated_as)"}'
upsert x:MtaInboundThrottle '.description|test("^Per-mailbox sending limit.*(day|500)")' "{\"description\":\"Per-mailbox sending limit (1,000 a day)\",\"enable\":true,\"key\":{\"authenticatedAs\":true},\"match\":$SENDER,\"rate\":{\"count\":1000,\"period\":86400000}}" \
  && upsert x:MtaInboundThrottle '.description|test("^Per-mailbox sending limit.*hour")' "{\"description\":\"Per-mailbox sending limit (200 an hour)\",\"enable\":true,\"key\":{\"authenticatedAs\":true},\"match\":$SENDER,\"rate\":{\"count\":200,\"period\":3600000}}" \
  && echo "security: sending limits 200/hour and 1,000/day per signed-in account"
J '[["x:SpamClassifier/set",{"update":{"singleton":{"holdSamplesFor":15552000000}}},"0"]]' | jq -e '.methodResponses[0][1].updated | has("singleton")' >/dev/null \
  && echo "security: spam learning from Junk moves (built in; samples kept 180 days)"
J '[["x:Action/set",{"create":{"s":{"@type":"ReloadSettings"}}},"0"]]' >/dev/null
echo "security: done"
