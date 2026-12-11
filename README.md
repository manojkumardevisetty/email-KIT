# GlobalHostia Workspace

Business email, calendar, contacts, files, chat and video meetings with recording, transcripts and AI summaries,
under the GlobalHostia brand, on your own server. One company = one tenant. Separate from the mail that comes
with DirectAdmin hosting.

## What runs where

```
 Users (browser · phone · Outlook · Claude/ChatGPT connector)
        │ 443 HTTPS · 25/465/587 SMTP · 993 IMAP · 3478 + 50000-50200/udp + 7881 meetings
 ┌──────▼──────────────────────────────────────────────────────────────┐
 │ Caddy                automatic HTTPS for every sub-domain            │
 ├───────────────┬───────────────┬────────────────┬────────────────────┤
 │ Stalwart      │ Workspace app │ Meet + LiveKit │ Keycloak           │
 │ mail server   │ mail, calendar│ video calls,   │ GlobalHostia login,│
 │ SMTP/IMAP,    │ contacts,     │ screen share,  │ one Organization   │
 │ spam filter,  │ files, chat,  │ recording      │ per client company │
 │ DKIM, groups  │ tasks         │ (Egress)       │                    │
 ├───────────────┴───────────────┴───────┬────────┴────────────────────┤
 │ Transcriber: recording → transcript → AI summary → email attendees  │
 ├─────────────────────────────────────────────────────────────────────┤
 │ PostgreSQL · Valkey · Uptime status · nightly encrypted backups     │
 └──────────────────────┬──────────────────────────────────────────────┘
                        │ files + recordings
               Object storage (S3)  ── keeps the server disk for mail + databases
```

