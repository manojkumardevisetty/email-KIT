// Company admin: each company's own admin manages its users, mailboxes, shared addresses, look, web address and DNS,
// always inside its own domains and plan. GlobalHostia staff (PORTAL_SUPER_ADMINS) manage companies and plans.
// Talks to: sign-in (Keycloak admin API, service account), mail server (Stalwart management API), DNS.
import { randomBytes } from 'node:crypto';
import { resolveMx, resolveTxt, resolveCname, resolve4 } from 'node:dns/promises';
import { writeFile, mkdir, appendFile } from 'node:fs/promises';
import * as Brands from './brands.js';

const env = process.env;
const BASE = env.BASE_DOMAIN;
const KC = `${(env.KC_INTERNAL || 'http://keycloak:8080').replace(/\/$/, '')}`;
const REALM = 'workspace';
const ST = (env.STALWART_INTERNAL || 'http://stalwart:8080').replace(/\/$/, '');
const ST_AUTH = 'Basic ' + Buffer.from(`${env.STALWART_ADMIN_USER || 'admin'}:${env.STALWART_ADMIN_PASSWORD || ''}`).toString('base64');
const APP_HOST = `app.${BASE}`;
const GB = 1024 ** 3;

class Http extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (m) => new Http(400, m), forbid = (m = 'Not allowed') => new Http(403, m);

