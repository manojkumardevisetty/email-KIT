#!/usr/bin/env bash
# Privacy check: every Mail account in the workspace app must belong to its owner (account email = the user's own email).
# Prints offending rows and exits 1 when any is found; with --fix, detaches them (the mailbox itself is not touched).
# Daily from root's crontab:  15 3 * * * /opt/gh-workspace/scripts/mail-account-audit.sh >> /var/log/gh-mail-audit.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
SQL="select a.id, a.user_id, a.email, coalesce(p.configvalue,'') as owner_email
     from oc_mail_accounts a
     left join oc_preferences p on p.userid = a.user_id and p.appid = 'settings' and p.configkey = 'email'
     where lower(a.email) <> lower(coalesce(p.configvalue, ''));"
ROWS=$(docker compose exec -T postgres psql -U nextcloud -d nextcloud -At -F '|' -c "$SQL")
if [ -z "$ROWS" ]; then echo "$(date -Is) mail accounts OK"; exit 0; fi
echo "$(date -Is) MAIL ACCOUNTS NOT OWNED BY THEIR USER (id|user|attached mailbox|user's email):"
echo "$ROWS"
if [ "${1:-}" = "--fix" ]; then
  while IFS='|' read -r id user email owner; do
    docker compose exec -T -u www-data nextcloud php occ mail:account:delete "$id" && echo "detached $email from $user"
  done <<< "$ROWS"
  exit 0
fi
exit 1
