#!/usr/bin/env bash
# Checks the things that decide whether mail lands in the inbox, BEFORE anything is installed.
set -uo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && set -a && . ./.env && set +a
IP="${PUBLIC_IP:-$(curl -4s https://api.ipify.org)}"
MAILHOST="${MAIL_HOST:-mail.${BASE_DOMAIN:-example.com}}"
ok(){ printf '  \033[32mOK\033[0m   %s\n' "$*"; }; bad(){ printf '  \033[31mFIX\033[0m  %s\n' "$*"; FAIL=1; }; FAIL=0
echo "Server IP: $IP   Mail host: $MAILHOST"

echo "1. Outbound port 25 (many hosts block it on new servers)"
if timeout 8 bash -c 'exec 3<>/dev/tcp/gmail-smtp-in.l.google.com/25' 2>/dev/null; then ok "can reach Gmail on port 25"; else bad "port 25 outbound is blocked - ask OVH to unblock SMTP (or use an SES relay)"; fi

echo "2. Reverse DNS (PTR) must be $MAILHOST"
PTR="$(dig +short -x "$IP" | sed 's/\.$//')"
[ "$PTR" = "$MAILHOST" ] && ok "PTR = $PTR" || bad "PTR is '${PTR:-none}'. OVH panel -> IP -> Modify reverse: $MAILHOST"

echo "3. Forward DNS"
A="$(dig +short A "$MAILHOST" | tail -1)"
[ "$A" = "$IP" ] && ok "$MAILHOST -> $A" || bad "$MAILHOST must have an A record to $IP (now: ${A:-none})"

echo "4. Blacklists"
REV="$(echo "$IP" | awk -F. '{print $4"."$3"."$2"."$1}')"
for bl in zen.spamhaus.org b.barracudacentral.org bl.spamcop.net dnsbl.sorbs.net psbl.surriel.com; do
  r="$(dig +short "$REV.$bl" A | head -1)"
  case "$r" in "") ok "not listed on $bl";; 127.255.255.*) echo "  ??   $bl refused the query (public resolver) - check at https://check.spamhaus.org";; *) bad "LISTED on $bl ($r) - request delisting before sending mail";; esac
done

echo "5. Resources"
echo "  CPU: $(nproc) cores   RAM: $(free -g | awk '/Mem:/{print $2}') GB   Free disk on /: $(df -h / | awk 'NR==2{print $4}')"
[ "$(nproc)" -ge 4 ] && ok "CPU" || bad "4 vCPU recommended"
[ "$(free -m | awk '/Mem:/{print $2}')" -ge 11000 ] && ok "RAM" || bad "12 GB RAM recommended"

[ "$FAIL" = 0 ] && echo "All checks passed." || echo "Fix the items marked FIX, then run again."
exit "$FAIL"
