#!/usr/bin/env bash
# Rebuild GlobalHostia Workspace on a freshly reinstalled server after a security incident.
# Every password, key and token is NEW. Nothing is copied from the old server (no old .env, configs, certificates,
# DKIM keys or Docker volumes). Safe to run again: it continues where it stopped and never replaces a secret it already made.
#
# As root:
#   git clone https://github.com/manojkumardevisetty/email-KIT.git /opt/gh-workspace && cd /opt/gh-workspace
#   install -m 600 /dev/null /root/rebuild.env && nano /root/rebuild.env      # settings below
#   bash scripts/rebuild.sh
#
# /root/rebuild.env (KEY=value lines). Required: BASE_DOMAIN MAIL_HOST PUBLIC_IP ACME_EMAIL PORTAL_SUPER_ADMINS WORKSPACE_LINK_SECRET
# Optional (fill with NEW keys only, never the old ones): S3_ENDPOINT S3_REGION S3_BUCKET_FILES S3_BUCKET_RECORDINGS S3_ACCESS_KEY
#   S3_SECRET_KEY SUMMARY_API_URL SUMMARY_API_KEY SUMMARY_MODEL RESTIC_REPOSITORY COMPOSE_FILE MOBILE_REDIRECTS PRIVACY_EMAIL
#   LINK_RETURN_HOSTS WORKSPACE_TIMEZONE TZ BRAND_NAME SSH_PORT and any other non-secret .env setting.
# Result: /root/REBUILD-REPORT.txt (what was done, DNS records to publish, what is left).
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(id -u)" = 0 ] || { echo "Run as root"; exit 1; }
IN=/root/rebuild.env; [ -f "$IN" ] || { echo "Create $IN first (see the top of this script)"; exit 1; }
chmod 600 "$IN"
REPORT=/root/REBUILD-REPORT.txt; install -m 600 /dev/null "$REPORT"
say() { echo "== $*"; echo "$*" >> "$REPORT"; }
gen() { openssl rand -base64 64 | tr -dc 'A-Za-z0-9' | head -c "${1:-40}"; }
setenv() { local k="$1" v="$2"; if grep -q "^$k=" .env; then sed -i "s|^$k=.*|$k=$(printf '%s' "$v" | sed 's/[&|\\]/\\&/g')|" .env; else printf '%s=%s\n' "$k" "$v" >> .env; fi; }
getenv() { { grep -m1 "^$1=" .env || true; } | cut -d= -f2- | sed 's/[[:space:]]*#.*$//; s/^"//; s/"$//'; }
need() { for k in "$@"; do grep -q "^$k=." "$IN" || { echo "Missing $k in $IN"; exit 1; }; done; }
need BASE_DOMAIN MAIL_HOST PUBLIC_IP ACME_EMAIL PORTAL_SUPER_ADMINS WORKSPACE_LINK_SECRET

# ---------- 1. the host ----------
say "1. Host: updates, automatic security updates, fail2ban, SSH keys only"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq && apt-get -y -qq upgrade
apt-get -y -qq install unattended-upgrades fail2ban jq gettext-base restic curl ufw openssl >/dev/null
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null 2>&1 || true
systemctl enable --now fail2ban >/dev/null 2>&1 || true
KEYS="$(cat /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys 2>/dev/null | grep -c '^ssh-\|^ecdsa-' || true)"
if [ "${KEYS:-0}" -gt 0 ]; then                      # only when a key is in place, so nobody gets locked out
  RL=$([ -s /root/.ssh/authorized_keys ] && echo prohibit-password || echo no)
  install -m 644 /dev/null /etc/ssh/sshd_config.d/10-gh-hardening.conf
  printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin %s\nMaxAuthTries 3\nX11Forwarding no\n' "$RL" \
    > /etc/ssh/sshd_config.d/10-gh-hardening.conf
  sshd -t && (systemctl reload ssh 2>/dev/null || systemctl reload sshd) && say "   SSH: passwords off, keys only"
else
  say "   SSH: NOT changed - add your SSH public key to ~/.ssh/authorized_keys, then run this script again"
