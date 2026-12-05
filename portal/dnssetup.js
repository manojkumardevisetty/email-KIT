// "Connect your domain": everything a company needs to move its email to GlobalHostia Workspace when the domain is
// registered elsewhere (GoDaddy, Cloudflare, Namecheap, …) without losing mail: the exact records, a live check of
// each one, who hosts the DNS today (with steps and a direct link for that provider), who handles their email today,
// and a safe switch-over plan. Pure helpers are exported for tests.
import { Resolver, resolveMx, resolveNs, resolveTxt, resolveCname, resolveSrv, resolve4, resolve6 } from 'node:dns/promises';

const env = process.env;
const BASE = env.BASE_DOMAIN || 'globalhostia.com';
export const MAIL_HOST = () => String(env.MAIL_HOST || `mx.${BASE}`).toLowerCase();
const txt = async (n) => (await resolveTxt(n).catch(() => [])).map((r) => r.join(''));
const norm = (s) => String(s || '').toLowerCase().replace(/\.$/, '');

// ---------- who hosts the DNS (from the name servers) ----------
export const PROVIDERS = [
  { id: 'godaddy', name: 'GoDaddy', ns: /domaincontrol\.com$/, url: (d) => `https://dcc.godaddy.com/control/portfolio/${d}/settings?tab=dns`,
    steps: ['Sign in at godaddy.com and open My Products → Domains.', 'Next to your domain choose DNS (Manage DNS).', 'Use Add New Record for each record below. In Name, use the "Host" value (@ means the domain itself).',
      'In the MX section, delete the old MX records (for example GoDaddy email: mailstore1.secureserver.net / smtp.secureserver.net) only at the switch-over step.', 'If GoDaddy shows "Email forwarding" or a GoDaddy email plan on this domain, turn it off at the switch-over step, otherwise it adds its MX records back.'] },
  { id: 'cloudflare', name: 'Cloudflare', ns: /ns\.cloudflare\.com$/, url: () => 'https://dash.cloudflare.com/?to=/:account/:zone/dns/records',
    steps: ['Sign in at dash.cloudflare.com and pick your domain.', 'Open DNS → Records and use Add record for each record below.', 'For the CNAME records set Proxy status to "DNS only" (grey cloud): mail does not work through the orange cloud.', 'At the switch-over step, delete the old MX records.'] },
  { id: 'namecheap', name: 'Namecheap', ns: /registrar-servers\.com$/, url: (d) => `https://ap.www.namecheap.com/domains/domaincontrolpanel/${d}/advancedns`,
    steps: ['Sign in at namecheap.com → Domain List → Manage next to your domain.', 'Open Advanced DNS. Under MAIL SETTINGS choose "Custom MX" (at the switch-over step).', 'Add each record below with Add New Record. Host @ means the domain itself.'] },
  { id: 'hostinger', name: 'Hostinger', ns: /(dns-parking\.com|hostinger\.\w+)$/, url: (d) => `https://hpanel.hostinger.com/domain/${d}/dns`,
    steps: ['Sign in to hPanel → Domains → your domain → DNS / Nameservers.', 'Add each record below in "Manage DNS records".', 'At the switch-over step delete the old MX records (Hostinger email uses mx1/mx2.hostinger.com).'] },
  { id: 'squarespace', name: 'Squarespace Domains (formerly Google Domains)', ns: /(googledomains\.com|squarespacedns\.com)$/, url: (d) => `https://account.squarespace.com/domains/managed/${d}/dns/dns-settings`,
    steps: ['Sign in at account.squarespace.com → Domains → your domain → DNS → DNS Settings.', 'Under Custom records add each record below.', 'If a Google Workspace preset is listed, remove it at the switch-over step.'] },
  { id: 'route53', name: 'Amazon Route 53', ns: /awsdns-\d+\.(com|net|org|co\.uk)$/, url: () => 'https://console.aws.amazon.com/route53/v2/hostedzones',
    steps: ['Open Route 53 → Hosted zones → your domain → Create record.', 'Route 53 wants the full name (the "Full name" column below) and, for MX, the value "10 mx-host." in one field.'] },
  { id: 'azure', name: 'Microsoft Azure DNS', ns: /azure-dns\.(com|net|org|info)$/, url: () => 'https://portal.azure.com/#browse/Microsoft.Network%2FdnsZones',
    steps: ['Open the DNS zone for your domain in the Azure portal → Recordsets → Add.'] },
  { id: 'wix', name: 'Wix', ns: /wixdns\.net$/, url: () => 'https://manage.wix.com/account/domains',
    steps: ['Open Domains → ⋯ next to your domain → Manage DNS records.', 'Add each record; for MX use Edit MX Records → "Other" provider.'] },
  { id: 'ovh', name: 'OVHcloud', ns: /ovh\.(net|com|ca)$/, url: () => 'https://www.ovh.com/manager/#/web/domain',
    steps: ['OVHcloud Control Panel → Web Cloud → Domain names → your domain → DNS zone → Add an entry.'] },
  { id: 'globalhostia', name: 'GlobalHostia', ns: new RegExp(`${BASE.replace('.', '\\.')}$`), url: () => 'https://my.globalhostia.com/clientarea.php?action=domains',
    steps: ['Your DNS is with GlobalHostia, so it is one click: sign in at globalhostia.com, open Domains (or Services → your hosting) → DNS → Quick setups → GlobalHostia Workspace.', 'In the preview keep the old MX record and the SPF update ticked, tick the confirmation box and press Apply changes.', 'Come back here and press Check again: every record turns OK within a few minutes.'] },
];
export function providerOf(ns) {
  const list = (ns || []).map(norm);
  return PROVIDERS.find((p) => list.some((n) => p.ns.test(n))) || null;
}

