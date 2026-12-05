#!/usr/bin/env bash
# Security settings for sign-in (Keycloak realm "workspace") and mail (Stalwart). Idempotent: bash scripts/security.sh
#   Sign-in: lock an account for 1 minute after 5 wrong passwords, growing up to 15 minutes; passwords of 10+ characters
#            that are not the username or email; 2-step sign-in with any authenticator app (TOTP, 6 digits, 30 s);
#            sign-in and failed sign-in events kept 90 days (the admin console's Security page lists failed sign-ins);
#            the portal's service account may read those events.
#   Mail:    virus scan through ClamAV, sending limits per account, spam learning from Junk (STALWART section).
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