| Address | What it is |
|---|---|
| `workspace.BASE_DOMAIN` | The GlobalHostia Workspace app (Mail opens first) |
| `meet.BASE_DOMAIN` | Meetings |
| `id.BASE_DOMAIN` | Sign-in for everything; `/admin` to manage companies and users (only from IPs listed in `KC_ADMIN_IPS` in `.env`) |
| `MAIL_HOST` (e.g. `mx.globalhostia.com`) | Mail server (SMTP/IMAP host for clients' apps) and mail admin |
| `status.BASE_DOMAIN` | Uptime / status page |
| `campaigns.BASE_DOMAIN` | Marketing (off until the marketing IP exists) |

## Capacity: 4 vCPU / 12 GB

| Part | Memory limit | Handles |
|---|---|---|
| Caddy, PostgreSQL, Valkey, status | ~1.8 GB | – |
| Mail | 1 GB | 1,000+ mailboxes |
| Workspace app (+cron) | 2.75 GB | 150–200 users, 40–60 active at once |
| Sign-in | 1 GB | – |
| Meetings | 1 GB + 0.5 GB | 30–40 people in calls at once |
| Recording | 2 GB | 1 recording at a time |
| Transcriber | 1.5 GB, 2 CPUs | 1 h meeting ≈ 25–40 min, queued after the call |

About **150–200 users** in total, for example 20–30 companies of 5–10 people. Mail stays on the server disk
(plan ≥ 300 GB SSD); files and recordings go to object storage. Above that, move meetings and recording to a
second server first.

### Smaller server (~8 GB RAM)

Add swap (`fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab`),
set `WHISPER_MODEL=base` and `WHISPER_THREADS=1` in `.env`, and set `COMPOSE_FILE=docker-compose.yml:docker-compose.lowmem.yml` in `.env`
so every `docker compose` command uses the smaller limits. About 80–100 users.

## Deploy

```bash
# 0. on the server, as root
git clone <this repo> /opt/gh-workspace && cd /opt/gh-workspace
bash scripts/install-docker.sh
cp .env.example .env && nano .env        # BASE_DOMAIN, PUBLIC_IP, S3_*, TRANSCRIPT_*, SUMMARY_* (secrets are generated)

# 1. DNS: A records for mail, workspace, meet, livekit, id, status (.BASE_DOMAIN) -> PUBLIC_IP
# 2. OVH panel -> IP -> Reverse: PUBLIC_IP -> MAIL_HOST
bash scripts/preflight.sh                # port 25, reverse DNS, blacklists, CPU/RAM - fix every FIX first
bash scripts/firewall.sh
bash scripts/setup.sh                    # starts everything, sets up sign-in and branding
```

### Rebuild after a security incident

On a freshly reinstalled server, with every password and key new (nothing copied from the old server):
`install -m 600 /dev/null /root/rebuild.env` → fill in the settings listed at the top of `scripts/rebuild.sh` → `bash scripts/rebuild.sh`.
It hardens the host (updates, fail2ban, SSH keys only, firewall), writes a new `.env`, installs everything, sets up the mail
server (certificate, domain, new DKIM keys, system mailboxes), sign-in security and nightly backups to a NEW repository, and
writes `/root/REBUILD-REPORT.txt` with the DNS records to publish. Rotate the outside keys too (object storage, AI, the
website's `WORKSPACE_LINK_SECRET`) and never reuse the old `.env`, volumes or DKIM keys.

### After setup.sh

5. **Mail certificate (Stalwart 1.x).** `scripts/rebuild.sh` sets it up: `scripts/stalwart-tls-sync.sh` copies Caddy's certificate for MAIL_HOST to `/etc/gh-stalwart-tls` daily (Stalwart runs as uid 2000 and cannot read Caddy's files) and the mail server reads it from `/etc/stalwart-tls`. It also adds the port 587 listener. The notes below are for Stalwart 0.x.
   5. **Mail certificate.** *(Server that already runs nginx + certbot instead of Caddy: mount `/etc/letsencrypt` read-only into `stalwart` in `docker-compose.override.yml`, use `/etc/letsencrypt/live/<cert-name>/fullchain.pem` and `privkey.pem` below, and add a certbot deploy hook `cd /opt/gh-workspace && docker compose restart stalwart` so renewed certificates are picked up. Keep `docker-compose.override.yml` in `COMPOSE_FILE` when you also use the low-memory file. Proxy the mail host as in `nginx/mail-host.conf.example` (X-Forwarded-For, bot probes answered with 404), and run `bash scripts/stalwart-trust.sh` after `STALWART_ADMIN_PASSWORD` is set — otherwise one bot scan bans the Docker gateway and takes the mail admin down.)*
    Open `https://MAIL_HOST` (admin password: `docker compose logs stalwart | grep -i password`).
   Settings → Server → TLS → Certificates → add `mail`, with
   certificate `%{file:/caddy/caddy/certificates/acme-v02.api.letsencrypt.org-directory/MAIL_HOST/MAIL_HOST.crt}%`
   and key `%{file:/caddy/caddy/certificates/acme-v02.api.letsencrypt.org-directory/MAIL_HOST/MAIL_HOST.key}%`
   (Caddy renews it; Stalwart reloads it). Settings → Server → Hostname: `MAIL_HOST`.
   Also set a daily send limit per account (Settings → SMTP → Outbound → Throttling, e.g. 500/day) so a hacked mailbox cannot spam.
6. **Your own domain first.** Mail admin → Management → Domains → add `BASE_DOMAIN`, copy its DNS records,
   then `scripts/dns-records.sh BASE_DOMAIN` for the full checklist. Create `meetings@BASE_DOMAIN` (put its password in
   `.env` → `TRANSCRIPT_SMTP_PASSWORD`, then `docker compose up -d transcriber`).
7. **First client company.**
   - Sign-in admin (`id.BASE_DOMAIN/admin`, realm *workspace*) → Organizations → *Create* → name + domain → add members.
   - Mail admin → add the client domain (+ tenant and quota with the Enterprise licence) → create mailboxes and group
     addresses (sales@, team@).
   - Workspace → Administration → Groups: a group per company; Team folders: one shared folder per company.
   - Send the client `scripts/dns-records.sh their-domain.com` output.
8. **Warm up the IP.** Weeks 1–2: under 100 emails/day; weeks 3–4: a few hundred; then normal. Register the domain in
   Google Postmaster Tools and Microsoft SNDS. DMARC `p=none` → `quarantine` → `reject` over 4–6 weeks.

Backups: `crontab -e` → `30 2 * * * /opt/gh-workspace/scripts/backup.sh >> /var/log/gh-backup.log 2>&1`

One sign-in (no Nextcloud login page, no "Connect your mailbox"): `bash scripts/mail-sso.sh` after `STALWART_ADMIN_PASSWORD`
and `MAIL_HOST` are set. It sends Nextcloud `/login` straight to Keycloak (admin escape: `/login?direct=1`), creates a Stalwart
master account `mailmaster` (only the "impersonate" permission, password in `.env` as `STALWART_MASTER_PASSWORD`, usable only
from the stack's Docker network), adds a Nextcloud Mail provisioning config per mail domain (login `person@domain%mailmaster`,
IMAP `MAIL_HOST:993` / SMTP `MAIL_HOST:465`, SSL) and installs the `ghmailsso` app that sets the master password on each Mail
request. Hand-added duplicates are removed once the provisioned account signs in. Sending stays limited to the person's own
address. It also applies `WORKSPACE_TIMEZONE` (e.g. `Asia/Dubai`) as everyone's default time zone; calendar events from
the app carry the person's time zone, so invitation and reminder emails show local time, not UTC. New company domains are
picked up by the cron line within 5 minutes: `*/5 * * * * /opt/gh-workspace/scripts/mail-sso.sh --quiet >> /var/log/gh-mail-sso.log 2>&1`

Privacy check (each Mail account belongs to its own user): `15 3 * * * /opt/gh-workspace/scripts/mail-account-audit.sh >> /var/log/gh-mail-audit.log 2>&1` (run with `--fix` to detach wrong ones).

## Meeting recordings in object storage

With `REC_S3_BUCKET` empty, recordings stay in the `recordings` volume exactly as before.
Set the five `REC_S3_*` lines in `.env` to keep them in GlobalHostia Object Storage instead:

- The recorder uploads straight to the bucket as `rec/<room>/<file>.mp4`, with the `.json` details next to it. No video is kept on the server disk.
- The Recordings page and share links play and download through links valid for 15 minutes; the bucket stays private.
- The transcriber reads only the audio through such a link into a temporary file, uploads the transcript, summary and notes next to the video, and deletes the temporary file at once.
- Recordings are deleted after `RECORDING_KEEP_DAYS` (7), together with their transcript, summary and notes. Deleting one on the Recordings page removes all its files immediately.
- Use one access key limited to this bucket. Keys and links are never written to the logs.

Optional safety net: a lifecycle rule on the bucket that expires everything under `rec/` after 8 days, in case the server is off when a recording is due:

```json
{"Rules":[{"ID":"expire-recordings","Status":"Enabled","Filter":{"Prefix":"rec/"},"Expiration":{"Days":8}}]}
```

## Updating

```bash
cd /opt/gh-workspace && git pull
docker compose up -d --build --no-deps meet portal     # only the apps that changed; --no-deps never restarts the others
bash scripts/branding.sh                               # workspace look
docker compose restart keycloak                        # sign-in page look
```
A plain `docker compose up -d` after a pull can recreate other services (for example the workspace) when the compose file changed: run it only in a quiet hour.

## Inbox delivery checklist

- [ ] Outbound port 25 open (preflight)
- [ ] Reverse DNS `PUBLIC_IP → MAIL_HOST`, and `MAIL_HOST → PUBLIC_IP`
- [ ] IP not on Spamhaus / Barracuda / SpamCop / SORBS (preflight)
- [ ] SPF, DKIM (2048-bit), DMARC on every domain; MTA-STS + TLS-RPT
- [ ] Per-user sending limits; no bulk mail from mailboxes (marketing goes through Campaigns on its own IP)
- [ ] IP warmed up; Postmaster Tools + SNDS watched weekly

## Marketing (later, one command)

Never send campaigns from the business-mail IP. When the second IP is ready:
1. Add it to the server, set its reverse DNS to `bulk.BASE_DOMAIN`, put it in `.env` → `MARKETING_IP`.
2. Mail admin → Settings → SMTP → Outbound → route mail from the *campaigns* account through `MARKETING_IP` (source IP).
3. `cp caddy/sites/marketing.caddy.example caddy/sites/marketing.caddy && docker compose --profile marketing up -d`
4. Clients send from a sub-domain (`news.client.com`) with its own SPF/DKIM/DMARC, opt-in lists and one-click unsubscribe.

## Branding

Everything users see is GlobalHostia: the workspace (`scripts/branding.sh`, `branding/`), the sign-in page
(`keycloak/themes/globalhostia`) and Meet (`meet/public`). Replace `branding/logo.svg` (and add `branding/background.jpg`)
and run `bash scripts/branding.sh`. After changing the sign-in theme, run `bash scripts/keycloak-theme.sh`: it clears
Keycloak's gzip copies of the theme files (they survive restarts) and restarts Keycloak.

## Licences

All components are open source (Stalwart AGPL-3.0, workspace app AGPL-3.0, LiveKit Apache-2.0, Keycloak Apache-2.0,
faster-whisper MIT, Caddy Apache-2.0, listmonk AGPL-3.0). Re-branding and configuration are fine; if you change their
source code you must publish those changes. **Stalwart Enterprise** (per mailbox) adds per-company tenants, quotas and
branding inside the mail server: recommended once you sell mail to many companies.

## Roadmap (not in this version yet)

- Mail single sign-on: today users add their mailbox password once in the workspace Mail app.
- Company admin portal in the GlobalHostia account (users, groups, quotas, DNS status) and WHMCS provisioning module.
- Meet sign-in through the GlobalHostia login and per-company meeting rooms.
- Workspace tools in the GlobalHostia Claude/ChatGPT connector (send mail, book meetings).

## Blocking IP addresses

`ufw` rules do not apply to ports published by Docker (80, 443, mail ports). To block an address, add it to the `DOCKER-USER` chain and save it so it survives a reboot:

```
iptables -I DOCKER-USER -s 203.0.113.7 -j DROP
apt install -y iptables-persistent && netfilter-persistent save
```

Or install [ufw-docker](https://github.com/chaifeng/ufw-docker) and use `ufw-docker` rules instead.