// ---------- who handles their email today (from MX) ----------
const MAILERS = [
  [/(^|\.)google\.com$|googlemail\.com$/, 'Google Workspace (Gmail)'], [/mail\.protection\.outlook\.com$/, 'Microsoft 365 (Outlook)'],
  [/secureserver\.net$/, 'GoDaddy email'], [/zoho\.(com|eu|in)$/, 'Zoho Mail'], [/titan\.email$/, 'Titan email'], [/hostinger\.com$/, 'Hostinger email'],
  [/emailsrvr\.com$/, 'Rackspace email'], [/registrar-servers\.com$|privateemail\.com$/, 'Namecheap email'], [/yandex\.(net|ru)$/, 'Yandex mail'],
];
export function mailerOf(mx, mailHost = MAIL_HOST()) {
  const hosts = (mx || []).map((m) => norm(m.exchange));
  if (!hosts.length) return { id: 'none', name: 'No email yet' };
  if (hosts.every((h) => h === mailHost)) return { id: 'us', name: 'GlobalHostia Workspace' };
  const hit = MAILERS.find(([re]) => hosts.some((h) => re.test(h)));
  return { id: hosts.includes(mailHost) ? 'mixed' : 'other', name: hit ? hit[1] : hosts[0] };
}

// ---------- the records ----------
/** The records the domain needs. `host` is what most panels want (@ = the domain itself); `name` is the full name. */
export function recordsFor(domain, dkim, mailHost = MAIL_HOST(), zone = domain) {
  const rel = (n) => (n === zone ? '@' : n.endsWith(`.${zone}`) ? n.slice(0, -zone.length - 1) : n);
  const R = (type, name, value, extra = {}) => ({ type, name, host: rel(name), value, ttl: 3600, ...extra });
  return [
    R('MX', domain, mailHost, { priority: 10, required: true, key: 'mx', why: 'Delivers your email to GlobalHostia Workspace.', switch: true }),
    R('TXT', domain, `v=spf1 a:${mailHost} mx ~all`, { required: true, key: 'spf', why: 'Says GlobalHostia may send email for your domain (SPF). If you already have a "v=spf1" record, edit it instead of adding a second one.' }),
    ...dkim.map((k) => R('TXT', k.name, k.value, { required: true, key: 'dkim', why: 'Signs your email so inboxes trust it (DKIM).' })),
    R('TXT', `_dmarc.${domain}`, `v=DMARC1; p=none; rua=mailto:postmaster@${domain}; fo=1`, { required: true, key: 'dmarc', why: 'Protects your domain from fake senders (DMARC). Start with p=none; after 2–4 weeks change to p=quarantine.' }),
    R('CNAME', `autoconfig.${domain}`, mailHost, { key: 'autoconfig', why: 'Phones and Thunderbird set up email by themselves.' }),
    R('CNAME', `autodiscover.${domain}`, mailHost, { key: 'autodiscover', why: 'Outlook sets up email by itself.' }),
    R('SRV', `_imaps._tcp.${domain}`, `0 1 993 ${mailHost}`, { key: 'srv-imap', why: 'Helps email apps find the server (IMAP).', priority: 0 }),
    R('SRV', `_submissions._tcp.${domain}`, `0 1 465 ${mailHost}`, { key: 'srv-smtp', why: 'Helps email apps find the server (sending).', priority: 0 }),
  ];
}

