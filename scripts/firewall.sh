#!/usr/bin/env bash
# Opens only what the suite needs. SSH stays open - check your SSH port first.
set -euo pipefail
SSH_PORT="${SSH_PORT:-22}"
ufw default deny incoming
ufw default allow outgoing
ufw allow "${SSH_PORT}/tcp"
ufw allow 80/tcp; ufw allow 443/tcp; ufw allow 443/udp          # web (HTTP/3)
ufw allow 25/tcp; ufw allow 465/tcp; ufw allow 587/tcp           # mail in + client sending
ufw allow 2525/tcp                                               # submission alt port (hosts that block 465/587 outbound)
ufw allow 993/tcp; ufw allow 4190/tcp                            # IMAP, mail filters
ufw allow 7881/tcp; ufw allow 3478/udp                           # meetings: TCP fallback + TURN
ufw allow 50000:50200/udp                                        # meetings: media
ufw allow 30000:40000/udp comment 'LiveKit TURN relay'            # meetings: TURN relay range
ufw allow from 172.16.0.0/12 to 172.17.0.1 port 7880 proto tcp comment 'Caddy -> LiveKit signalling'   # only Docker networks reach LiveKit's API
ufw allow from 172.16.0.0/12 to 172.17.0.1 port 5349 proto tcp comment 'Caddy -> LiveKit TURN (TLS ends in Caddy on 443)'
ufw --force enable
ufw status verbose
