#!/usr/bin/env bash
# Lets the workspace send its own email: calendar invitations (with Accept / Decline and an .ics that Google,
# Outlook and Apple add to their calendars), event reminders, share notifications and password resets.
# Uses a sender mailbox on your own mail server (default noreply@BASE_DOMAIN). Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
: "${WORKSPACE_SMTP_USER:=noreply@${BASE_DOMAIN}}"
[ -n "${WORKSPACE_SMTP_PASSWORD:-}" ] || { echo "Create the mailbox ${WORKSPACE_SMTP_USER} in the mail admin, then put its password in .env as WORKSPACE_SMTP_PASSWORD=... and run this again."; exit 1; }
OCC="docker compose exec -T -u www-data nextcloud php occ"
$OCC config:system:set mail_smtpmode --value=smtp
$OCC config:system:set mail_smtphost --value=stalwart
$OCC config:system:set mail_smtpport --value=587 --type=integer
$OCC config:system:set mail_smtpsecure --value=''
$OCC config:system:set mail_smtpauth --value=true --type=boolean
$OCC config:system:set mail_smtpname --value="$WORKSPACE_SMTP_USER"
$OCC config:system:set mail_smtppassword --value="$WORKSPACE_SMTP_PASSWORD"
$OCC config:system:set mail_from_address --value="${WORKSPACE_SMTP_USER%@*}"
$OCC config:system:set mail_domain --value="${WORKSPACE_SMTP_USER#*@}"
$OCC config:system:set mail_smtpstreamoptions ssl allow_self_signed --value=true --type=boolean   # internal hop to the mail server
$OCC config:system:set mail_smtpstreamoptions ssl verify_peer_name --value=false --type=boolean
# calendar: send invitations by email, send reminder emails, push reminders to phones and the browser
$OCC config:app:set dav sendInvitations --value=yes
$OCC config:app:set dav sendEventReminders --value=yes
$OCC config:app:set dav sendEventRemindersPush --value=yes
$OCC config:app:set dav sendEventRemindersToSharedUsers --value=yes
echo "Workspace email is on: invites and reminders now send from ${WORKSPACE_SMTP_USER}."