/** The DNS zone that holds this domain: the domain itself, or the nearest parent with name servers (for subdomains). */
export async function zoneOf(domain, lookup = (n) => resolveNs(n)) {
  const parts = domain.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    const z = parts.slice(i).join('.');
    const ns = await lookup(z).catch(() => []);
    if (ns.length) return { zone: z, ns };
  }
  return { zone: domain, ns: [] };
}
/** Does this SPF record let the mail server send for the domain? */
export function spfAllows(spf, { mailHost, mxOurs, ips = [], base = BASE }) {
  const t = ` ${String(spf || '').toLowerCase()} `;
  if (!/^ v=spf1 /.test(t)) return false;
  if (t.includes(` a:${mailHost} `) || t.includes(` +a:${mailHost} `) || t.includes(`include:${base} `) || t.includes(`include:_spf.${base} `)) return true;
  if (mxOurs && /\s\+?mx(\s|\/)/.test(t)) return true;
  return ips.some((ip) => t.includes(` ip4:${ip} `) || t.includes(` ip4:${ip}/`) || t.includes(` ip6:${ip} `) || t.includes(` ip6:${ip}/`));
}

/** Check each record against live DNS. */
// Ask the domain's own name servers: a record just changed shows at once, not after resolver caches expire (up to the
// old TTL, often an hour). Falls back to the normal resolver when they cannot be reached.
const PUB = { resolveMx, resolveTxt, resolveCname, resolveSrv };
async function authResolver(ns) {
  try {
    const ips = (await Promise.all(ns.slice(0, 3).map((n) => resolve4(n).catch(() => [])))).flat().slice(0, 4);
    if (!ips.length) return null;
    const r = new Resolver({ timeout: 2500, tries: 1 }); r.setServers(ips);
    return r;
  } catch { return null; }
}
/** The domain's MX records as its own name servers answer now. */
export async function liveMx(domain) {
  const A = await authResolver((await zoneOf(domain)).ns);
  if (A) try { return await A.resolveMx(domain); } catch {}
  return resolveMx(domain).catch(() => []);
}
export async function checkDomain(domain, dkim) {
  const mailHost = MAIL_HOST();
  const { zone, ns } = await zoneOf(domain);
  const A = await authResolver(ns);
  const q = async (fn, name) => { if (A) { try { return await A[fn](name); } catch (e) { if (e.code === 'ENODATA' || e.code === 'ENOTFOUND') return []; } }
    return PUB[fn](name).catch(() => []); };
  const txt = async (n) => (await q('resolveTxt', n)).map((r) => r.join(''));
  const resolveCname = (n) => q('resolveCname', n), resolveSrv = (n) => q('resolveSrv', n);
  const [mx, rootTxt, ip4, ip6] = await Promise.all([q('resolveMx', domain), txt(domain),
    resolve4(mailHost).catch(() => []), resolve6(mailHost).catch(() => [])]);
  const recs = recordsFor(domain, dkim, mailHost, zone);
  const mxOurs = mx.some((m) => norm(m.exchange) === mailHost);
  const spfs = rootTxt.filter((t) => /^v=spf1/i.test(t));
  for (const r of recs) {
    let found = '', ok = false, note = '';
    if (r.key === 'mx') {
      found = mx.map((m) => `${m.priority} ${norm(m.exchange)}`).join(', ');
      ok = mx.length > 0 && mx.every((m) => norm(m.exchange) === mailHost);
      if (!ok && mx.some((m) => norm(m.exchange) === mailHost)) note = 'Remove the other MX records so all email comes here.';
    } else if (r.key === 'spf') {
      found = spfs.join(' | ');
      ok = spfs.length === 1 && spfAllows(spfs[0], { mailHost, mxOurs, ips: [...ip4, ...ip6] });
      if (spfs.length > 1) note = 'There are several SPF records; merge them into one.';
      else if (spfs.length === 1 && !ok) note = `Add a:${mailHost} to your existing SPF record (before ~all or -all).`;
    } else if (r.key === 'dkim') {
      const got = (await txt(r.name)).join(''); found = got ? `${got.slice(0, 40)}…` : '';
      ok = !!got && got.replace(/\s/g, '').includes(String(r.value).replace(/\s/g, '').slice(-40));
    } else if (r.key === 'dmarc') {
      const got = (await txt(r.name)).find((t) => /^v=DMARC1/i.test(t)) || ''; found = got; ok = !!got;
    } else if (r.type === 'CNAME') {
      const got = await resolveCname(r.name).catch(() => []); found = got.map(norm).join(', '); ok = got.some((c) => norm(c) === mailHost);
    } else if (r.type === 'SRV') {
      const got = await resolveSrv(r.name).catch(() => []); found = got.map((s) => `${s.priority} ${s.weight} ${s.port} ${norm(s.name)}`).join(', '); ok = got.some((s) => norm(s.name) === mailHost);
    }
    Object.assign(r, { ok, found, note });
  }
  const provider = providerOf(ns), mailer = mailerOf(mx, mailHost);
  const required = recs.filter((r) => r.required);
  return {
    domain, zone, ns: ns.map(norm),
    provider: provider ? { id: provider.id, name: provider.name, url: provider.url(zone), steps: provider.steps } : { id: 'other', name: ns[0] ? norm(ns[0]) : 'unknown', url: '', steps: ['Sign in where your domain is registered (or where its DNS is hosted) and open the DNS settings or "DNS zone".', 'Add each record below. Host @ means the domain itself.'] },
    mailer, records: recs,
    ready: required.filter((r) => !r.switch).every((r) => r.ok), live: required.every((r) => r.ok),
  };
}