fi
SSH_PORT="$(grep -m1 '^SSH_PORT=' "$IN" | cut -d= -f2 || true)"; SSH_PORT="${SSH_PORT:-$(sshd -T 2>/dev/null | awk '/^port /{p=$2} END{print p}')}"   # no early exit: SIGPIPE + pipefail
command -v docker >/dev/null || bash scripts/install-docker.sh
SSH_PORT="${SSH_PORT:-22}" bash scripts/firewall.sh >/dev/null && say "   Firewall: only web, mail, meetings and SSH port ${SSH_PORT:-22} open"

# ---------- 2. a new .env: settings from rebuild.env, every secret generated here ----------
say "2. New .env (every secret generated on this server)"
[ -f .env ] || cp .env.example .env
chmod 600 .env
while IFS= read -r line; do
  case "$line" in ''|\#*) continue;; esac
  k="${line%%=*}"; v="${line#*=}"; [[ "$k" =~ ^[A-Z_][A-Z0-9_]*$ ]] && setenv "$k" "$v"
done < "$IN"
for k in POSTGRES_PASSWORD KEYCLOAK_DB_PASSWORD NEXTCLOUD_DB_PASSWORD VALKEY_PASSWORD LISTMONK_DB_PASSWORD KEYCLOAK_ADMIN_PASSWORD \
         NEXTCLOUD_ADMIN_PASSWORD LIVEKIT_API_SECRET PORTAL_SESSION_SECRET RESTIC_PASSWORD STALWART_MASTER_PASSWORD \
         TRANSCRIPT_SMTP_PASSWORD WORKSPACE_SMTP_PASSWORD; do
  v="$(getenv "$k")"; { [ -z "$v" ] || [ "$v" = change-me ]; } && setenv "$k" "$(gen 40)"
done
case "$(getenv LIVEKIT_API_KEY)" in ''|APIchange-me) setenv LIVEKIT_API_KEY "API$(gen 12)";; esac
setenv STALWART_MASTER_USER "$(getenv STALWART_MASTER_USER | grep . || echo mailmaster)"
grep -q '^STALWART_IMAGE=.*:v1' .env || setenv STALWART_IMAGE "stalwartlabs/stalwart:v1"
D="$(getenv BASE_DOMAIN)"
setenv TRANSCRIPT_FROM "meetings@$D"; setenv TRANSCRIPT_SMTP_USER "meetings@$D"; setenv WORKSPACE_SMTP_USER "noreply@$D"
# a NEW backup repository: the old one (and its password) may have been read by the attacker
grep -q "^RESTIC_REPOSITORY=s3:" "$IN" || setenv RESTIC_REPOSITORY "$(getenv RESTIC_REPOSITORY | sed 's|/*$||')-$(date +%Y%m%d)"
say "   Generated: database, admin, meetings, session, backup, mail master and mailbox passwords"

# ---------- 3. install and start (same steps as a first install) ----------
say "3. Install and start everything"
bash scripts/setup.sh || say "   setup.sh stopped - fix the message above and run rebuild.sh again"
set -a; . ./.env; set +a

# ---------- 4. mail server (Stalwart 1.x, management over JMAP x:* objects as in portal/admin.js) ----------
say "4. Mail server"
if [ -z "$(getenv STALWART_ADMIN_PASSWORD)" ]; then          # 1.x prints a one-time admin password on its first start
  P="$(docker compose logs stalwart 2>/dev/null | grep -oiE "(with password|password[: =]+)['\"]?[A-Za-z0-9._~+/-]{10,}" | tail -1 | sed -E "s/.*(password[: =]+|with password )['\"]?//I")"
  [ -n "$P" ] && setenv STALWART_ADMIN_PASSWORD "$P" && say "   Mail admin password saved to .env (from the first start)"
fi
set -a; . ./.env; set +a
J() { docker compose exec -T -e U="${STALWART_ADMIN_USER:-admin}:${STALWART_ADMIN_PASSWORD}" -e B="$1" stalwart sh -c \
  'curl -s -u "$U" -H "Content-Type: application/json" http://127.0.0.1:8080/jmap/ -d "{\"using\":[\"urn:ietf:params:jmap:core\"],\"methodCalls\":$B}"' </dev/null; }
