#!/usr/bin/env bash
# White-label the workspace app as GlobalHostia Workspace: name, colours, logo, footer, and no third-party links.
# Run again any time after changing branding/ or BRAND_* in .env.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
OCC="docker compose exec -T -u www-data nextcloud php occ"
$OCC theming:config name "$BRAND_NAME"
$OCC theming:config slogan "Mail, meetings and files for your business"
$OCC theming:config url "https://${BASE_DOMAIN}"
$OCC theming:config privacyUrl "https://${BASE_DOMAIN}/privacy"
$OCC theming:config imprintUrl "https://${BASE_DOMAIN}/terms"
$OCC theming:config color "${BRAND_COLOR:-#c5386f}"
$OCC theming:config logo /branding/logo.svg
$OCC theming:config logoheader /branding/logo.svg
$OCC theming:config favicon /branding/logo.svg
[ -f branding/background.jpg ] && $OCC theming:config background /branding/background.jpg || $OCC theming:config background backgroundColor
$OCC config:app:set theming disable-user-theming --value=false --type=boolean   # users may pick Dark in Settings > Appearance; light is the default
# business accounts: no public profile pages, no automation editor
$OCC config:system:set profile.enabled --value=false --type=boolean
$OCC app:disable workflowengine >/dev/null 2>&1 || true
# Remove remaining upstream wording and links, enterprise typography
$OCC config:app:set theming_customcss customcss --value="$(cat branding/workspace.css)"
$OCC config:app:set theming_customcss cachebuster --value="$(date +%s)"
$OCC maintenance:theme:update >/dev/null 2>&1 || true
# Branded layout for every email (invitations, reminders, shares): small app + mail_template_class
docker compose exec -T nextcloud sh -c 'rm -rf /var/www/html/custom_apps/ghmail && cp -r /branding/ghmail /var/www/html/custom_apps/ghmail && chown -R www-data:www-data /var/www/html/custom_apps/ghmail'
$OCC app:enable ghmail >/dev/null
$OCC config:system:set mail_template_class --value='\OCA\GhMail\EMailTemplate'
echo "Branding applied: $BRAND_NAME"
