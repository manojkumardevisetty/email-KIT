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

## Live updates, alerts and speed (2026-12-17)
- **Live push:** WebSocket `/api/live` (portal/live.js). Web uses the cookie session (same-origin only); phone uses `Authorization: Bearer` only (never a token in the URL). Max 20 connections per person. Events: `mail`, `chat`, `changed`, `alertmail`, `tabmail`, `wa`.
- **New-mail alerts:** held until the inbox sorter has run (`/imports/sorter/now|ran/<sha1(email)>`), then fire once. "New" = id above the highest seen and received in the last hour; within 30 s of the person's own move only mail from the last 2 min counts (no re-alerts).
- **Per-tab alerts/summaries:** Settings → Mail → Inbox tabs (`prefs.alertTabs`, `prefs.summaryTabs`). Primary always on.
- **AI summaries:** written ahead for new Primary mail; `summaryOnce()` stops duplicate AI calls when the email is opened while one is in progress.
- **Moved mail:** if the sorter moved an email (new id), opening it finds the new copy instead of "Email not found".
- **Speed:** `[slow]` lines in the portal log list slow endpoints; the email assistant summary is the slow one (AI).

## Mail actions (2026-12-17)
- Bulk select on web (Rows/List/Bento) and phone: select all, read/unread, star, move, archive, spam/not spam, delete. Dropdown under the tick box.
- Delete and move wait up to 25 s for the mail server. On timeout the server checks: only "not found" (404) or "now in Deleted" count as deleted; anything else shows "Could not delete". Folder counts recount in the background.

## Error handling (2026-12-17)
- Web `api()`: 30 s timeout, one retry for GETs on network/502/503/504, friendly messages (413/429/5xx), offline bar ("Back online"), toast for unhandled errors, image fallback (`img.imgfail`). Failed mark-read reverts. Offline send retries when back online (tab open).
- Phone: errors shown for star/unread/sign-out/booking; crash reports to the server (`lib/errors.ts`, skips 401 and offline); offline bar and queued outbox (`lib/net.ts`).
- Server: last-resort handler logs `[server-error]`. `uncaughtException` logs `[uncaught]` then exits (1); Docker `restart: unless-stopped` brings it back clean.

## Admin security (2026-12-17)
- Security dashboard: sign-ins by country (geoip-country, offline), 2-step coverage, unusual sign-in alerts by email every 10 min (internal `--` addresses excluded). Activity CSV export (`/api/admin/audit.csv`). Admin sections follow `#hash`.

## Arabic (2026-12-17)
- Per-person language (English / العربية), saved on the server (`prefs.lang`) and used on all devices. Web: runtime translator (`theme.js` + `ar.js`), RTL layout, Arabic dates. Phone: `i18n.ts` / `ar.ts`. AI briefing and answers in Arabic for Arabic users.

## WhatsApp (2026-12-17, built, not live yet)
- Company admin pastes Meta keys (Phone number ID, access token, app secret) in Company admin → WhatsApp; checked with Meta on save. Webhook `/wa/hook/<slug>` (signature-checked). Inbox on web (`/whatsapp`) and phone; 24 h reply window, templates outside it; media through the server.
- Needs a Meta Business account + verified developer app first (not created yet).

## Design rules
- Dark mode is true black (never navy). No blur/frosted glass. No gradient buttons or cards: flat solid colours. Meet uses a plain background.

## Phone app branches
- `main` = 1.2.7 (native changes: Live Activities, widgets, deep links). Build with the Expo agent: iOS `eas build --platform ios --profile production --auto-submit`; Android (Cloverwright only) `eas build --platform android --profile cloverwright` then `eas submit --platform android --profile cloverwright --latest`.
- `app-1.2.6` = over-the-air fixes for phones still on 1.2.6 (cherry-pick from main, typecheck, push; publishes automatically).
- Never say where Workspace is hosted (no UAE, USA or Canada claims) on the sign-in page, website, store listings or emails. Say 'private servers we run ourselves' / 'support in Dubai' instead.
- Aliases: company admins add/remove extra addresses for a person in Company admin → Users and mailboxes → ⋯ → Aliases (POST /api/admin/users/:email/aliases). People can't create their own. Checks: company domains only, not used by anyone else, max 30.
