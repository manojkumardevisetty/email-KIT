# GlobalHostia Workspace (email-KIT) — handoff notes

Updated **16 December 2026**. Notes for developers and AI agents. No secrets here: they live in `/opt/gh-workspace/.env` (chmod 600) and the owner's password manager.

## Server
- Production: OVH VPS `vps-30f04c06`, 51.222.156.43, repo cloned at `/opt/gh-workspace`. Rebuilt from scratch on 10 Dec 2026 after an intrusion on the old server (15.235.227.117 — do not switch it off without the owner).
- Deploy: `git pull` on the server, then `sudo docker compose up -d --build --no-deps <service>`.
- Never put GitHub credentials (gh auth / tokens) on the server. Never paste passwords or keys into chat.
- Mail-server admin is the dedicated account `mailadmin@globalhostia.com` (`STALWART_ADMIN_USER`), roles User + Tenant Administrator + System Administrator. The portal must never delete it or `mailmaster@`, nor the company holding a super-admin.
- Submission ports: 587 (STARTTLS), 465 (TLS), and 2525 as an extra door for hosts that block 465/587. Login required on all.
- `relay` service: fixed outbound IP for Vercel → WHMCS / DirectAdmin, so those APIs can be locked to 51.222.156.43.

## Security monitoring (`scripts/security/`)
- `gh-watch` runs every 5 min (systemd timer), emails alerts, and auto-bans an IP after 5 failed SSH or Keycloak logins in 10 min.
- Bans go to DOCKER-USER, ufw and `/etc/gh-blocklist`; `gh-blocklist.service` re-applies them at boot. A "security files changed: /etc/ufw/user.rules" alert right after a ban is the ban itself.
- Never auto-ban 86.98.0.0/16 (owner's Etisalat network).
- Repeat offender: DMZHOST / TECHOFF (92.118.39.0/24, 195.178.110.0/24, abuse dmzhostabuse@gmail.com). Abuse reports sent 15–16 Dec 2026; both ranges are blocked in full.

## Meetings and recordings
- Two separate recorders: `kind:"video"` (MP4, Pro plan) and `kind:"notes"` (audio → transcript, AI summary, email; Business and Pro). Both OFF by default, also for instant meetings; the host chooses.
- Calendar links can carry `?rec=1`, `?notes=1`.
- Recordings live in GlobalHostia Object Storage (`REC_S3_*` settings), not the server disk, and are deleted after **7 days** (`RECORDING_KEEP_DAYS=7`). The UI shows "Deleted on <date>".
- Meetings stay inside Workspace (meet.globalhostia.com); there is no separate meeting site.
- The transcriber sends mail to `${MAIL_HOST}` (mx.globalhostia.com), not `stalwart`, so TLS verification passes.

## Plans (feature gates)
- Mail: email, calendar, contacts.
- Business: + chat, files, meetings, AI meeting notes, AI email summaries, writing help. **No call recording.**
- Pro: + video recording, client logo on sign-in, more storage.

## AI connector (globalhostia.com MCP)
- Users can link several Workspace mailboxes (`ws_mailboxes`, `ws_mailbox_link`, `ws_mailbox_unlink`); mail tools take an optional `mailbox` ("all" for a combined list). Unlinking revokes the linked Keycloak offline session.
- Company mailboxes info@, sales@, support@ globalhostia.com are on Workspace and linked to the connector.

## Design direction (in progress)
- New Workspace UI is being designed as a desktop-style shell (IceWarp Epos inspired): app rail, floating windows, taskbar, AI everywhere. Prototype: the "GlobalHostia Workspace 2.0" Design artifact (sign-in → Mail, Chat, Meet, Calendar, People, Drive, Tasks, Admin). Owner rejected generic/"AI-looking" designs; wants enterprise, professional, with real motion.

## Workflows
- **Deploy:** push to `main` → on the server `cd /opt/gh-workspace && git pull && sudo docker compose up -d --build --no-deps <service>`. Hand server work to the deployment assistant as exact commands, `.env` variable names (never values) and test steps.
- **Security alert:** auto-ban handles brute force. For a repeat hosting network, send an abuse notice from info@globalhostia.com to its abuse contact (skip residential ISPs) and add its range: `sudo iptables -I DOCKER-USER -s <cidr> -j DROP; echo <cidr> | sudo tee -a /etc/gh-blocklist`.
- **After meaningful work:** update this file, the website `docs/HANDOFF.md` §0, the app `AGENTS.md`, and the claude.ai project doc `claude/handoff-<date>.md`.

## Issues & fixes log
- Notes emails failed (cert for `stalwart`) → transcriber `SMTP_HOST=${MAIL_HOST}`.
- Meet crash-loop → `meet/Dockerfile` must copy `recstore.js`.
- Low-quality recordings → recorder uses the high simulcast layer, 1080p30 ~4.5 Mbps.
- Sender name showed the address → user_oidc bearer provisioning syncs display names.
- WHMCS mail blocked by hosting firewall → provider allow-listed the WHMCS user; port 2525 added.
- DMZHOST/TECHOFF ranges 92.118.39.0/24 and 195.178.110.0/24 blocked in full (DOCKER-USER + /etc/gh-blocklist), 15–16 Dec 2026.

## Meetings: TURN over TLS on 443 (2026-12-16)
- Caddy is built with the layer4 module (`caddy-build/Dockerfile`). Port 443 sends `turn.<domain>` connections to LiveKit's TURN (plain, `turn.external_tls`) on 5349 after ending TLS with Caddy's certificate; all other 443 traffic is normal HTTPS.
- Needs the DNS record `turn.<domain> A <server IP>` and `scripts/firewall.sh` (adds Caddy -> 5349).
- Meet web: Settings has "Camera quality" (720p default, 1080p opt-in ~4.5 Mbps) and Noise cancellation "Music mode" (stereo Opus 128 kbps, no noise suppression or auto gain).

## iPad and Mac (2026-12-16)
- The iOS app shows the full web workspace on iPad and Mac (`WebWorkspace.tsx`). It trades its device sign-in for a one-time link (`POST /api/m/web` -> `/m/web?c=…`, 60 s). The web session renews from that device sign-in and ends when the device is signed out.
