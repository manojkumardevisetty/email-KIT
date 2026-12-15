#!/usr/bin/env bash
# Install the GlobalHostia security watcher: alerts by email every 5 minutes, auto-bans IPs with
# 5+ failed SSH/Keycloak logins in 10 minutes, keeps bans after reboot. Run as root from this folder.
set -euo pipefail
cd "$(dirname "$0")"
install -m 755 gh-watch gh-alert gh-blocklist /usr/local/sbin/
install -m 644 gh-watch.service gh-watch.timer gh-blocklist.service /etc/systemd/system/
[ -f /etc/gh-watch.conf ] || { install -m 600 gh-watch.conf.example /etc/gh-watch.conf; echo "Edit /etc/gh-watch.conf (ALERT_TO, KNOWN_SSH_IPS)"; }
[ -f /etc/gh-blocklist ] || install -m 600 gh-blocklist.example /etc/gh-blocklist
systemctl daemon-reload
systemctl enable --now gh-blocklist.service gh-watch.timer
echo "gh-watch installed: sudo systemctl list-timers gh-watch.timer ; sudo journalctl -t gh-watch"
