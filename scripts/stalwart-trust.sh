#!/usr/bin/env bash
# Mail server behind a reverse proxy (Caddy, or nginx on hosts that already run it).
#
# Without this, every web request to MAIL_HOST reaches Stalwart from the proxy / Docker bridge gateway
# address, so one bot probing e.g. /wp-includes/... gets the *gateway* scan-banned: from then on the
# mail admin (MAIL_HOST) is down and host-side IMAP/SMTP through the published ports is refused.
#
#   1. Stalwart's HTTP listeners take the client address from X-Forwarded-For (the proxy appends it;
#      forwardedHops=1 = the entry the proxy itself added). Safe because Stalwart's HTTP ports are only
#      reachable through the proxy (Caddy: no published port; nginx: 127.0.0.1 only).
#   2. Every Docker bridge gateway is allow-listed and unblocked if it was already banned. (The allow-list
#      alone does not stop a scan-ban - tested on Stalwart 1.2.2 - so step 1 is what prevents it.)
#
# Idempotent. Run after Stalwart is up: bash scripts/stalwart-trust.sh   (setup.sh and portal.sh call it)
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
command -v jq >/dev/null || { echo "stalwart-trust: needs jq (apt install jq)"; exit 1; }
if [ -z "${STALWART_ADMIN_PASSWORD:-}" ]; then
  echo "stalwart-trust: STALWART_ADMIN_PASSWORD is not set in .env - skipped (run again once it is)"; exit 0
fi

# JMAP as the mail admin, from inside the container (127.0.0.1 there is never banned)
J() {
  docker compose exec -T -e U="${STALWART_ADMIN_USER:-admin}:${STALWART_ADMIN_PASSWORD}" -e B="$1" stalwart sh -c \
    'curl -sf -u "$U" -H "Content-Type: application/json" http://127.0.0.1:8080/jmap/ -d "{\"using\":[\"urn:ietf:params:jmap:core\"],\"methodCalls\":$B}"' </dev/null
}

# 1. real client IP on HTTP
J '[["x:Http/set",{"update":{"singleton":{"clientIpSource":"xForwardedFor","forwardedHops":1}}},"0"]]' \
  | jq -e '.methodResponses[0][1].updated | has("singleton")' >/dev/null \
  && echo "stalwart-trust: HTTP client IP from X-Forwarded-For (1 proxy hop)"

# 2. Docker bridge gateways: allow, and lift any ban on them
GWS=$(docker network ls -q --filter driver=bridge | xargs docker network inspect -f '{{range .IPAM.Config}}{{.Gateway}} {{end}}' \
  | tr ' ' '\n' | grep -E '^[0-9a-fA-F.:]+$' | sort -u)
ALLOWED=$(J '[["x:AllowedIp/get",{},"0"]]' | jq -r '.methodResponses[0][1].list[].address')
BLOCKED=$(J '[["x:BlockedIp/get",{},"0"]]' | jq -c '[.methodResponses[0][1].list[] | {id, address}]')
for gw in $GWS; do
  if ! grep -qxF "$gw" <<<"$ALLOWED"; then
    J "[[\"x:AllowedIp/set\",{\"create\":{\"g\":{\"address\":\"$gw\",\"reason\":\"Docker bridge gateway (proxied and host traffic arrives from it)\"}}},\"0\"]]" \
      | jq -e '.methodResponses[0][1].created.g' >/dev/null && echo "stalwart-trust: allowed $gw"
  fi
  for id in $(jq -r --arg a "$gw" '.[] | select(.address==$a) | .id' <<<"$BLOCKED"); do
    J "[[\"x:BlockedIp/set\",{\"destroy\":[\"$id\"]},\"0\"]]" >/dev/null && echo "stalwart-trust: unbanned $gw"
  done
done
# apply now: the HTTP setting needs a settings reload, the lists a block-list reload
J '[["x:Action/set",{"create":{"s":{"@type":"ReloadSettings"}}},"0"],["x:Action/set",{"create":{"r":{"@type":"ReloadBlockedIps"}}},"1"]]' >/dev/null
echo "stalwart-trust: done"
