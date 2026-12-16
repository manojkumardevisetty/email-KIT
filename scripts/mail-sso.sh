#!/usr/bin/env bash
# One sign-in: nobody sees a Nextcloud login page or a "Connect your mailbox" step.
#
#   1. Nextcloud /login goes straight to the Keycloak sign-in (an existing Keycloak session signs in silently).
#      Admin escape hatch: https://WORKSPACE_HOST/login?direct=1
#   2. A mail master account on Stalwart (STALWART_MASTER_USER, default "mailmaster") with only the
#      "impersonate" permission; its password works only from the Docker network of this stack.
#      Login format: <person's email>%<master name>  (e.g. sara@client.com%mailmaster) + master password. Keep the name
#      short: Mail stores the whole login in 64 characters.
#   3. Nextcloud Mail account provisioning, one config per mail domain on Stalwart (not "*": people whose email is
#      elsewhere, e.g. @gmail.com, have no mailbox here and must not get a broken one). IMAP MAIL_HOST:993 SSL,
#      SMTP MAIL_HOST:465 SSL, ManageSieve MAIL_HOST:4190 STARTTLS (out-of-office), master password. The ghmailsso app sets that password on each Mail request, because
#      Mail only does it when it knows the login password (never, with single sign-on).
#   4. Every person gets their account now; a mailbox they had added by hand is removed once the provisioned one
#      signs in (no duplicates). Sending stays limited to the person's own address (Stalwart enforces it).
#   5. WORKSPACE_TIMEZONE (e.g. Asia/Dubai) becomes the Nextcloud default and is set on people without one; the
#      ghmailsso app sets it on new people at their first request.
#
# Idempotent. Run after setup.sh / branding.sh, and again when a company adds a mail domain. Root crontab:
#   */5 * * * * /opt/gh-workspace/scripts/mail-sso.sh --quiet >> /var/log/gh-mail-sso.log 2>&1
#   * * * * *   /opt/gh-workspace/scripts/mail-sso.sh --quiet --if-asked >> /var/log/gh-mail-sso.log 2>&1   (new companies within a minute)
set -euo pipefail
cd "$(dirname "$0")/.."
QUIET=0; ASKED=0
for a in "$@"; do case "$a" in --quiet) QUIET=1 ;; --if-asked) ASKED=1 ;; esac; done
# --if-asked (cron every minute): run only when the portal asked, i.e. a company or domain was just added
if [ "$ASKED" = 1 ]; then
  docker compose exec -T portal sh -c 'test -f /data/mail-sso.now && rm -f /data/mail-sso.now' 2>/dev/null || exit 0
fi
say() { [ "$QUIET" = 1 ] || echo "mail-sso: $*"; }
set -a; . ./.env; set +a
command -v jq >/dev/null || { echo "mail-sso: needs jq (apt install jq)"; exit 1; }
[ -n "${STALWART_ADMIN_PASSWORD:-}" ] || { echo "mail-sso: STALWART_ADMIN_PASSWORD is not set in .env"; exit 1; }
: "${MAIL_HOST:?MAIL_HOST missing in .env}"
MU="${STALWART_MASTER_USER:-mailmaster}"
if [ -z "${STALWART_MASTER_PASSWORD:-}" ]; then
  STALWART_MASTER_PASSWORD=$(openssl rand -base64 48 | tr -d '/+=\n' | cut -c1-40)
  printf '\n# Mail single sign-on (scripts/mail-sso.sh)\nSTALWART_MASTER_USER=%s\nSTALWART_MASTER_PASSWORD=%s\n' "$MU" "$STALWART_MASTER_PASSWORD" >> .env
  chmod 600 .env; say "master password generated into .env"
fi
OCC="docker compose exec -T -u www-data nextcloud php occ"

# ---------- 1. Nextcloud: straight to single sign-on ----------
$OCC config:app:set user_oidc allow_multiple_user_backends --value=0 >/dev/null
# capture first: with pipefail, grep -q exiting early gives occ SIGPIPE and a false warning
P=$($OCC user_oidc:provider 2>/dev/null || true)
grep -q "/realms/${KEYCLOAK_REALM:-workspace}/" <<<"$P" \
  || echo "mail-sso: WARNING the Nextcloud OpenID provider does not use realm ${KEYCLOAK_REALM:-workspace} - sessions will not be shared"

