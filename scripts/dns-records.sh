#!/usr/bin/env bash
# Prints the DNS records a domain needs on GlobalHostia Workspace (your own domain or a client's).
# Usage: scripts/dns-records.sh clientdomain.com [dkim-public-key]
#   The DKIM key is shown in the mail admin (Management -> Domains -> <domain> -> DNS records), or let
#   the mail admin's own "DNS records" view give you the full list including DKIM - this script is the checklist.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
D="${1:?usage: dns-records.sh domain.com [dkim-key]}"; DKIM="${2:-<copy from mail admin>}"
M="${MAIL_HOST:-mail.${BASE_DOMAIN}}"
cat <<TXT
Records for ${D}  (TTL 3600)

  ${D}.                    MX     10 ${M}.
  ${D}.                    TXT    "v=spf1 mx a:${M} -all"
  _dmarc.${D}.             TXT    "v=DMARC1; p=none; rua=mailto:dmarc@${BASE_DOMAIN}; fo=1"     (after 2-4 clean weeks: p=quarantine, then p=reject)
  <selector>._domainkey.${D}. TXT  "v=DKIM1; k=rsa; p=${DKIM}"
  autoconfig.${D}.         CNAME  ${M}.        (phones / Thunderbird set themselves up)
  autodiscover.${D}.       CNAME  ${M}.        (Outlook sets itself up)
  _imaps._tcp.${D}.        SRV    0 1 993 ${M}.
  _submissions._tcp.${D}.  SRV    0 1 465 ${M}.
  mta-sts.${D}.            CNAME  ${M}.
  _mta-sts.${D}.           TXT    "v=STSv1; id=$(date +%Y%m%d)01"
  _smtp._tls.${D}.         TXT    "v=TLSRPTv1; rua=mailto:tlsrpt@${BASE_DOMAIN}"

Only for the platform domain ${BASE_DOMAIN} (once):
  ${M}.                    A      ${PUBLIC_IP}     + PTR (reverse DNS) of ${PUBLIC_IP} = ${M}   (set in the OVH panel)
  workspace / meet / livekit / turn / id / status .${BASE_DOMAIN}   A   ${PUBLIC_IP}
TXT
