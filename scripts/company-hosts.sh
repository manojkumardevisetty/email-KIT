#!/usr/bin/env bash
# Company web addresses (workspace.client.com): adds the site to Caddy (the kit's web server), or to host nginx + certbot.
# The company admin page confirms the CNAME and leaves a note in the Home app's data; this script gets the
# certificate, adds the nginx site and reloads. Run every minute from root's crontab:
#   * * * * * /opt/gh-workspace/scripts/company-hosts.sh >> /var/log/gh-hosts.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
PORT="${PORTAL_PORT:-3010}"
SITES=/etc/nginx/sites-enabled
HOSTS=$(docker compose exec -T portal sh -c 'ls /data/hosts 2>/dev/null' | tr -d '\r')
# Caddy in front (the standard kit): a site file per address; Caddy gets and renews the certificate itself
if docker compose ps --services --status running 2>/dev/null | grep -qx caddy; then
  changed=0
  for host in $HOSTS; do
    [[ "$host" =~ ^[a-z0-9.-]+$ ]] || continue
    f="caddy/sites/company-$host.caddy"
    printf '%s\n' "# company web address (Company admin > Your web address)" "$host {" "	encode zstd gzip" "	header Strict-Transport-Security \"max-age=31536000\"" "	reverse_proxy portal:3000" "}" > "$f"
    if docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1; then changed=1; docker compose exec -T portal rm -f "/data/hosts/$host"; echo "$(date -Is) added: https://$host"
    else rm -f "$f"; echo "$(date -Is) caddy config check failed for $host, site removed"; fi
  done
  [ "$changed" = 1 ] && docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 && echo "$(date -Is) caddy reloaded"
  exit 0
fi
for host in $HOSTS; do
  [[ "$host" =~ ^[a-z0-9.-]+$ ]] || continue
  conf="$SITES/gh-company-$host.conf"
  if [ ! -f "/etc/letsencrypt/live/$host/fullchain.pem" ]; then
    certbot certonly --nginx --non-interactive --agree-tos -m "${ACME_EMAIL}" -d "$host" || { echo "$(date -Is) certificate failed for $host (DNS not ready?)"; continue; }
  fi
  cat > "$conf" <<NGINX
server {
  listen 443 ssl http2; server_name $host;
  ssl_certificate /etc/letsencrypt/live/$host/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/$host/privkey.pem;
  client_max_body_size 2g; proxy_request_buffering off; proxy_read_timeout 900s; proxy_send_timeout 900s;
  location / { proxy_pass http://127.0.0.1:$PORT; proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for; proxy_set_header X-Forwarded-Proto https; }
}
server { listen 80; server_name $host; return 301 https://\$host\$request_uri; }
NGINX
  if nginx -t 2>/dev/null; then systemctl reload nginx; docker compose exec -T portal rm -f "/data/hosts/$host"; echo "$(date -Is) live: https://$host";
  else rm -f "$conf"; echo "$(date -Is) nginx test failed for $host, site removed"; fi
done