# ---------- 2. Stalwart master account ----------
J() {
  docker compose exec -T -e U="${STALWART_ADMIN_USER:-admin}:${STALWART_ADMIN_PASSWORD}" -e B="$1" stalwart sh -c \
    'curl -sf -u "$U" -H "Content-Type: application/json" http://127.0.0.1:8080/jmap/ -d "{\"using\":[\"urn:ietf:params:jmap:core\"],\"methodCalls\":$B}"' </dev/null
}
NET=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$(docker compose ps -q nextcloud)" | awk '{print $1}')
SUBNET=$(docker network inspect -f '{{range .IPAM.Config}}{{.Subnet}} {{end}}' "$NET" | tr ' ' '\n' | grep -m1 '\.')
# the master lives on the workspace's own system domain (that of the noreply sender), never on a company domain
MDOM="${WORKSPACE_SMTP_USER:-noreply@${BASE_DOMAIN}}"; MDOM="${MDOM#*@}"
ADMIN_DOMAIN=$(J "[[\"x:Domain/query\",{\"filter\":{\"name\":\"$MDOM\"}},\"0\"]]" | jq -r '.methodResponses[0][1].ids[0] // empty')
[ -n "$ADMIN_DOMAIN" ] || { echo "mail-sso: mail domain $MDOM not found on the mail server"; exit 1; }
MLOGIN="$MU@$MDOM"
MID=$(J "[[\"x:Account/query\",{\"filter\":{\"name\":\"$MU\"}},\"0\"]]" | jq -r '.methodResponses[0][1].ids[0] // empty')
ACC=$(jq -nc --arg n "$MU" --arg d "$ADMIN_DOMAIN" --arg p "$STALWART_MASTER_PASSWORD" --arg s "$SUBNET" '{
  "@type":"User", name:$n, domainId:$d, description:"Mail single sign-on (Nextcloud Mail)", roles:{"@type":"User"},
  permissions:{"@type":"Merge", enabledPermissions:{impersonate:true}, disabledPermissions:{}},
  credentials:{"0":{"@type":"Password", secret:$p, allowedIps:{($s):true}}}}')
if [ -z "$MID" ]; then
  J "[[\"x:Account/set\",{\"create\":{\"m\":$ACC}},\"0\"]]" | jq -e '.methodResponses[0][1].created.m' >/dev/null \
    && say "created mail master account $MLOGIN (only from $SUBNET)"
else
  J "[[\"x:Account/set\",{\"update\":{\"$MID\":$(jq -c 'del(.["@type"], .name)' <<<"$ACC")}},\"0\"]]" \
    | jq -e ".methodResponses[0][1].updated | has(\"$MID\")" >/dev/null && say "mail master account $MLOGIN up to date (only from $SUBNET)"
fi
DOMAINS=$(J '[["x:Domain/get",{"properties":["name"]},"0"]]' | jq -r '.methodResponses[0][1].list[].name' | sort -u | tr '\n' ' ')

# ---------- 3 + 4. ghmailsso app, provisioning configs, accounts ----------
docker compose exec -T nextcloud sh -c 'rm -rf /var/www/html/custom_apps/ghmailsso && cp -r /branding/ghmailsso /var/www/html/custom_apps/ghmailsso && chown -R www-data:www-data /var/www/html/custom_apps/ghmailsso'
$OCC app:enable ghmailsso >/dev/null
# a newer ghmailsso version needs Nextcloud's upgrade step, or every page shows "update needed"
if $OCC status 2>/dev/null | grep -q 'needsDbUpgrade: true'; then $OCC upgrade >/dev/null && say "Nextcloud upgrade step done (ghmailsso updated)"; fi
# no automatic "Important" guessing on new mail (Nextcloud Mail's classifier tagged almost every email); people can still star mail
$OCC config:app:set mail importance_classification_default --value=no >/dev/null 2>&1 || true
for u in $($OCC user:list --output=json 2>/dev/null | jq -r 'keys[]'); do $OCC user:setting "$u" mail tag-classified-messages false >/dev/null 2>&1 || true; done
# workspace time zone (calendar invitation and reminder emails): default for everyone, set on people who have none
if [ -n "${WORKSPACE_TIMEZONE:-}" ]; then
  $OCC config:system:set default_timezone --value="$WORKSPACE_TIMEZONE" >/dev/null
  for u in $($OCC user:list --output=json 2>/dev/null | jq -r 'keys[]'); do
    $OCC user:setting "$u" core timezone >/dev/null 2>&1 || { $OCC user:setting "$u" core timezone "$WORKSPACE_TIMEZONE" >/dev/null && say "time zone $WORKSPACE_TIMEZONE for $u"; }
  done