// ---------- sign-in admin API (service account workspace-admin-api) ----------
let kcTok = { v: '', exp: 0 };
async function kcToken() {
  if (kcTok.exp > Date.now() + 15_000) return kcTok.v;
  const r = await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, { method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: 'workspace-admin-api', client_secret: env.PORTAL_ADMIN_SECRET || '' }) });
  if (!r.ok) throw new Http(503, 'Sign-in admin is not set up (run scripts/portal.sh)');
  const j = await r.json(); kcTok = { v: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return kcTok.v;
}
async function kc(path, { method = 'GET', body } = {}) {
  const r = await fetch(`${KC}/admin/realms/${REALM}${path}`, { method, headers: { Authorization: `Bearer ${await kcToken()}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined });
  if (r.status === 409) throw bad('That user already exists');
  if (!r.ok) throw new Http(502, `Sign-in service: ${r.status}`);
  return r.status === 204 || r.status === 201 ? { location: r.headers.get('location') } : r.json();
}
const kcFind = async (email) => (await kc(`/users?email=${encodeURIComponent(email)}&exact=true&briefRepresentation=false`))[0] || null;

// ---------- mail server API ----------
async function st(path, { method = 'GET', body } = {}) {
  if (!env.STALWART_ADMIN_PASSWORD) throw new Http(503, 'Mail admin is not set up (STALWART_ADMIN_PASSWORD in .env)');
  const r = await fetch(`${ST}/api${path}`, { method, headers: { Authorization: ST_AUTH, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Http(r.status >= 400 && r.status < 500 ? 400 : 502, `Mail server: ${j.details || j.error || r.status}`);
  return j.data ?? j;
}
async function principals(type, domain) {
  const out = []; let page = 1;
  for (;;) {
    const d = await st(`/principal?types=${type}&filter=${encodeURIComponent('@' + domain)}&page=${page}&limit=200`);
    const items = d.items || [];
    for (const p of items) if ((p.emails || []).some((e) => e.toLowerCase().endsWith('@' + domain)) || String(p.name).endsWith('@' + domain)) out.push(p);
    if (items.length < 200) return out;
    page++;
  }
}

// ---------- helpers ----------
const LOCAL = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;
const clean = (s, n = 80) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
const password = () => randomBytes(12).toString('base64').replace(/[+/=]/g, '').slice(0, 12) + '!7';
const audit = async (b, who, what) => { await mkdir('/data/audit', { recursive: true }).catch(() => {});
  await appendFile(`/data/audit/${b.slug}.log`, JSON.stringify({ t: Date.now(), who, what }) + '\n').catch(() => {}); };
function domainOf(b, email) {
  const d = String(email).toLowerCase().split('@')[1];
  if (!b.domains.includes(d)) throw forbid('That address is outside your company');
  return d;
}

// ---------- access ----------
export async function context(user, slugParam) {
  const email = String(user.email || '').toLowerCase();
  const supers = String(env.PORTAL_SUPER_ADMINS || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
  const isSuper = supers.includes(email);
  const b = slugParam && isSuper ? await Brands.get(slugParam) : await Brands.byEmail(email);
  if (!b && !isSuper) throw forbid('Your account is not linked to a company');
  if (b && !isSuper && !b.admins.includes(email)) throw forbid('Only company admins can open this page');
  return { b, isSuper, who: email };
}

// ---------- overview ----------
export async function overview({ b }) {
  const boxes = (await Promise.all(b.domains.map((d) => principals('individual', d).catch(() => [])))).flat();
  const used = boxes.reduce((a, p) => a + Number(p.usedQuota || 0), 0);
  const quota = boxes.reduce((a, p) => a + Number(p.quota || 0), 0);
  return { company: b, mailboxes: boxes.length, usedBytes: used, allocatedBytes: quota, plan: b.plan };
}

// ---------- users ----------
export async function users({ b }) {
  const boxes = (await Promise.all(b.domains.map((d) => principals('individual', d)))).flat();
  const kcUsers = (await Promise.all(b.domains.map((d) => kc(`/users?search=${encodeURIComponent('@' + d)}&max=1000&briefRepresentation=true`)))).flat();
  const byEmail = new Map(kcUsers.map((u) => [String(u.email || '').toLowerCase(), u]));
  return boxes.map((p) => {
    const email = (p.emails?.[0] || p.name).toLowerCase(), u = byEmail.get(email);
    return { email, name: p.description || [u?.firstName, u?.lastName].filter(Boolean).join(' ') || email.split('@')[0],
      quota: Number(p.quota || 0), used: Number(p.usedQuota || 0), aliases: (p.emails || []).slice(1),
      signIn: !!u, enabled: u ? u.enabled !== false : true, admin: b.admins.includes(email), created: u?.createdTimestamp || null };
  }).sort((x, y) => x.email.localeCompare(y.email));
}
export async function createUser(ctx, body) {
  const { b } = ctx;
  const local = clean(body.local, 64).toLowerCase(), domain = clean(body.domain, 253).toLowerCase();
  const first = clean(body.first, 60), last = clean(body.last, 60);
  if (!LOCAL.test(local)) throw bad('Use letters, numbers, dots or dashes for the address');
  if (!b.domains.includes(domain)) throw forbid('That domain is not part of your company');
  if (!first) throw bad('Enter a first name');
  const quotaGb = Math.max(1, Math.min(Number(body.quotaGb) || b.plan.perUserGb, b.plan.perUserGb));
  const current = await overview(ctx);
  if (current.mailboxes >= b.plan.mailboxes) throw forbid(`Your plan includes ${b.plan.mailboxes} mailboxes. Ask GlobalHostia to add more.`);
  if (current.allocatedBytes + quotaGb * GB > b.plan.storageGb * GB) throw forbid(`Your plan has ${b.plan.storageGb} GB in total. Lower the size or ask for more storage.`);
  const email = `${local}@${domain}`, pw = password();
  await st('/principal', { method: 'POST', body: { type: 'individual', name: email, description: `${first} ${last}`.trim(), emails: [email], secrets: [pw], quota: quotaGb * GB, roles: ['user'] } });
  try {
    await kc('/users', { method: 'POST', body: { username: email, email, emailVerified: true, firstName: first, lastName: last, enabled: true,
      attributes: { company: [b.slug] }, credentials: [{ type: 'password', value: pw, temporary: true }] } });
  } catch (e) { await st(`/principal/${encodeURIComponent(email)}`, { method: 'DELETE' }).catch(() => {}); throw e; }
  await audit(b, ctx.who, `created ${email}`);
  return { email, password: pw };
}
export async function resetPassword(ctx, email) {
  domainOf(ctx.b, email); const pw = password();
  await st(`/principal/${encodeURIComponent(email)}`, { method: 'PATCH', body: [{ action: 'set', field: 'secrets', value: [pw] }] });
  const u = await kcFind(email);
  if (u) await kc(`/users/${u.id}/reset-password`, { method: 'PUT', body: { type: 'password', value: pw, temporary: true } });
  await audit(ctx.b, ctx.who, `reset password ${email}`);
  return { email, password: pw };
}
export async function setEnabled(ctx, email, enabled) {
  domainOf(ctx.b, email);
  if (!enabled && email === ctx.who) throw bad('You cannot suspend your own account');
  const u = await kcFind(email);
  if (u) await kc(`/users/${u.id}`, { method: 'PUT', body: { enabled: !!enabled } });
  if (!enabled) await st(`/principal/${encodeURIComponent(email)}`, { method: 'PATCH', body: [{ action: 'set', field: 'secrets', value: [password() + password()] }] });
  await audit(ctx.b, ctx.who, `${enabled ? 'restored' : 'suspended'} ${email}`);
  return { ok: true, note: enabled ? 'Sign-in restored. Reset the password to give them mail access again.' : 'Sign-in and mail access stopped. Mail they receive is kept.' };
}
export async function setQuota(ctx, email, gb) {
  domainOf(ctx.b, email);
  gb = Math.max(1, Math.min(Number(gb) || 1, ctx.b.plan.perUserGb));
  await st(`/principal/${encodeURIComponent(email)}`, { method: 'PATCH', body: [{ action: 'set', field: 'quota', value: gb * GB }] });
  await audit(ctx.b, ctx.who, `quota ${email} ${gb} GB`);
  return { ok: true };
}
export async function removeUser(ctx, email) {
  domainOf(ctx.b, email);
  if (email === ctx.who) throw bad('You cannot delete your own account');
  await st(`/principal/${encodeURIComponent(email)}`, { method: 'DELETE' });
  const u = await kcFind(email); if (u) await kc(`/users/${u.id}`, { method: 'DELETE' });
  ctx.b.admins = ctx.b.admins.filter((a) => a !== email); await Brands.save(ctx.b);
  await audit(ctx.b, ctx.who, `deleted ${email}`);
  return { ok: true };
}
export async function setAdmin(ctx, email, on) {
  domainOf(ctx.b, email);
  if (!on && email === ctx.who && !ctx.isSuper) throw bad('Ask another admin to remove you');
  const s = new Set(ctx.b.admins); on ? s.add(email) : s.delete(email); ctx.b.admins = [...s];
  await Brands.save(ctx.b); await audit(ctx.b, ctx.who, `${on ? 'made' : 'removed'} admin ${email}`);
  return { ok: true };
}

// ---------- shared addresses (sales@, support@) ----------
export async function lists({ b }) {
  const ls = (await Promise.all(b.domains.map((d) => principals('list', d)))).flat();
  return ls.map((l) => ({ email: (l.emails?.[0] || l.name).toLowerCase(), name: l.description || '', members: l.members || [] }));
}
export async function saveList(ctx, body) {
  const email = clean(body.email, 254).toLowerCase(); domainOf(ctx.b, email);
  const members = [...new Set((body.members || []).map((m) => clean(m, 254).toLowerCase()).filter(Boolean))];
  for (const m of members) domainOf(ctx.b, m);
  const exists = (await lists(ctx)).some((l) => l.email === email);
  if (exists) await st(`/principal/${encodeURIComponent(email)}`, { method: 'PATCH', body: [{ action: 'set', field: 'members', value: members }, { action: 'set', field: 'description', value: clean(body.name, 80) }] });
  else await st('/principal', { method: 'POST', body: { type: 'list', name: email, description: clean(body.name, 80), emails: [email], members } });
  await audit(ctx.b, ctx.who, `${exists ? 'updated' : 'created'} shared address ${email}`);
  return { ok: true };
}
export async function removeList(ctx, email) {
  domainOf(ctx.b, email);
  await st(`/principal/${encodeURIComponent(email)}`, { method: 'DELETE' });
  await audit(ctx.b, ctx.who, `deleted shared address ${email}`);
  return { ok: true };
}

// ---------- look ----------
export async function saveLook(ctx, body) {
  const b = ctx.b;
  if (body.name != null) { const n = clean(body.name, 60); if (n.length < 2) throw bad('Enter the company name'); b.name = n; }
  if (body.color != null) { if (!Brands.HEX.test(body.color)) throw bad('Pick a colour'); b.color = body.color.toLowerCase(); }
  await Brands.save(b); await audit(b, ctx.who, 'updated look');
  return Brands.publicView(b);
}
export async function saveLogo(ctx, type, buf) {
  try { await Brands.saveLogo(ctx.b, type, buf); } catch (e) { throw bad(e.message); }
  await audit(ctx.b, ctx.who, 'uploaded logo');
  return Brands.publicView(ctx.b);
}

// ---------- DNS and own web address ----------
const txt = async (n) => (await resolveTxt(n).catch(() => [])).map((r) => r.join(''));
export async function dns({ b }) {
  const out = [];
  for (const d of b.domains) {
    const mx = await resolveMx(d).catch(() => []);
    const spf = (await txt(d)).find((t) => t.startsWith('v=spf1')) || '';
    const dmarc = (await txt(`_dmarc.${d}`)).find((t) => t.startsWith('v=DMARC1')) || '';
    let wanted = [];
    try { wanted = await st(`/dns/records/${encodeURIComponent(d)}`); } catch {}
    const dkim = [];
    for (const r of (Array.isArray(wanted) ? wanted : []).filter((x) => /_domainkey/.test(x.name || ''))) {
      const name = r.name.replace(/\.$/, ''); const got = (await txt(name)).join('');
      dkim.push({ name, value: r.content, ok: !!got && got.replace(/\s/g, '').includes(String(r.content).replace(/\s/g, '').slice(-40)) });
    }
    const mxHost = `mx.${BASE}`;
    out.push({ domain: d, checks: [
      { key: 'MX', ok: mx.some((m) => m.exchange.toLowerCase() === mxHost), want: `${d}  MX 10  ${mxHost}`, have: mx.map((m) => `${m.priority} ${m.exchange}`).join(', ') },
      { key: 'SPF', ok: /mx|include:|a:|ip4:/.test(spf) && spf.includes(`mx.${BASE}`) || spf.includes(`include:${BASE}`) || /\bmx\b/.test(spf), want: `${d}  TXT  "v=spf1 mx include:${BASE} -all"`, have: spf },
      { key: 'DMARC', ok: !!dmarc, want: `_dmarc.${d}  TXT  "v=DMARC1; p=quarantine; rua=mailto:dmarc@${d}"`, have: dmarc },
      ...dkim.map((k) => ({ key: 'DKIM', ok: k.ok, want: `${k.name}  TXT  "${k.value}"`, have: k.ok ? 'found' : '' }))
    ] });
  }
  return out;
}
export async function addHost(ctx, hostIn) {
  const host = clean(hostIn, 253).toLowerCase();
  if (!Brands.DOMAIN.test(host)) throw bad('Enter an address like workspace.yourcompany.com');
  if (!ctx.b.domains.some((d) => host === d || host.endsWith('.' + d))) throw forbid('The address must be on your own domain');
  const taken = await Brands.byHost(host); if (taken && taken.slug !== ctx.b.slug) throw forbid('That address is used by another company');
  const cname = await resolveCname(host).catch(() => []);
  const ours = await resolve4(APP_HOST).catch(() => []), theirs = await resolve4(host).catch(() => []);
  const ok = cname.some((c) => c.toLowerCase().replace(/\.$/, '') === APP_HOST) || (theirs.length && theirs.every((ip) => ours.includes(ip)));
  if (!ok) return { ok: false, host, want: `${host}  CNAME  ${APP_HOST}`, note: 'Add this record at your domain provider, wait a few minutes, then press Check again.' };
  ctx.b.hosts = [...new Set([...(ctx.b.hosts || []), host])]; await Brands.save(ctx.b);
  // the server picks this up, gets the certificate and adds the site (scripts/company-hosts.sh, every minute)
  await mkdir('/data/hosts', { recursive: true }); await writeFile(`/data/hosts/${host}`, ctx.b.slug);
  // allow sign-in to return to this address
  try {
    const c = (await kc(`/clients?clientId=workspace-app`))[0];
    const uris = new Set(c.redirectUris || []); uris.add(`https://${host}/auth/callback`);
    const post = new Set(String(c.attributes?.['post.logout.redirect.uris'] || '').split('##').filter(Boolean)); post.add(`https://${host}/*`);
    await kc(`/clients/${c.id}`, { method: 'PUT', body: { ...c, redirectUris: [...uris], attributes: { ...c.attributes, 'post.logout.redirect.uris': [...post].join('##') } } });
  } catch (e) { console.warn('redirect uri', e.message); }
  await audit(ctx.b, ctx.who, `added web address ${host}`);
  return { ok: true, host, note: 'Address confirmed. The secure certificate is being set up; it is ready within a few minutes.' };
}
export async function removeHost(ctx, host) {
  ctx.b.hosts = (ctx.b.hosts || []).filter((h) => h !== host); await Brands.save(ctx.b);
  await audit(ctx.b, ctx.who, `removed web address ${host}`);
  return { ok: true };
}
export async function auditLog({ b }) {
  const { readFile } = await import('node:fs/promises');
  const lines = (await readFile(`/data/audit/${b.slug}.log`, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
  return lines.slice(-100).reverse().map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

// ---------- GlobalHostia staff ----------
export async function companies(ctx) {
  if (!ctx.isSuper) throw forbid();
  return (await Brands.list()).map((b) => ({ slug: b.slug, name: b.name, domains: b.domains, admins: b.admins, plan: b.plan, hosts: b.hosts || [] }));
}
export async function saveCompany(ctx, body) {
  if (!ctx.isSuper) throw forbid();
  const slug = clean(body.slug, 41).toLowerCase(), name = clean(body.name, 60), domain = clean(body.domain, 253).toLowerCase();
  if (!Brands.SLUG.test(slug)) throw bad('Short name: letters, numbers and dashes');
  let b = await Brands.get(slug);
  if (!b) {
    if (!Brands.DOMAIN.test(domain)) throw bad('Enter the company email domain');
    if (await Brands.byDomain(domain)) throw bad('That domain already belongs to a company');
    b = Brands.defaults(slug, name || slug, domain);
    await st('/principal', { method: 'POST', body: { type: 'domain', name: domain, description: name } }).catch((e) => { if (!/exist/i.test(e.message)) throw e; });
  }
  if (name) b.name = name;
  if (body.plan) b.plan = { mailboxes: Math.max(1, +body.plan.mailboxes || b.plan.mailboxes), storageGb: Math.max(1, +body.plan.storageGb || b.plan.storageGb), perUserGb: Math.max(1, +body.plan.perUserGb || b.plan.perUserGb) };
  if (Array.isArray(body.admins)) b.admins = body.admins.map((a) => clean(a, 254).toLowerCase()).filter((a) => a.includes('@'));
  if (Brands.DOMAIN.test(domain) && !b.domains.includes(domain)) b.domains.push(domain);
  await Brands.save(b);
  await audit(b, ctx.who, 'company settings saved by GlobalHostia');
  return b;
}
export { Http };
