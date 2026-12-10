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
getenv() { grep -m1 "^$1=" .env | cut -d= -f2- | sed 's/[[:space:]]*#.*$//; s/^"//; s/"$//'; }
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
SSH_PORT="$(grep -m1 '^SSH_PORT=' "$IN" | cut -d= -f2 || true)"; SSH_PORT="${SSH_PORT:-$(sshd -T 2>/dev/null | awk '/^port /{print $2; exit}')}"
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
D="$(getenv BASE_DOMAIN)"
setenv TRANSCRIPT_FROM "meetings@$D"; setenv TRANSCRIPT_SMTP_USER "meetings@$D"; setenv WORKSPACE_SMTP_USER "noreply@$D"
# a NEW backup repository: the old one (and its password) may have been read by the attacker
grep -q "^RESTIC_REPOSITORY=s3:" "$IN" || setenv RESTIC_REPOSITORY "$(getenv RESTIC_REPOSITORY | sed 's|/*$||')-$(date +%Y%m%d)"
say "   Generated: database, admin, meetings, session, backup, mail master and mailbox passwords"

# ---------- 3. install and start (same steps as a first install) ----------
say "3. Install and start everything"
bash scripts/setup.sh || say "   setup.sh stopped - fix the message above and run rebuild.sh again"
set -a; . ./.env; set +a

# ---------- 4. mail server: admin, certificate, own domain, DKIM, system mailboxes ----------
say "4. Mail server"
if [ -z "$(getenv STALWART_ADMIN_PASSWORD)" ]; then
  P="$(docker compose logs stalwart 2>/dev/null | grep -oE "with password '[^']+'" | tail -1 | sed "s/with password '//; s/'$//")"
  [ -n "$P" ] && setenv STALWART_ADMIN_PASSWORD "$P" && say "   Mail admin password saved to .env (from the first start)"
fi
set -a; . ./.env; set +a
NET="$(docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$(docker compose ps -q stalwart)" | awk '{print $1}')"
SW() { docker run --rm --network "$NET" curlimages/curl:8.11.1 -s -m 20 -u "${STALWART_ADMIN_USER:-admin}:${STALWART_ADMIN_PASSWORD}" \
         -H 'content-type: application/json' "$@"; }
API=http://stalwart:8080/api
if [ -n "${STALWART_ADMIN_PASSWORD:-}" ]; then
  C="/caddy/caddy/certificates/acme-v02.api.letsencrypt.org-directory/${MAIL_HOST}/${MAIL_HOST}"
  SW -X POST "$API/settings" -d "$(jq -nc --arg h "$MAIL_HOST" --arg c "%{file:$C.crt}%" --arg k "%{file:$C.key}%" \
    '[{type:"insert",prefix:null,assert_empty:false,values:[["server.hostname",$h],["certificate.mail.cert",$c],["certificate.mail.private-key",$k],["certificate.mail.default","true"]]}]')" >/dev/null \
    && SW "$API/reload" >/dev/null && say "   Hostname ${MAIL_HOST} and its Let's Encrypt certificate set"
  SW -X POST "$API/principal" -d "$(jq -nc --arg d "$D" '{type:"domain",name:$d,description:""}')" >/dev/null || true
  for alg in Ed25519 Rsa; do SW -X POST "$API/dkim" -d "$(jq -nc --arg d "$D" --arg a "$alg" '{id:null,algorithm:$a,domain:$d,selector:null}')" >/dev/null || true; done
  for box in meetings noreply; do
    var=$([ $box = meetings ] && echo TRANSCRIPT_SMTP_PASSWORD || echo WORKSPACE_SMTP_PASSWORD)
    SW -X POST "$API/principal" -d "$(jq -nc --arg n "$box@$D" --arg p "$(getenv $var)" '{type:"individual",name:$n,description:"Workspace system mailbox",emails:[$n],secrets:[$p],roles:["user"],quota:0}')" >/dev/null || true
  done
  SW "$API/dns/records/$D" > "/root/dns-records-$D.json" 2>/dev/null || true
  say "   Domain $D, new DKIM keys (Ed25519 + RSA), meetings@ and noreply@ made; DNS records in /root/dns-records-$D.json"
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
CRON
if [ -n "${S3_ACCESS_KEY:-}" ]; then bash scripts/backup.sh >> /var/log/gh-backup.log 2>&1 && say "   First backup done" || say "   First backup failed: see /var/log/gh-backup.log"; fi

# ---------- 7. report ----------
cat >> "$REPORT" <<TXT

Running:
  Home https://app.$D | Workspace https://workspace.$D | Meet https://meet.$D | Sign-in admin https://id.$D/admin | Mail admin https://$MAIL_HOST
All new passwords are in /opt/gh-workspace/.env (chmod 600). Copy it to the password manager; never into chat or git.

Publish in DNS for $D (replace the OLD DKIM records - the old keys must stop working):
$(jq -r '.data[]? | "  \(.type)\t\(.name)\t\(.content)"' "/root/dns-records-$D.json" 2>/dev/null || echo "  (open https://$MAIL_HOST -> Management -> Domains -> $D -> DNS records)")

Containers:
$(docker compose ps --format '  {{.Service}}\t{{.Status}}')
TXT
echo; cat "$REPORT"