fi
docker compose exec -T -u www-data -e MP="$STALWART_MASTER_PASSWORD" -e MU="$MU" -e MH="$MAIL_HOST" -e DOMAINS="$DOMAINS" -e QUIET="$QUIET" \
  nextcloud php -d memory_limit=512M -r '
require "/var/www/html/lib/base.php";
use OCA\Mail\Service\Provisioning\Manager;
$c = \OC::$server; $m = $c->get(Manager::class); $say = fn($s) => getenv("QUIET") === "1" ?: print("mail-sso: $s\n");
$have = []; foreach ($c->get(\OCA\Mail\Db\ProvisioningMapper::class)->getAll() as $p) $have[$p->getProvisioningDomain()] = $p->getId();
foreach (preg_split("/\s+/", trim(getenv("DOMAINS"))) as $d) {
  $cfg = ["provisioningDomain" => $d, "emailTemplate" => "%EMAIL%",
    "imapUser" => "%EMAIL%%" . getenv("MU"), "imapHost" => getenv("MH"), "imapPort" => 993, "imapSslMode" => "ssl",
    "smtpUser" => "%EMAIL%%" . getenv("MU"), "smtpHost" => getenv("MH"), "smtpPort" => 465, "smtpSslMode" => "ssl",
    "masterPasswordEnabled" => true, "masterPassword" => getenv("MP"),
    // ManageSieve (out-of-office replies, filters): STARTTLS on 4190, same master login; Mail uses the IMAP password for it
    "sieveEnabled" => true, "sieveUser" => "%EMAIL%%" . getenv("MU"), "sieveHost" => getenv("MH"), "sievePort" => 4190, "sieveSslMode" => "tls"];
  if (isset($have[$d])) { $m->updateProvisioning($cfg + ["id" => $have[$d]]); } else { $m->newProvisioning($cfg); $say("Mail provisioning for @$d"); }
}
$configs = $m->getConfigs();
$accounts = $c->get(\OCA\Mail\Db\MailAccountMapper::class); $svc = $c->get(\OCA\Mail\Service\AccountService::class);
$c->get(\OCP\IUserManager::class)->callForAllUsers(function ($u) use ($m, $configs, $accounts, $svc, $say) {
  if (!$m->provisionSingleUser($configs, $u)) return;
  $m->updatePassword($u, null, $configs);
  $prov = $accounts->findProvisionedAccount($u);
  $manual = array_filter($svc->findByUserId($u->getUID()), fn($a) => $a->getMailAccount()->getProvisioningId() === null
    && strcasecmp($a->getEmail(), $prov->getEmail()) === 0);
  if (!$manual) return;
  // remove the hand-made duplicate only when the provisioned account really signs in
  $ok = false;
  try { $cl = \OC::$server->get(\OCA\Mail\IMAP\IMAPClientFactory::class)->getClient(new \OCA\Mail\Account($prov)); $cl->login(); $ok = true; $cl->logout(); } catch (\Throwable $e) {}
  foreach ($manual as $a) {
    if ($ok) { $svc->delete($u->getUID(), $a->getId()); $say("removed hand-added duplicate of " . $a->getEmail() . " for " . $u->getUID()); }
    else $say("KEPT hand-added " . $a->getEmail() . " for " . $u->getUID() . " - provisioned account cannot sign in");
  }
});
$say("accounts provisioned");
'
say "done"