/** The safe order of work, so no email is lost while moving. */
export function plan(c) {
  if (c.mailer.id === 'us') return [
    { t: 'Email already runs on GlobalHostia Workspace', d: 'Your MX record points here, so email for this domain already arrives in Workspace. Nothing to switch.', done: true },
    { t: 'Finish the trust records', d: 'Make sure SPF, DKIM and DMARC below show OK so your email lands in inboxes, not spam.', done: c.ready },
    { t: 'Optional: automatic app setup', d: 'Add the recommended autoconfig and autodiscover records so Outlook, Apple Mail and phones set themselves up.' },
    { t: 'Set up phones and computers', d: `Install the GlobalHostia Workspace app (iPhone, iPad, Android) and sign in with the work email. Outlook, Apple Mail and other apps: server ${MAIL_HOST()}, IMAP port 993 (SSL), SMTP port 465 (SSL), user name = the full email address.` },
  ];
  const from = c.mailer.id === 'other' || c.mailer.id === 'mixed' ? c.mailer.name : c.mailer.id === 'none' ? '' : c.mailer.name;
  return [
    { t: 'Create the mailboxes first', d: 'In Users, add a mailbox for every address people use today (and shared addresses like info@ or sales@ in Groups). Nothing changes for senders yet.' },
    { t: 'Add the records that do not move mail', d: 'Add SPF, DKIM, DMARC and the autoconfig records below. They are safe to add now; your current email keeps working.', done: c.ready },
    { t: 'Switch the MX record', d: `${from ? `Delete the MX records of ${from} and ` : ''}add the GlobalHostia MX record. New email starts arriving here within minutes to a few hours (most providers: under 1 hour).`, done: c.live },
    { t: 'Keep the old email service for 7 days', d: `${from ? `Do not cancel ${from} yet: ` : ''}some senders keep the old address cached for up to 48 hours. Check the old inbox now and then during this week.` },
    { t: 'Bring your old emails across', d: 'Open a support ticket with the old mailbox addresses and we copy existing emails, folders and contacts into Workspace, or import them yourself in Mail on the web.' },
    { t: 'Set up phones and computers', d: `Install the GlobalHostia Workspace app (iPhone, iPad, Android) and sign in with the work email. Outlook, Apple Mail and other apps: server ${MAIL_HOST()}, IMAP port 993 (SSL), SMTP port 465 (SSL), user name = the full email address.` },
  ];
}

/** Plain-text instructions to send to the person who manages the domain. */
export function instructions(c, company) {
  const lines = [`Email setup for ${c.domain} — ${company}`, '', `The DNS for ${c.domain} is managed at: ${c.provider.name}${c.provider.url ? ` (${c.provider.url})` : ''}${c.zone && c.zone !== c.domain ? ` — add the records in the ${c.zone} zone` : ''}`, `Email today: ${c.mailer.name}`, '', 'Steps:'];
  plan(c).forEach((s, i) => lines.push(`${i + 1}. ${s.t}: ${s.d}`));
  lines.push('', `How to add records at ${c.provider.name}:`); c.provider.steps.forEach((s) => lines.push(`- ${s}`));
  lines.push('', 'Records (TTL 3600 / 1 hour):');
  for (const r of c.records) lines.push(`- ${r.type.padEnd(5)} Host: ${r.host}  Value: ${r.value}${r.priority != null && r.type === 'MX' ? `  Priority: ${r.priority}` : ''}${r.required ? '' : '  (recommended)'}${r.switch ? '  ← add at the switch-over step' : ''}`);
  lines.push('', 'Questions: support@globalhostia.com');
  return lines.join('\n');
}
