#!/usr/bin/env bash
# Company web addresses (workspace.client.com) on a server where host nginx + certbot serve HTTPS.
# The company admin page confirms the CNAME and leaves a note in the Home app's data; this script gets the
# certificate, adds the nginx site and reloads. Run every minute from root's crontab:
#   * * * * * /opt/gh-workspace/scripts/company-hosts.sh >> /var/log/gh-hosts.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
PORT="${PORTAL_PORT:-3010}"
SITES=/etc/nginx/sites-enabled
for host in $(docker compose exec -T portal sh -c 'ls /data/hosts 2>/dev/null' | tr -d '\r'); do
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