if [ -n "${STALWART_ADMIN_PASSWORD:-}" ]; then
  # TLS: Caddy's certificate, copied daily to a folder Stalwart (uid 2000) can read
  printf '20 4 * * * root /opt/gh-workspace/scripts/stalwart-tls-sync.sh >> /var/log/gh-stalwart-tls.log 2>&1\n' > /etc/cron.d/gh-stalwart-tls
  for i in $(seq 1 30); do bash scripts/stalwart-tls-sync.sh --no-restart >/dev/null 2>&1 && break; sleep 10; done
  if [ "$(J '[["x:Certificate/get",{"ids":null},"0"]]' | jq '.methodResponses[0][1].list | length' 2>/dev/null)" = 0 ]; then
    J '[["x:Certificate/set",{"create":{"c1":{"certificate":{"@type":"File","filePath":"/etc/stalwart-tls/cert.pem"},"privateKey":{"@type":"File","filePath":"/etc/stalwart-tls/key.pem"}}}},"0"]]' \
      | jq -e '.methodResponses[0][1].created.c1' >/dev/null && say "   Let's Encrypt certificate for ${MAIL_HOST} set (renewed daily)"
  fi
  # port 587 (submission with STARTTLS) is not a default listener in 1.x
  J '[["x:NetworkListener/get",{"ids":null},"0"]]' | jq -e '[.methodResponses[0][1].list[].bind | keys[]] | any(test(":587$"))' >/dev/null \
    || { J '[["x:NetworkListener/set",{"create":{"l1":{"name":"submission","protocol":"smtp","bind":{"[::]:587":true},"useTls":true,"implicitTls":false}}},"0"]]' \
         | jq -e '.methodResponses[0][1].created.l1' >/dev/null && say "   Port 587 listener added"; }
  # own domain (1.x makes its DKIM keys and rotates them) and the two system mailboxes
  J "[[\"x:Domain/set\",{\"create\":{\"d1\":{\"name\":\"$D\",\"description\":\"\"}}},\"0\"]]" >/dev/null
  DID="$(J "[[\"x:Domain/query\",{\"filter\":{\"name\":\"$D\"}},\"0\"]]" | jq -r '.methodResponses[0][1].ids[0] // empty')"
  # dedicated mail-server admin (not a person's mailbox): mailadmin@<domain>, roles User + Tenant Administrator + System
  # Administrator (System Administrator alone may not create users or the mail sign-on master). The portal and scripts use it;
  # the first-start "admin" password stays in .env as STALWART_BOOTSTRAP_PASSWORD for recovery.
  if [ "${STALWART_ADMIN_USER:-admin}" = admin ] && [ -n "$DID" ]; then
    ROLES="$(J '[["x:Role/get",{"ids":null},"0"]]' | jq -c '[.methodResponses[0][1].list[] | select(.description|test("^(User|Tenant Administrator|System Administrator)$")) | {(.id):true}] | add // {}')"
    MP="$(gen 40)"
    ACC="$(jq -nc --arg d "$DID" --arg p "$MP" --argjson r "$ROLES" '{"@type":"User",name:"mailadmin",domainId:$d,description:"Workspace mail server admin (portal and scripts; not a person)",roles:{"@type":"Custom",roleIds:$r},credentials:{"0":{"@type":"Password",secret:$p}}}')"
    if [ "$(jq 'length' <<<"$ROLES")" = 3 ] && J "[[\"x:Account/set\",{\"create\":{\"a\":$ACC}},\"0\"]]" | jq -e '.methodResponses[0][1].created.a' >/dev/null; then
      setenv STALWART_BOOTSTRAP_PASSWORD "$STALWART_ADMIN_PASSWORD"; setenv STALWART_ADMIN_USER "mailadmin@$D"; setenv STALWART_ADMIN_PASSWORD "$MP"
      set -a; . ./.env; set +a
      say "   Mail server admin mailadmin@$D created (STALWART_ADMIN_USER in .env)"
    else
      say "   FIX: could not create mailadmin@$D (roles found: $ROLES); the portal keeps using the first-start admin"
    fi
  fi
  for box in meetings noreply; do
    var=$([ $box = meetings ] && echo TRANSCRIPT_SMTP_PASSWORD || echo WORKSPACE_SMTP_PASSWORD)
    J "$(jq -nc --arg n "$box" --arg d "$DID" --arg p "$(getenv $var)" '[["x:Account/set",{"create":{"u1":{"@type":"User","name":$n,"domainId":$d,"description":"Workspace system mailbox","credentials":{"0":{"@type":"Password","secret":$p}}}}},"0"]]')" >/dev/null
  done
  docker compose restart stalwart >/dev/null; sleep 10
  # DNS records to publish: the domain's DKIM public keys
  IDS="$(J "[[\"x:DkimSignature/query\",{\"filter\":{\"domainId\":\"$DID\"}},\"0\"]]" | jq -c '.methodResponses[0][1].ids // []')"
  J "[[\"x:DkimSignature/get\",{\"ids\":$IDS},\"0\"]]" | jq -r --arg d "$D" '.methodResponses[0][1].list[]? | select(.publicKey) |
    "TXT\t\(.selector|sub("\\._domainkey.*$";""))._domainkey.\($d)\tv=DKIM1; k=\(if (.["@type"]|test("ed25519";"i")) or ((.publicKey|length) < 60) then "ed25519" else "rsa" end); h=sha256; p=\(.publicKey)"' \
    > "/root/dns-records-$D.txt" 2>/dev/null || true
  say "   Domain $D, its DKIM keys, meetings@ and noreply@ ready; DKIM records in /root/dns-records-$D.txt"
else
  say "   Mail admin password not found: docker compose logs stalwart | grep -i password -> STALWART_ADMIN_PASSWORD in .env, run again"
fi

# ---------- 5. sign-in, mail single sign-on, security, system email ----------
say "5. Sign-in security, mail single sign-on, invitations email"
bash scripts/stalwart-trust.sh   >/dev/null 2>&1 || say "   stalwart-trust.sh failed: run it by hand"
bash scripts/mail-sso.sh         >/dev/null 2>&1 || say "   mail-sso.sh failed: run it by hand"
bash scripts/security.sh         >/dev/null 2>&1 || say "   security.sh failed: run it by hand"
bash scripts/workspace-mail.sh   >/dev/null 2>&1 || say "   workspace-mail.sh failed: run it by hand"
docker compose up -d >/dev/null                                      # every app picks up the new .env

# ---------- 6. scheduled jobs (new backup repository) ----------
say "6. Nightly encrypted backup (new repository), mail sign-on and privacy checks"
cat > /etc/cron.d/gh-workspace <<CRON
30 2 * * * root /opt/gh-workspace/scripts/backup.sh >> /var/log/gh-backup.log 2>&1
*/5 * * * * root /opt/gh-workspace/scripts/mail-sso.sh --quiet >> /var/log/gh-mail-sso.log 2>&1
15 3 * * * root /opt/gh-workspace/scripts/mail-account-audit.sh >> /var/log/gh-mail-audit.log 2>&1
* * * * * root cd /opt/gh-workspace && docker compose exec -T -u www-data nextcloud php occ dav:send-event-reminders >/dev/null 2>&1
CRON
if [ -n "${S3_ACCESS_KEY:-}" ]; then bash scripts/backup.sh >> /var/log/gh-backup.log 2>&1 && say "   First backup done" || say "   First backup failed: see /var/log/gh-backup.log"; fi

# ---------- 7. report ----------
cat >> "$REPORT" <<TXT

Running:
  Home https://app.$D | Workspace https://workspace.$D | Meet https://meet.$D | Sign-in admin https://id.$D/admin (only from IPs in KC_ADMIN_IPS) | Mail admin https://$MAIL_HOST
All new passwords are in /opt/gh-workspace/.env (chmod 600). Copy it to the password manager; never into chat or git.

Publish in DNS for $D (replace the OLD DKIM records - the old keys must stop working):
$(sed 's/^/  /' "/root/dns-records-$D.txt" 2>/dev/null | grep . || echo "  (mail admin https://$MAIL_HOST -> Domains -> $D -> DKIM)")
  TXT  mx            v=spf1 a -all
  Add ip4:$(getenv PUBLIC_IP) to the domain's SPF; keep only an A record (no AAAA) on $MAIL_HOST unless Docker IPv6 is set up

Containers:
$(docker compose ps --format '  {{.Service}}\t{{.Status}}')
TXT
echo; cat "$REPORT"
