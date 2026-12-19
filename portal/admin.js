// Company admin: each company's own admin manages its users, mailboxes, shared addresses, look, web address and DNS,
// always inside its own domains and plan. GlobalHostia staff (PORTAL_SUPER_ADMINS) manage companies and plans.
// Talks to: sign-in (Keycloak admin API, service account), mail server (Stalwart management API), DNS.
import * as Signin from './signin.js';
import * as OG from './og.js';
import { randomBytes, createHmac, createPublicKey } from 'node:crypto';
import * as Prefs from './prefs.js';
import * as AssistCache from './assistcache.js';
import * as MeetLink from './meetlink.js';
import { resolveMx, resolveTxt, resolveCname, resolve4 } from 'node:dns/promises';
import { writeFile, readFile, mkdir, appendFile, rename } from 'node:fs/promises';
import * as Ops from './mailops.js';
import * as Backup from './backup.js';
import * as Brands from './brands.js';
import { sanitize } from './richtext.js';
import * as DNS from './dnssetup.js';
import geoip from 'geoip-country';
import * as W from './work.js';

const env = process.env;
const BASE = env.BASE_DOMAIN;
const KC = `${(env.KC_INTERNAL || 'http://keycloak:8080').replace(/\/$/, '')}`;
const REALM = 'workspace';
const ST = (env.STALWART_INTERNAL || 'http://stalwart:8080').replace(/\/$/, '');
// Nextcloud (files, calendar, contacts, Mail settings): removed together with the mailbox and the sign-in account
const NCA = (env.NEXTCLOUD_URL || 'http://nextcloud').replace(/\/$/, '');
async function ncAdmin(path, method = 'GET') {
  if (!env.NEXTCLOUD_ADMIN_USER || !env.NEXTCLOUD_ADMIN_PASSWORD) throw new Error('Nextcloud admin login is not configured');
  const r = await fetch(`${NCA}${path}${path.includes('?') ? '&' : '?'}format=json`, { method, signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Basic ${Buffer.from(`${env.NEXTCLOUD_ADMIN_USER}:${env.NEXTCLOUD_ADMIN_PASSWORD}`).toString('base64')}`, 'OCS-APIRequest': 'true', Accept: 'application/json' } });
  const j = await r.json().catch(() => null);
  if (!r.ok || (j?.ocs?.meta?.statuscode && ![100, 200].includes(j.ocs.meta.statuscode))) throw new Error(`Nextcloud ${method} ${path.split('?')[0]} -> ${r.status} ${j?.ocs?.meta?.message || ''}`.trim());
  return j?.ocs?.data;
}
/** Delete the person's Nextcloud user (their files, calendars, contacts and Mail setup). Returns how many were removed. */
export async function removeNextcloudUser(email) {
  const d = await ncAdmin(`/ocs/v2.php/cloud/users/details?search=${encodeURIComponent(email)}&limit=50`);
  const users = Object.values(d?.users || {}).filter((u) => String(u?.email || '').toLowerCase() === email || String(u?.id || '').toLowerCase() === email);
  for (const u of users) await ncAdmin(`/ocs/v2.php/cloud/users/${encodeURIComponent(u.id)}`, 'DELETE');
  return users.length;
}
const ST_AUTH = 'Basic ' + Buffer.from(`${env.STALWART_ADMIN_USER || 'admin'}:${env.STALWART_ADMIN_PASSWORD || ''}`).toString('base64');
const APP_HOST = `app.${BASE}`;
const GB = 1024 ** 3;

class Http extends Error { constructor(status, msg, code) { super(msg); this.status = status; this.code = code; } }
const bad = (m) => new Http(400, m), forbid = (m = 'Not allowed') => new Http(403, m);

// ---------- sign-in admin API (service account workspace-admin-api) ----------
let kcTok = { v: '', exp: 0 };
async function kcToken() {
  if (kcTok.exp > Date.now() + 15_000) return kcTok.v;
  const r = await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, { method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: 'workspace-admin-api', client_secret: env.PORTAL_ADMIN_SECRET || '' }), signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Http(503, 'Sign-in admin is not set up (run scripts/portal.sh)');
  const j = await r.json(); kcTok = { v: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return kcTok.v;
}
async function kc(path, { method = 'GET', body } = {}) {
  const r = await fetch(`${KC}/admin/realms/${REALM}${path}`, { method, headers: { Authorization: `Bearer ${await kcToken()}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000) });
  if (r.status === 409) throw bad('That user already exists');
  if (!r.ok) throw new Http(502, `Sign-in service: ${r.status}`);
  return r.status === 204 || r.status === 201 ? { location: r.headers.get('location') } : r.json();
}
// One password for sign-in and mail: the sign-in server (Keycloak) and the mail server (Stalwart) each keep a copy, so every
// password change goes through the portal, which sets both. Keycloak's own password pages are off (scripts/portal.sh);
// "must choose a new password" is our attribute ghMustChange (checked after web sign-in), not Keycloak's temporary flag.
const MUST = 'ghMustChange';
async function setAttr(u, k, on) {
  const attributes = { ...(u.attributes || {}) }; if (on) attributes[k] = ['true']; else delete attributes[k];
  const requiredActions = (u.requiredActions || []).filter((a) => a !== 'UPDATE_PASSWORD');
  // send the whole profile back: with Keycloak's user profile a partial update can clear names
  await kc(`/users/${u.id}`, { method: 'PUT', body: { username: u.username, email: u.email, firstName: u.firstName, lastName: u.lastName, enabled: u.enabled, emailVerified: u.emailVerified, attributes, requiredActions } });
}
/** Set the person's password on the sign-in server and the mail server together. */
export async function setBothPasswords(email, pw, { mustChange = false } = {}) {
  const u = await kcFind(email); if (!u) throw new Http(404, 'That user was not found');
  await accUpdate(email, { credentials: { 0: { '@type': 'Password', secret: pw } } });
  await kc(`/users/${u.id}/reset-password`, { method: 'PUT', body: { type: 'password', value: pw, temporary: false } });
  await setAttr(await kcFind(email), MUST, mustChange);
}
export async function mustChange(email) { try { const u = await kcFind(email); return !!u?.attributes?.[MUST]?.length || (u?.requiredActions || []).includes('UPDATE_PASSWORD'); } catch { return false; } }
// is this the person's current password? (direct check on the sign-in server; 2-step users add their code)
async function passwordOk(email, pw, otp) {
  const r = await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'workspace-pwcheck', client_secret: env.PWCHECK_SECRET || '', username: email, password: pw, scope: 'openid', ...(otp ? { totp: otp } : {}) }),
    signal: AbortSignal.timeout(10_000) });
  if (r.ok) return 'ok';
  const j = await r.json().catch(() => ({}));
  if (/totp|otp/i.test(`${j.error_description || ''}`)) return 'otp';
  if (j.error === 'unauthorized_client' || r.status >= 500) throw new Http(503, 'Password check is not set up yet (run scripts/portal.sh)');
  return /not fully set up|required action/i.test(`${j.error_description || ''}`) ? 'ok' : 'bad';
}
const pwTries = new Map();
export async function changeOwnPassword(email, { current, next, otp }) {
  email = String(email || '').toLowerCase();
  const t = (pwTries.get(email) || []).filter((x) => Date.now() - x < 15 * 60_000); if (t.length >= 5) throw new Http(429, 'Too many tries. Wait 15 minutes.');
  next = String(next || '');
  if (next.length < 10 || next.length > 128) throw bad('Choose a password of at least 10 characters');
  if (next === String(current || '')) throw bad('Choose a password different from the current one');
  if (next.toLowerCase().includes(email.split('@')[0]) && email.split('@')[0].length > 3) throw bad('Do not use your email name in the password');
  const ok = await passwordOk(email, String(current || ''), String(otp || '').replace(/\D/g, ''));
  if (ok === 'otp') throw new Http(400, 'Enter the 6-digit code from your authenticator app', 'otp');
  if (ok !== 'ok') { t.push(Date.now()); pwTries.set(email, t); throw bad('Your current password is not right'); }
  await setBothPasswords(email, next);
  pwTries.delete(email);
  const b = await Brands.byEmail(email).catch(() => null);
  if (b) await audit(b, email, 'changed their password (sign-in and mail)');
  return { ok: true };
}
const kcFind = async (email) => (await kc(`/users?email=${encodeURIComponent(email)}&exact=true&briefRepresentation=false`))[0] || null;

// ---------- mail server API (Stalwart 1.2+ management over JMAP: x:Domain, x:Account, x:MailingList) ----------
async function jmap(method, args) {
  if (!env.STALWART_ADMIN_PASSWORD) throw new Http(503, 'Mail admin is not set up (STALWART_ADMIN_PASSWORD in .env)');
  const r = await fetch(`${ST}/jmap/`, { method: 'POST', headers: { Authorization: ST_AUTH, 'content-type': 'application/json' },
    body: JSON.stringify({ using: ['urn:ietf:params:jmap:core'], methodCalls: [[method, args, '0']] }), signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Http(502, `Mail server: ${r.status}`);
  const [name, res] = (await r.json()).methodResponses?.[0] || [];
  if (name === 'error') throw new Http(400, `Mail server: ${res?.description || res?.type || 'error'}`);
  const fail = Object.values({ ...(res?.notCreated || {}), ...(res?.notUpdated || {}), ...(res?.notDestroyed || {}) })[0];
  if (fail) throw new Http(400, `Mail server: ${fail.description || fail.type || 'not saved'}`);
  return res || {};
}
const domainIds = new Map();
async function domainId(domain, create = false, description = '') {
  if (domainIds.has(domain)) return domainIds.get(domain);
  const q = await jmap('x:Domain/query', { filter: { name: domain } });
  let id = q.ids?.[0];
  if (!id && create) id = (await jmap('x:Domain/set', { create: { d1: { name: domain, description } } })).created?.d1?.id;
  if (!id) throw bad(`The mail server does not have ${domain} yet. Ask GlobalHostia to add it.`);
  domainIds.set(domain, id); return id;
}
const ACC_PROPS = ['@type', 'name', 'emailAddress', 'description', 'usedDiskQuota', 'quotas', 'permissions', 'aliases'];
async function accounts(domain) {
  const ids = (await jmap('x:Account/query', { filter: { domainId: await domainId(domain) } })).ids || [];
  if (!ids.length) return [];
  return ((await jmap('x:Account/get', { ids, properties: ACC_PROPS })).list || []).map((a) => ({ ...a,
    email: String(a.emailAddress || `${a.name}@${domain}`).toLowerCase(), quota: Number(a.quotas?.maxDiskQuota || 0), used: Number(a.usedDiskQuota || 0),
    suspended: !!a.permissions?.disabledPermissions?.authenticate }));
}
async function accountId(email) {
  const [local, domain] = email.split('@');
  const ids = (await jmap('x:Account/query', { filter: { domainId: await domainId(domain), name: local } })).ids || [];
  if (!ids[0]) throw new Http(404, 'That mailbox was not found on the mail server');
  return ids[0];
}
const accUpdate = async (email, patch) => jmap('x:Account/set', { update: { [await accountId(email)]: patch } });
async function mailingLists(domain) {
  const did = await domainId(domain);
  return ((await jmap('x:MailingList/get', { ids: null })).list || []).filter((l) => l.domainId === did)
    .map((l) => ({ ...l, email: String(l.emailAddress || `${l.name}@${domain}`).toLowerCase() }));
}

// ---------- shared inboxes (mail server groups) and team calendars (Nextcloud calendars shared with people) ----------
// A shared inbox is a group account on the mail server: mail to its address lands in one mailbox that every member sees
// in their folder list (under Shared Folders) and can answer from. Field names in one place so they are easy to adjust.
const GROUP = { type: 'Group', member: 'memberGroupIds' };
async function ncUid(email) {
  const d = await ncAdmin(`/ocs/v2.php/cloud/users/details?search=${encodeURIComponent(email)}&limit=20`);
  const u = Object.values(d?.users || {}).find((x) => String(x?.email || '').toLowerCase() === email || String(x?.id || '').toLowerCase() === email);
  return u ? String(u.id) : '';
}
async function dav(path, method, body, headers = {}) {
  const r = await fetch(`${NCA}${path}`, { method, body, signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Basic ${Buffer.from(`${env.NEXTCLOUD_ADMIN_USER}:${env.NEXTCLOUD_ADMIN_PASSWORD}`).toString('base64')}`, 'content-type': 'application/xml; charset=utf-8', ...headers } });
  if (!r.ok && !(method === 'DELETE' && r.status === 404)) throw new Http(502, `Calendar server: ${method} ${r.status}`);
  return r;
}
const META = '/data/team';
const metaLoad = async (slug) => { try { return JSON.parse(await readFile(`${META}/${slug}.json`, 'utf8')); } catch { return { inboxes: {}, calendars: {} }; } };
const metaSave = async (slug, m) => { await mkdir(META, { recursive: true }); const f = `${META}/${slug}.json`; await writeFile(`${f}.tmp`, JSON.stringify(m)); await rename(`${f}.tmp`, f); };
const memberList = (b, arr) => { const ms = [...new Set((arr || []).map((m) => clean(m, 254).toLowerCase()).filter(Boolean))]; for (const m of ms) domainOf(b, m); return ms; };
const xesc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function team({ b }) {
  const m = await metaLoad(b.slug);
  return { inboxes: Object.entries(m.inboxes).map(([email, x]) => ({ email, name: x.name, members: x.members })),
    calendars: Object.entries(m.calendars).map(([id, x]) => ({ id, name: x.name, color: x.color, members: x.members })) };
}
export async function saveInbox(ctx, body) {
  const { b } = ctx, email = clean(body.email, 254).toLowerCase(); const domain = domainOf(b, email), [local] = email.split('@');
  if (!LOCAL.test(local)) throw bad('Use letters, numbers, dots or dashes for the address');
  const members = memberList(b, body.members); if (!members.length) throw bad('Pick at least one person');
  const m = await metaLoad(b.slug), old = m.inboxes[email];
  if (!old) {
    const taken = (await accounts(domain)).some((a) => a.email === email) || (await mailingLists(domain)).some((l) => l.email === email);
    if (taken) throw bad(`${email} is already used by a mailbox or shared address`);
    await jmap('x:Account/set', { create: { g1: { '@type': GROUP.type, name: local, domainId: await domainId(domain), description: clean(body.name, 80) || local } } });
  }
  const gid = await accountId(email);
  for (const u of members) { const id = await accountId(u); await jmap('x:Account/set', { update: { [id]: { [`${GROUP.member}/${gid}`]: true } } }); }
  for (const u of (old?.members || []).filter((x) => !members.includes(x))) { const id = await accountId(u).catch(() => ''); if (id) await jmap('x:Account/set', { update: { [id]: { [`${GROUP.member}/${gid}`]: null } } }).catch(() => {}); }
  m.inboxes[email] = { name: clean(body.name, 80) || local, members }; await metaSave(b.slug, m);
  await audit(b, ctx.who, `${old ? 'updated' : 'created'} shared inbox ${email} (${members.length} people)`);
  return { ok: true };
}
export async function removeInbox(ctx, email) {
  const { b } = ctx; domainOf(b, email);
  const m = await metaLoad(b.slug); if (!m.inboxes[email]) throw new Http(404, 'Not found');
  await jmap('x:Account/set', { destroy: [await accountId(email)] });
  delete m.inboxes[email]; await metaSave(b.slug, m);
  await audit(b, ctx.who, `deleted shared inbox ${email} and its mail`);
  return { ok: true };
}
export async function saveCalendar(ctx, body) {
  const { b } = ctx, name = clean(body.name, 60); if (!name) throw bad('Name the calendar');
  const color = /^#[0-9a-f]{6}$/i.test(String(body.color)) ? body.color : '#2f6fed';
  const members = memberList(b, body.members); if (!members.length) throw bad('Pick at least one person');
  const m = await metaLoad(b.slug);
  const id = m.calendars[body.id] ? body.id : `gh-${b.slug}-${randomBytes(5).toString('hex')}`, old = m.calendars[id];
  const url = `/remote.php/dav/calendars/${encodeURIComponent(env.NEXTCLOUD_ADMIN_USER)}/${id}/`;
  const props = `<d:displayname>${xesc(name)}</d:displayname><x:calendar-color xmlns:x="http://apple.com/ns/ical/">${color}</x:calendar-color>`;
  if (!old) await dav(url, 'MKCALENDAR', `<?xml version="1.0"?><c:mkcalendar xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:set><d:prop>${props}<c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>`);
  else await dav(url, 'PROPPATCH', `<?xml version="1.0"?><d:propertyupdate xmlns:d="DAV:"><d:set><d:prop>${props}</d:prop></d:set></d:propertyupdate>`);
  const uids = {}; for (const e of new Set([...members, ...(old?.members || [])])) uids[e] = await ncUid(e);
  const missing = members.filter((e) => !uids[e]);
  const set = members.filter((e) => uids[e]).map((e) => `<o:set><d:href>principal:principals/users/${xesc(uids[e])}</d:href><o:read-write/></o:set>`).join('');
  const rm = (old?.members || []).filter((e) => !members.includes(e) && uids[e]).map((e) => `<o:remove><d:href>principal:principals/users/${xesc(uids[e])}</d:href></o:remove>`).join('');
  if (set || rm) await dav(url, 'POST', `<?xml version="1.0"?><o:share xmlns:d="DAV:" xmlns:o="http://owncloud.org/ns">${set}${rm}</o:share>`);
  m.calendars[id] = { name, color, members }; await metaSave(b.slug, m);
  await audit(b, ctx.who, `${old ? 'updated' : 'created'} team calendar "${name}"`);
  return { ok: true, id, notYet: missing };
}
export async function removeCalendar(ctx, id) {
  const { b } = ctx, m = await metaLoad(b.slug); if (!m.calendars[id]) throw new Http(404, 'Not found');
  await dav(`/remote.php/dav/calendars/${encodeURIComponent(env.NEXTCLOUD_ADMIN_USER)}/${id}/`, 'DELETE');
  const name = m.calendars[id].name; delete m.calendars[id]; await metaSave(b.slug, m);
  await audit(b, ctx.who, `deleted team calendar "${name}"`);
  return { ok: true };
}

// ---------- security: 2-step sign-in, sessions, failed sign-ins ----------
const hasOtp = async (id) => (await kc(`/users/${id}/credentials`)).some((c) => c.type === 'otp');
async function companyKcUsers(b) {
  const all = (await Promise.all(b.domains.map((d) => kc(`/users?email=${encodeURIComponent(d)}&max=1000&briefRepresentation=false`)))).flat();
  return all.filter((u) => b.domains.includes(String(u.email || '').split('@')[1]));
}
export async function security({ b }) {
  const m = await metaLoad(b.slug), users = await companyKcUsers(b);
  const rows = await Promise.all(users.map(async (u) => ({ email: u.email, name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email,
    otp: await hasOtp(u.id).catch(() => false), pending: (u.requiredActions || []).includes('CONFIGURE_TOTP'), enabled: u.enabled,
    sessions: (await kc(`/users/${u.id}/sessions`).catch(() => [])).map((x) => ({ ip: x.ipAddress, started: x.start, last: x.lastAccess })) })));
  const ids = new Map(users.map((u) => [u.id, u.email]));
  const ev = await kc(`/events?type=LOGIN_ERROR&max=300`).catch(() => []);
  const failed = ev.filter((e) => ids.has(e.userId) || b.domains.some((d) => String(e.details?.username || '').toLowerCase().endsWith('@' + d)))
    .slice(0, 50).map((e) => ({ email: ids.get(e.userId) || e.details?.username, ip: e.ipAddress, time: e.time, error: e.error }));
  // successful sign-ins (90 days kept by Keycloak), with the country of each address, and what looks unusual
  // the web app's own server-side sign-ins (from the internal network) are not people signing in: left out
  const ok = (await kc(`/events?type=LOGIN&max=1000`).catch(() => [])).filter((e) => ids.has(e.userId))
    .map((e) => ({ email: ids.get(e.userId), ip: e.ipAddress, country: countryOf(e.ipAddress), time: e.time, app: e.clientId || '' })).filter((x) => x.country.code !== '--');
  const byCountry = Object.entries(ok.reduce((a, x) => ((a[x.country.code] = a[x.country.code] || { ...x.country, n: 0, people: new Set() }), a[x.country.code].n++, a[x.country.code].people.add(x.email), a), {}))
    .map(([, v]) => ({ code: v.code, name: v.name, n: v.n, people: v.people.size })).sort((x, y) => y.n - x.n);
  return { require2fa: !!m.security?.require2fa, people: rows.sort((x, y) => x.email.localeCompare(y.email)), failed: explainFailed(failed.map((f) => ({ ...f, country: countryOf(f.ip) })), ok),
    signins: ok.slice(0, 60), byCountry,
    devices: (await Signin.recent(users.map((u) => u.email)).catch(() => [])).map((x) => ({ ...x, country: countryOf(x.ip) })), alerts: unusual(ok, ev.filter((e) => ids.has(e.userId)).map((e) => ({ email: ids.get(e.userId), time: e.time, ip: e.ipAddress }))) };
}
// Failed sign-ins in plain words, and what looks suspicious about each one
const REASONS = {
  invalid_user_credentials: 'Wrong password',
  user_not_found: 'No such account: this address does not exist in your company',
  user_temporarily_disabled: 'Locked for a few minutes after too many wrong passwords',
  user_disabled: 'Account is suspended',
  invalid_totp: 'Wrong 2-step code', invalid_authentication_code: 'Wrong 2-step code',
  expired_code: 'Sign-in page expired (left open too long)', invalid_code: 'Old or reused sign-in link',
  cookie_not_found: 'Browser blocked the sign-in cookie', invalid_client_credentials: 'App sign-in rejected',
  invalid_redirect_uri: 'Sign-in started from an unknown website', access_denied: 'Sign-in cancelled',
};
export function explainFailed(failed, ok = []) {
  const usual = new Set(ok.map((x) => x.country.code).filter((c) => c && c !== '--' && c !== '??'));
  const perIp = new Map(), accountsPerIp = new Map();
  for (const f of failed) { if (!f.ip) continue; perIp.set(f.ip, (perIp.get(f.ip) || 0) + 1); if (!accountsPerIp.has(f.ip)) accountsPerIp.set(f.ip, new Set()); accountsPerIp.get(f.ip).add(String(f.email || '').toLowerCase()); }
  return failed.map((f) => {
    const risks = [];
    if (f.error === 'user_not_found') risks.push('Someone tried an address that does not exist: a common sign of guessing');
    const n = perIp.get(f.ip) || 0, acc = accountsPerIp.get(f.ip)?.size || 0;
    if (acc >= 2) risks.push(`This IP tried ${acc} different accounts`);
    else if (n >= 3) risks.push(`${n} failed tries from this IP`);
    if (usual.size && f.country?.code && !['--', '??'].includes(f.country.code) && !usual.has(f.country.code)) risks.push(`Not from a country your people sign in from (${f.country.name})`);
    return { ...f, reason: REASONS[f.error] || (f.error ? `Other (${String(f.error).replace(/_/g, ' ')})` : 'Unknown'), suspicious: risks.length > 0, risks };
  });
}
// IP address -> country (offline database in the app; private addresses are "This network")
function countryOf(ip) {
  const v = String(ip || '').replace(/^::ffff:/, '');
  if (!v || /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1|fc|fd)/i.test(v)) return { code: '--', name: 'This network' };
  const g = geoip.lookup(v); return g ? { code: g.country, name: g.name || g.country } : { code: '??', name: 'Unknown' };
}
// unusual: a sign-in from a country this person had not signed in from before (in the kept history), or 5+ failed
// sign-ins for one account within an hour
export function unusual(ok, fails) {
  const out = [], seen = new Map();
  for (const x of [...ok].sort((a, b) => a.time - b.time)) {
    const s = seen.get(x.email) || new Set();
    if (s.size && !s.has(x.country.code) && x.country.code !== '--') out.push({ kind: 'country', email: x.email, time: x.time, ip: x.ip, country: x.country.name, usual: [...s].join(', ') });
    s.add(x.country.code); seen.set(x.email, s);
  }
  const byUser = {}; for (const f of fails) (byUser[f.email] ||= []).push(f.time);
  for (const [email, ts] of Object.entries(byUser)) { ts.sort((a, b) => a - b); for (let i = 0; i + 4 < ts.length; i++) if (ts[i + 4] - ts[i] < 3600_000) { out.push({ kind: 'failures', email, time: ts[i + 4], n: 5 }); break; } }
  return out.sort((a, b) => b.time - a.time).slice(0, 30);
}
/** Every 10 minutes: email company admins about sign-ins from a new country and bursts of failed sign-ins (once each). */
export async function loginWatch() {
  const { readFile: rf, writeFile: wf } = await import('node:fs/promises');
  const stampF = '/data/audit/login-watch.json'; let st = {}; try { st = JSON.parse(await rf(stampF, 'utf8')); } catch {}
  for (const b of await Brands.list()) {
    try {
      if (!b.admins?.length) continue;
      const d = await security({ b }); const since = st[b.slug] || Date.now() - 15 * 60_000;
      const fresh = d.alerts.filter((a) => a.time > since); st[b.slug] = Math.max(since, ...d.alerts.map((a) => a.time), Date.now() - 60_000);
      if (!fresh.length) continue;
      const lines = fresh.map((a) => a.kind === 'country' ? `- ${a.email} signed in from ${a.country} (${a.ip}) at ${new Date(a.time).toUTCString()}. Usually: ${a.usual}.` : `- ${a.email}: ${a.n} failed sign-ins within an hour (latest ${new Date(a.time).toUTCString()}).`);
      for (const x of fresh) await audit(b, 'security', x.kind === 'country' ? `sign-in for ${x.email} from a new country: ${x.country} (${x.ip})` : `${x.n} failed sign-ins for ${x.email} within an hour`);
      const text = [`Unusual sign-in activity for ${b.name}:`, '', ...lines, '', 'If this was not them: Company admin → Security → "Sign out everywhere" for that person, then reset their password.', '', 'GlobalHostia Workspace'].join('\n');
      for (const a of b.admins) await Ops.sendMail(a, `Security alert for ${b.name}`, text).catch((e) => console.warn('login watch', e?.message || e));
    } catch (e) { console.warn('login watch', b.slug, e?.message || e); }
  }
  await wf(stampF, JSON.stringify(st)).catch(() => {});
}
/** The whole activity log as CSV (for audits): optional from/to dates (ms). */
export async function auditCsv({ b }, from = 0, to = Date.now()) {
  const { readFile: rf } = await import('node:fs/promises');
  const lines = (await rf(`/data/audit/${b.slug}.log`, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""').replace(/^[=+\-@]/, "'$&")}"`;   // quoted; no formulas when opened in Excel
  const rows = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((x) => x && x.t >= from && x.t <= to);
  return ['time_utc,who,what', ...rows.map((x) => [new Date(x.t).toISOString(), x.who, x.what].map(q).join(','))].join('\r\n') + '\r\n';
}
export async function setRequire2fa(ctx, on) {
  const { b } = ctx, m = await metaLoad(b.slug); m.security = { ...(m.security || {}), require2fa: !!on }; await metaSave(b.slug, m);
  for (const u of await companyKcUsers(b)) {
    if (String(u.attributes?.service?.[0] || '') === 'true') continue;
    const ra = new Set(u.requiredActions || []);
    if (on && !(await hasOtp(u.id).catch(() => false))) ra.add('CONFIGURE_TOTP'); else if (!on) ra.delete('CONFIGURE_TOTP');
    await kc(`/users/${u.id}`, { method: 'PUT', body: { requiredActions: [...ra] } });
  }
  await audit(b, ctx.who, `${on ? 'required' : 'stopped requiring'} 2-step sign-in for everyone`);
  return { ok: true };
}
export async function reset2fa(ctx, email) {
  const { b } = ctx; domainOf(b, email); const u = await kcFind(email); if (!u) throw new Http(404, 'Not found');
  for (const c of await kc(`/users/${u.id}/credentials`)) if (c.type === 'otp') await kc(`/users/${u.id}/credentials/${c.id}`, { method: 'DELETE' });
  const ra = new Set(u.requiredActions || []); if ((await metaLoad(b.slug)).security?.require2fa) ra.add('CONFIGURE_TOTP');
  await kc(`/users/${u.id}`, { method: 'PUT', body: { requiredActions: [...ra] } });
  await audit(b, ctx.who, `reset 2-step sign-in for ${email} (sets it up again at next sign-in)`);
  return { ok: true };
}
/** The person's own sign-in protection (Settings in the app and on the web). */
export async function mySecurity(email) {
  const u = await kcFind(email); if (!u) return { otp: false, passkey: false, required: false };
  const creds = await kc(`/users/${u.id}/credentials`).catch(() => []);
  return { otp: creds.some((c) => c.type === 'otp'), passkey: creds.some((c) => /^webauthn/.test(c.type)), required: (u.requiredActions || []).includes('CONFIGURE_TOTP') };
}
/** "This wasn't me" from a new-sign-in email: sign the person out everywhere and make them choose a new password. */
export async function notMe(email) {
  const u = await kcFind(email); if (!u) return false;
  await kc(`/users/${u.id}/logout`, { method: 'POST' });
  await setAttr(u, MUST, true);   // new password at the next web sign-in (set on sign-in and mail together)
  const b = await Brands.byEmail(email).catch(() => null);
  if (b) await audit(b, email, 'reported a sign-in that was not them: signed out everywhere, new password required');
  return true;
}
export async function signOutEverywhere(ctx, email) {
  const { b } = ctx; domainOf(b, email); const u = await kcFind(email); if (!u) throw new Http(404, 'Not found');
  await kc(`/users/${u.id}/logout`, { method: 'POST' });
  await audit(b, ctx.who, `signed ${email} out of all devices`);
  return { ok: true, email };
}
/** For the person's own Settings card. */
export async function myOtp(email) { const u = await kcFind(email); return u ? { otp: await hasOtp(u.id).catch(() => false), required: (u.requiredActions || []).includes('CONFIGURE_TOTP') } : { otp: false, required: false }; }

// ---------- data rules (retention, legal hold, export) and the Junk quarantine ----------
const KEEP = [0, 365, 730, 1095, 1825, 2555];   // forever, 1, 2, 3, 5, 7 years
export async function dataRules(ctx) {
  const { b } = ctx, m = await metaLoad(b.slug), pol = await Ops.policy(), people = await users(ctx);
  return { keepDays: m.data?.keepDays || 0, digest: m.data?.digest !== false, choices: KEEP,
    people: people.filter((p) => !p.group).map((p) => ({ email: p.email, name: p.name, hold: (pol.hold || []).includes(p.email) })) };
}
export async function setRetention(ctx, days) {
  const { b } = ctx; days = Number(days) || 0; if (!KEEP.includes(days)) throw bad('Pick one of the choices');
  const m = await metaLoad(b.slug); m.data = { ...(m.data || {}), keepDays: days }; await metaSave(b.slug, m);
  await Ops.setPolicy((p) => { p.retention = p.retention || {}; for (const d of b.domains) { if (days) p.retention[d] = days; else delete p.retention[d]; } });
  await audit(b, ctx.who, days ? `set mail to be kept for ${Math.round(days / 365)} year(s): older mail is deleted daily (not for people on legal hold)` : 'set mail to be kept forever');
  return { ok: true };
}
export async function setHold(ctx, email, on) {
  const { b } = ctx; domainOf(b, email);
  if (on && (await users(ctx)).find((x) => x.email === email)?.group !== false) throw bad('Legal hold is for a person\'s mailbox, not a shared address');
  await Ops.setPolicy((p) => { const s = new Set(p.hold || []); on ? s.add(email) : s.delete(email); p.hold = [...s]; });
  await audit(b, ctx.who, `${on ? 'placed' : 'released'} ${email} ${on ? 'on' : 'from'} legal hold`);
  return { ok: true };
}
export async function setDigest(ctx, on) {
  const { b } = ctx, m = await metaLoad(b.slug); m.data = { ...(m.data || {}), digest: !!on }; await metaSave(b.slug, m);
  return { ok: true };
}
export async function exportMailbox(ctx, email, res) {
  const { b } = ctx; domainOf(b, email);
  const p = (await users(ctx)).find((x) => x.email === email);
  if (!p) throw new Http(404, 'That mailbox was not found');
  if (p.group) throw bad('This is a shared address: export the mailbox of a person instead');
  await audit(b, ctx.who, `exported the mailbox of ${email}`);
  await Ops.exportMbox(email, res);
}
export async function quarantine(ctx) {
  const emails = (await users(ctx)).filter((p) => !p.group).map((p) => p.email);
  return { items: await Ops.junk(emails, 7) };
}
export async function releaseJunk(ctx, email, uid, learn) {
  const { b } = ctx; domainOf(b, email);
  const r = await Ops.release(email, Number(uid));
  if (r.from) await learn(email, r.from).catch(() => {});
  await audit(b, ctx.who, `released an email from ${r.from || 'unknown'} out of Junk for ${email}`);
  return { ok: true };
}
/** Daily summary of what was caught as junk, to each company's admins (companies that kept it on). */
export async function junkDigest(base) {
  for (const b of await Brands.list()) {
    try {
      const m = await metaLoad(b.slug); if (m.data?.digest === false || !b.admins?.length) continue;
      const items = await Ops.junk((await users({ b })).filter((p) => !p.group).map((p) => p.email), 1); if (!items.length) continue;
      const rows = items.slice(0, 40).map((x) => `- ${x.email}: ${x.name ? `${x.name} <${x.from}>` : x.from}: ${x.subject}`);
      const link = `${base}/admin#quarantine`;
      const text = [`Junk caught for ${b.name} in the last 24 hours: ${items.length} email${items.length === 1 ? '' : 's'}.`, '', ...rows, ...(items.length > 40 ? [`…and ${items.length - 40} more`] : []), '',
        `Something that should not be there? Release it in one click: ${link}`, '', 'You get this because you are a company admin. Turn it off in Company admin → Data rules.', '', 'GlobalHostia Workspace'].join('\n');
      const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const html = `<div style="font:14px/1.55 -apple-system,Segoe UI,Arial,sans-serif;color:#171a26;max-width:640px"><p><b>${items.length} junk email${items.length === 1 ? '' : 's'}</b> caught for ${esc(b.name)} in the last 24 hours.</p>
<table style="border-collapse:collapse;width:100%;font-size:13px">${items.slice(0, 40).map((x) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:#666">${esc(x.email.split('@')[0])}</td><td style="padding:6px 8px;border-bottom:1px solid #eee"><b>${esc(x.name || x.from)}</b><br><span style="color:#666">${esc(x.subject)}</span></td></tr>`).join('')}</table>
<p><a href="${link}" style="display:inline-block;margin-top:12px;padding:10px 16px;border-radius:10px;background:#5b34d0;color:#fff;text-decoration:none;font-weight:600">Review and release</a></p>
<p style="color:#888;font-size:12px">You get this because you are a company admin. Turn it off in Company admin → Data rules.</p></div>`;
      for (const a of b.admins) await Ops.sendMail(a, `Junk summary for ${b.name}: ${items.length} caught`, text, html).catch((e) => console.warn('digest', e?.message || e));
    } catch (e) { console.warn('digest', b.slug, e?.message || e); }
  }
}

// ---------- company backups ----------
const backupDeps = (ctx) => ({
  users: async () => (await users(ctx)).filter((p) => !p.group),   // people; shared addresses are listed in company.json
  ncUid,
  companyInfo: async () => {
    const { b } = ctx, m = await metaLoad(b.slug);
    const lists = (await Promise.all(b.domains.map((d) => mailingLists(d).catch(() => [])))).flat();
    return { name: b.name, domains: b.domains, plan: b.plan?.tier || '', admins: b.admins, sharedAddresses: lists.map((l) => { const r = l.recipients || l.members || []; return { email: l.email, members: Array.isArray(r) ? r : Object.keys(r) }; }),
      sharedInboxes: Object.entries(m.inboxes || {}).map(([email, x]) => ({ email, name: x.name, members: x.members })),
      teamCalendars: Object.values(m.calendars || {}).map((x) => ({ name: x.name, color: x.color, members: x.members })), exported: new Date().toISOString() };
  },
  notify: (subject, text) => Promise.all(ctx.b.admins.map((a) => Ops.sendMail(a, subject, text).catch(() => {}))),
});
export async function backups(ctx) { const m = await metaLoad(ctx.b.slug); return { weekly: !!m.data?.weeklyBackup, list: await Backup.list(ctx.b.slug) }; }
export async function startBackup(ctx, body = {}) {
  const job = await Backup.start(ctx, { files: !!body.files }, backupDeps(ctx));
  await audit(ctx.b, ctx.who, `started a full company backup${body.files ? ' (with Files)' : ''}`);
  return job;
}
export async function setWeeklyBackup(ctx, on) { const m = await metaLoad(ctx.b.slug); m.data = { ...(m.data || {}), weeklyBackup: !!on }; await metaSave(ctx.b.slug, m); return { ok: true }; }
export async function backupFile(ctx, id) { const f = await Backup.file(ctx.b.slug, String(id)); if (!f) throw new Http(404, 'Backup not found'); await audit(ctx.b, ctx.who, `downloaded backup ${id}`); return f; }
export async function restoreBackup(ctx, id) {
  await audit(ctx.b, ctx.who, `restoring mail from backup ${id}`);
  const r = await Backup.restoreMail(ctx, String(id), backupDeps(ctx));
  await audit(ctx.b, ctx.who, `restored mail from backup ${id}: ${r.added} emails added, ${r.skipped} already there`);
  return r;
}
/** Weekly automatic backups (Sunday early morning) for companies that turned them on. */
export async function weeklyBackups() {
  for (const b of await Brands.list()) {
    try { if ((await metaLoad(b.slug)).data?.weeklyBackup) await Backup.start({ b, who: 'weekly automatic backup' }, {}, backupDeps({ b, who: 'weekly automatic backup' })); }
    catch (e) { console.warn('weekly backup', b.slug, e?.message || e); }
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

const pro = (ctx, f) => { if (!ctx.isSuper && !Brands.can(ctx.b, f)) throw forbid('This is part of the Pro plan. Ask GlobalHostia to upgrade.'); };
// ---------- access ----------
export async function context(user, slugParam) {
  const email = String(user.email || '').toLowerCase();
  const isSuper = supers().includes(email);
  const b = slugParam && isSuper ? await Brands.get(slugParam) : await Brands.byEmail(email);
  if (!b && !isSuper) throw forbid('Your account is not linked to a company');
  if (b && !isSuper && !b.admins.includes(email)) throw forbid('Only company admins can open this page');
  return { b, isSuper, who: email };
}

// ---------- overview ----------
export async function overview({ b }) {
  const boxes = (await Promise.all(b.domains.map((d) => accounts(d).catch(() => [])))).flat();
  const used = boxes.reduce((a, p) => a + p.used, 0);
  const quota = boxes.reduce((a, p) => a + p.quota, 0);
  return { company: b, mailboxes: boxes.length, usedBytes: used, allocatedBytes: quota, plan: b.plan };
}

// ---------- users ----------
export async function users({ b }) {
  const boxes = (await Promise.all(b.domains.map((d) => accounts(d)))).flat();
  const kcUsers = (await Promise.all(b.domains.map(async (d) => (await kc(`/users?email=${encodeURIComponent(d)}&max=1000&briefRepresentation=true`))
    .filter((u) => String(u.email || '').toLowerCase().endsWith('@' + d))))).flat();
  const byEmail = new Map(kcUsers.map((u) => [String(u.email || '').toLowerCase(), u]));
  return boxes.map((p) => {
    const email = p.email, u = byEmail.get(email);
    return { email, name: p.description || [u?.firstName, u?.lastName].filter(Boolean).join(' ') || email.split('@')[0],
      quota: p.quota, used: p.used, aliases: Object.values(p.aliases || {}).map((a) => aliasAddr(a, email.split('@')[1])),
      group: p['@type'] === 'Group', signIn: !!u, enabled: !p.suspended && (u ? u.enabled !== false : true), admin: b.admins.includes(email), created: u?.createdTimestamp || null };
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
  if (current.mailboxes >= b.plan.mailboxes) throw new Http(403, `You are using all ${b.plan.mailboxes} users on your plan. Add more users to create this mailbox.`, 'seats');
  if (current.allocatedBytes + quotaGb * GB > b.plan.storageGb * GB) throw forbid(`Your plan has ${b.plan.storageGb} GB in total. Lower the size or ask for more storage.`);
  const email = `${local}@${domain}`, pw = password();
  const made = await jmap('x:Account/set', { create: { u1: { '@type': 'User', name: local, domainId: await domainId(domain), description: `${first} ${last}`.trim(),
    credentials: { 0: { '@type': 'Password', secret: pw } }, quotas: { maxDiskQuota: quotaGb * GB } } } });
  const newId = made.created?.u1?.id;
  try {
    await kc('/users', { method: 'POST', body: { username: email, email, emailVerified: true, firstName: first, lastName: last, enabled: true,
      attributes: { company: [b.slug], ...(body.service ? { service: ['true'] } : { [MUST]: ['true'] }) }, credentials: [{ type: 'password', value: pw, temporary: false }],
      requiredActions: !body.service && (await metaLoad(b.slug)).security?.require2fa ? ['CONFIGURE_TOTP'] : [] } });
  } catch (e) { if (newId) await jmap('x:Account/set', { destroy: [newId] }).catch(() => {}); throw e; }
  await audit(b, ctx.who, `created ${email}${body.service ? ' (service account: password does not expire on first sign-in)' : ''}`);
  return { email, password: pw };
}
// ---------- aliases: extra addresses that deliver into a person's mailbox (company admins only) ----------
// e.g. sales@ and hello@ for Aisha: mail to either lands in Aisha's inbox. Only company admins can add or remove them
// (these routes are admin-only); people can't create their own.
const MAX_ALIASES = 30;
const aliasAddr = (x, fallback) => `${x.name}@${[...domainIds].find(([, id]) => id === x.domainId)?.[0] || fallback}`.toLowerCase();
export async function setAliases(ctx, email, list) {
  const { b } = ctx; domainOf(b, email);
  const want = [...new Set((Array.isArray(list) ? list : []).map((x) => clean(x, 254).toLowerCase()).filter(Boolean))];
  if (want.length > MAX_ALIASES) throw bad(`Up to ${MAX_ALIASES} aliases per person`);
  for (const a of want) {
    const [local, domain] = a.split('@');
    if (!local || !domain || !LOCAL.test(local)) throw bad(`${a} is not a valid address. Use letters, numbers, dots or dashes.`);
    if (!b.domains.includes(domain)) throw forbid(`${domain} is not one of your company's domains`);
    if (a === email) throw bad(`${a} is already this person's own address`);
  }
  // an alias may not be anyone else's address, alias, shared inbox or group
  const all = (await Promise.all(b.domains.map((d) => accounts(d).catch(() => [])))).flat();
  const lists = (await Promise.all(b.domains.map((d) => mailingLists(d).catch(() => [])))).flat();
  for (const a of want) {
    const owner = all.find((p) => p.email !== email && (p.email === a || Object.values(p.aliases || {}).some((x) => aliasAddr(x, p.email.split('@')[1]) === a)));
    if (owner) throw bad(`${a} is already used by ${owner.email}`);
    if (lists.some((l) => l.email === a)) throw bad(`${a} is already a group address`);
  }
  const me = all.find((p) => p.email === email); if (!me) throw new Http(404, 'That mailbox was not found on the mail server');
  // keep each existing alias exactly as the mail server stores it; new ones as { name, domainId }
  const old = Object.values(me.aliases || {}), kept = [], have = new Set();
  for (const x of old) { const full = aliasAddr(x, email.split('@')[1]); if (want.includes(full)) { kept.push(x); have.add(full); } }
  const added = [];
  for (const a of want) if (!have.has(a)) { const [name, domain] = a.split('@'); added.push({ name, domainId: await domainId(domain) }); }
  const aliases = {}; [...kept, ...added].forEach((x, i) => { aliases[String(i)] = x; });
  await accUpdate(email, { aliases });
  const removed = old.length - kept.length;
  await audit(b, ctx.who, `aliases ${email}: ${want.join(', ') || 'none'}`);
  return { ok: true, aliases: want, added: added.length, removed };
}
export async function resetPassword(ctx, email, opts = {}) {
  domainOf(ctx.b, email); const pw = password();
  await setBothPasswords(email, pw, { mustChange: !opts.service });
  await audit(ctx.b, ctx.who, `reset password ${email}${opts.service ? ' (no change needed at sign-in)' : ''}`);
  return { email, password: pw };
}
export async function setEnabled(ctx, email, enabled) {
  domainOf(ctx.b, email);
  if (!enabled && email === ctx.who) throw bad('You cannot suspend your own account');
  const u = await kcFind(email);
  if (u) await kc(`/users/${u.id}`, { method: 'PUT', body: { enabled: !!enabled } });
  await accUpdate(email, { permissions: enabled ? { '@type': 'Inherit' } : { '@type': 'Merge', enabledPermissions: {}, disabledPermissions: { authenticate: true } } });
  await audit(ctx.b, ctx.who, `${enabled ? 'restored' : 'suspended'} ${email}`);
  return { ok: true, note: enabled ? 'Sign-in and mail access restored.' : 'Sign-in and mail access stopped. Mail they receive is kept.' };
}
export async function setQuota(ctx, email, gb) {
  domainOf(ctx.b, email);
  gb = Math.max(1, Math.min(Number(gb) || 1, ctx.b.plan.perUserGb));
  await accUpdate(email, { quotas: { maxDiskQuota: gb * GB } });
  await audit(ctx.b, ctx.who, `quota ${email} ${gb} GB`);
  return { ok: true };
}
export async function removeUser(ctx, email) {
  domainOf(ctx.b, email);
  if (email === ctx.who) throw bad('You cannot delete your own account');
  if (supers().includes(String(email).toLowerCase())) throw forbid('This is a GlobalHostia admin account and cannot be deleted here.');
  if (systemAccounts().includes(String(email).toLowerCase())) throw forbid('This is a workspace system account (mail server admin, mail sign-on or system mailbox) and cannot be deleted.');
  await jmap('x:Account/set', { destroy: [await accountId(email)] });
  const u = await kcFind(email); if (u) await kc(`/users/${u.id}`, { method: 'DELETE' });
  let ncNote = '';
  try { await removeNextcloudUser(email); } catch (e) { console.warn('remove nextcloud user', email, e.message); ncNote = ' (files account not removed: ' + e.message + ')'; }
  ctx.b.admins = ctx.b.admins.filter((a) => a !== email); await Brands.save(ctx.b);
  await MeetLink.retireCurrent(email).catch((e) => console.warn('meet: could not retire the personal link of', email, e.message));   // their meeting link stops working (before prefs go: it needs the version)
  await Prefs.remove(email);   // their signature, templates and follow-ups go too
  await (await import('./avatar.js')).removeOwn(email);   // and their profile picture
  AssistCache.forget(email);   // and their saved email summaries
  await audit(ctx.b, ctx.who, `deleted ${email}${ncNote}`);
  return { ok: true, ...(ncNote ? { warning: 'The mailbox and sign-in were removed, but the files account could not be removed. GlobalHostia support has been notified in the logs.' } : {}) };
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
  const ls = (await Promise.all(b.domains.map((d) => mailingLists(d)))).flat();
  return ls.map((l) => ({ id: l.id, email: l.email, name: l.description || '', members: Object.keys(l.recipients || {}).filter((k) => l.recipients[k]) }));
}
export async function saveList(ctx, body) {
  const email = clean(body.email, 254).toLowerCase(); domainOf(ctx.b, email);
  const members = [...new Set((body.members || []).map((m) => clean(m, 254).toLowerCase()).filter(Boolean))];
  for (const m of members) domainOf(ctx.b, m);
  if (!members.length) throw bad('Pick at least one person to receive it');
  const [local, domain] = email.split('@'); if (!LOCAL.test(local)) throw bad('Use letters, numbers, dots or dashes for the address');
  const found = (await lists(ctx)).find((l) => l.email === email), exists = !!found;
  const recipients = Object.fromEntries(members.map((m) => [m, true]));
  if (exists) await jmap('x:MailingList/set', { update: { [found.id]: { recipients, description: clean(body.name, 80) } } });
  else await jmap('x:MailingList/set', { create: { l1: { name: local, domainId: await domainId(domain), description: clean(body.name, 80), recipients } } });
  await audit(ctx.b, ctx.who, `${exists ? 'updated' : 'created'} shared address ${email}`);
  return { ok: true };
}
export async function removeList(ctx, email) {
  domainOf(ctx.b, email);
  const found = (await lists(ctx)).find((l) => l.email === email); if (!found) throw new Http(404, 'Not found');
  await jmap('x:MailingList/set', { destroy: [found.id] });
  await audit(ctx.b, ctx.who, `deleted shared address ${email}`);
  return { ok: true };
}

// ---------- look ----------
export async function saveLook(ctx, body) {
  const b = ctx.b;
  // description, logo and colour are for every plan; changing the workspace name (white-label) is part of Pro
  if (body.description != null) b.description = clean(body.description, 300);
  // share card shown when a meeting or booking link is pasted into WhatsApp, LinkedIn, X, Slack…
  if (body.shareTemplate != null) { if (!OG.isTemplate(body.shareTemplate)) throw bad('Pick a share card'); b.shareTemplate = body.shareTemplate; }
  if (body.name != null && clean(body.name, 60) !== b.name) pro(ctx, 'brand');
  if (body.name != null) { const n = clean(body.name, 60); if (n.length < 2) throw bad('Enter the company name'); b.name = n; }
  if (body.color != null) { if (!Brands.HEX.test(body.color)) throw bad('Pick a colour'); b.color = body.color.toLowerCase(); }
  // the company's time zone: the default for everyone (calendar, send later, reminders); people may pick their own
  if (body.timezone != null) { const z = W.validTz(body.timezone); if (!z) throw bad('Pick a time zone from the list'); b.timezone = z; }
  await Brands.save(b); await audit(b, ctx.who, body.timezone != null ? `set the time zone to ${b.timezone}` : 'updated look');
  return Brands.publicView(b);
}
export async function saveSignature(ctx, body) {
  const b = ctx.b;
  b.signature = sanitize(String(body?.html || '').slice(0, 20000));
  b.sigMode = body?.mode === 'always' ? 'always' : 'default';
  await Brands.save(b); await audit(b, ctx.who, 'updated company email signature');
  return { ok: true, html: b.signature, mode: b.sigMode };
}
export async function saveLogo(ctx, type, buf) {
  try { await Brands.saveLogo(ctx.b, type, buf); } catch (e) { throw bad(e.message); }
  await audit(ctx.b, ctx.who, 'uploaded logo');
  return Brands.publicView(ctx.b);
}

// ---------- DNS and own web address ----------
const txt = async (n) => (await resolveTxt(n).catch(() => [])).map((r) => r.join(''));
export async function dkimFor(d) {
  // DKIM: records the mail server publishes for the domain (any property holding *._domainkey), else DKIM_SELECTORS
  const wanted = [];
  try { const dom = (await jmap('x:Domain/get', { ids: [await domainId(d)] })).list?.[0];
    (function walk(o) { if (!o || typeof o !== 'object') return; const n = o.name || o.host || '', v = o.content || o.value || o.data;
      if (/_domainkey/.test(n) && typeof v === 'string') wanted.push({ name: n.replace(/\.$/, ''), value: v }); Object.values(o).forEach(walk); })(dom);
  } catch {}
  // the domain's signing keys on the mail server (x:DkimSignature): the public key comes from the private key it holds
  if (!wanted.length) try {
    const id = await domainId(d);
    const ids = (await jmap('x:DkimSignature/query', { filter: { domainId: id } }))?.ids || [];
    const list = ids.length ? (await jmap('x:DkimSignature/get', { ids }))?.list || [] : [];
    for (const k of list) {
      // Stalwart returns the public key (base64 SPKI for RSA, raw 32 bytes for Ed25519) and masks the private key ("****")
      if (k.selector && typeof k.publicKey === 'string' && /^[A-Za-z0-9+/=]{40,}$/.test(k.publicKey)) {
        const ed = /ed25519/i.test(k['@type'] || '') || k.publicKey.length < 60;
        wanted.push({ name: `${String(k.selector).replace(/\._domainkey.*$/, '')}._domainkey.${d}`, value: `v=DKIM1; k=${ed ? 'ed25519' : 'rsa'}; h=sha256; p=${k.publicKey}` });
        continue;
      }
      let pem = '', sel = '';
      (function walk(o, key) { if (o == null) return; if (typeof o === 'string') { if (!pem && /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(o)) pem = o; else if (!sel && /selector/i.test(key || '')) sel = o; return; }
        if (typeof o === 'object') for (const [kk, v] of Object.entries(o)) walk(v, kk); })(k);
      if (!pem || !sel) continue;
      const pub = createPublicKey(pem), der = pub.export({ type: 'spki', format: 'der' });
      const ed = pub.asymmetricKeyType === 'ed25519';
      const p = (ed ? der.subarray(der.length - 32) : der).toString('base64');
      wanted.push({ name: `${sel.replace(/\._domainkey.*$/, '')}._domainkey.${d}`, value: `v=DKIM1; k=${ed ? 'ed25519' : 'rsa'}; h=sha256; p=${p}` });
    }
  } catch (e) { console.warn('dkim keys', d, e.message); }
  if (!wanted.length) for (const sel of String(env.DKIM_SELECTORS || '').split(/[\s,]+/).filter(Boolean)) {
    const name = `${sel}._domainkey.${d}`, got = (await txt(name)).join('');
    wanted.push({ name, value: got || 'copy the DKIM key from the mail admin (Domains → DKIM)' });
  }
  return wanted;
}
export async function dns({ b }) {
  return Promise.all(b.domains.map(async (d) => { const c = await DNS.checkDomain(d, await dkimFor(d));
    return { ...c, plan: DNS.plan(c), text: DNS.instructions(c, b.name), verified: await proven(b, d) }; }));
}
/** Email the full setup instructions for one domain to the person who manages it (sent from the admin's own mailbox). */
export async function sendDnsInstructions(ctx, token, body, send) {
  const domain = clean(body.domain, 253).toLowerCase(), to = clean(body.to, 254).toLowerCase();
  if (!ctx.b.domains.includes(domain)) throw forbid('That domain is not part of your company');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) throw bad('Enter the email address of the person who manages your domain');
  const from = await W.fromAddress(token).catch(() => null);
  if (from !== String(ctx.who).toLowerCase()) throw forbid(from ? `Your Mail is connected to ${from}, not ${ctx.who}. Use "Copy all steps" and send them yourself.` : 'Your own mailbox is not set up in Mail. Use "Copy all steps" and send them yourself.');
  const c = await DNS.checkDomain(domain, await dkimFor(domain));
  await send(token, { to, cc: '', bcc: '', subject: `Email setup for ${domain}: DNS records to add`, text: DNS.instructions(c, ctx.b.name) });
  await audit(ctx.b, ctx.who, `sent DNS instructions for ${domain} to ${to}`);
  return { ok: true };
}
export async function addHost(ctx, hostIn) {
  pro(ctx, 'host');
  const host = clean(hostIn, 253).toLowerCase();
  if (!Brands.DOMAIN.test(host)) throw bad('Enter an address like workspace.yourcompany.com');
  if (!ctx.b.domains.some((d) => host === d || host.endsWith('.' + d))) throw forbid('The address must be on your own domain');
  const taken = await Brands.byHost(host); if (taken && taken.slug !== ctx.b.slug) throw forbid('That address is used by another company');
  const cname = await resolveCname(host).catch(() => []);
  const ours = await resolve4(APP_HOST).catch(() => []), theirs = await resolve4(host).catch(() => []);
  const ok = cname.some((c) => c.toLowerCase().replace(/\.$/, '') === APP_HOST) || (theirs.length && theirs.every((ip) => ours.includes(ip)));
  if (!ok) {
    const sub = host.split('.')[0], got = cname[0]?.replace(/\.$/, '');
    const cf = theirs.some((ip) => /^(104\.(1[6-9]|2\d|3[01])|172\.(6[4-9]|7[01])|188\.114|162\.15[89])\./.test(ip));
    const note = got ? `${host} points to ${got}. Edit that record so its target is ${APP_HOST}.`
      : cf ? `${host} is behind Cloudflare's orange cloud. Edit the record and switch Proxy status to "DNS only" (grey cloud).`
      : theirs.length ? `${host} points to another server (${theirs.join(', ')}). Replace that record with the CNAME below.`
      : `We can't see the record yet. Check the Name is "${sub}" and the Target is "${APP_HOST}", then try again in a few minutes.`;
    return { ok: false, host, want: `${host}  CNAME  ${APP_HOST}`, record: { type: 'CNAME', name: sub, full: host, target: APP_HOST }, note };
  }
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
/** Write a line in the company's activity log from elsewhere in the app. */
export async function note(ctx, what) { if (ctx?.b) await audit(ctx.b, ctx.who, what); }
export async function auditLog({ b }) {
  const { readFile } = await import('node:fs/promises');
  const lines = (await readFile(`/data/audit/${b.slug}.log`, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
  return lines.slice(-100).reverse().map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

// ---------- GlobalHostia staff ----------
export async function companies(ctx) {
  if (!ctx.isSuper) throw forbid();
  return (await Brands.list()).map((b) => ({ slug: b.slug, name: b.name, domains: b.domains, admins: b.admins, plan: b.plan, hosts: b.hosts || [], description: b.description || '', logo: Brands.publicView(b).logo }));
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
    await domainId(domain, true, name);
  }
  if (name) b.name = name;
  if (body.description != null) b.description = clean(body.description, 300);
  if (body.plan) {
    const tier = Brands.TIERS[body.plan.tier] ? body.plan.tier : (b.plan.tier || 'business'), T = Brands.TIERS[tier];
    const mailboxes = Math.max(1, +body.plan.mailboxes || b.plan.mailboxes);
    b.plan = { tier, mailboxes, perUserGb: T.perUserGb, storageGb: Math.max(0, +body.plan.extraGb || 0) + mailboxes * T.perUserGb, extraGb: Math.max(0, +body.plan.extraGb || 0) };
  }
  if (Array.isArray(body.admins)) b.admins = body.admins.map((a) => clean(a, 254).toLowerCase()).filter((a) => a.includes('@'));
  if (Brands.DOMAIN.test(domain) && !b.domains.includes(domain)) b.domains.push(domain);
  await Brands.save(b);
  await writeFile('/data/mail-sso.now', String(Date.now())).catch(() => {});
  await audit(b, ctx.who, 'company settings saved by GlobalHostia');
  return b;
}
// GlobalHostia staff set any company's logo (any plan)
export async function companyLogo(ctx, slug, type, buf) {
  if (!ctx.isSuper) throw forbid();
  const b = await Brands.get(String(slug || '')); if (!b) throw new Http(404, 'Company not found');
  try { await Brands.saveLogo(b, type, buf); } catch (e) { throw bad(e.message); }
  await audit(b, ctx.who, 'logo uploaded by GlobalHostia');
  return Brands.publicView(b);
}
export { Http };

// ---------- free trial and billing pauses (called by globalhostia.com / billing.js, never by a browser) ----------
// A new company on a 14-day trial: the company, its plan and its first admin (who gets a temporary password).
// ---------- Who owns a domain ----------
// A trial can be started for any domain, so a claim only counts once it is proven at the domain's DNS: its MX points to
// our mail server, or its TXT holds the claimant's own code. An unproven claim is taken over by the next person who
// proves the domain (they add their code as TXT); a proven one is never touched.
export const claimCode = (domain, contact) => `globalhostia-verify=${createHmac('sha256', String(env.WORKSPACE_LINK_SECRET || 'globalhostia'))
  .update(`${String(domain).toLowerCase()}|${String(contact || '').toLowerCase()}`).digest('hex').slice(0, 24)}`;
const mxOurs = async (d) => (await DNS.liveMx(d)).some((r) => String(r.exchange).toLowerCase().replace(/\.$/, '') === DNS.MAIL_HOST());
async function proven(b, d) {
  if (b.verified) return true;
  const ok = (await mxOurs(d)) || (!!b.claim && (await txt(d)).includes(b.claim));
  if (ok) { b.verified = Date.now(); await Brands.save(b).catch(() => {}); }
  return ok;
}
/** The mail records for a domain that has a workspace (globalhostia.com's one-click DNS setup applies them). */
export async function linkDns(domainIn) {
  const domain = clean(domainIn, 253).toLowerCase();
  if (!(await Brands.byDomain(domain))) return { workspace: false };
  const dkim = (await dkimFor(domain)).filter((k) => /^v=DKIM1|k=|p=/i.test(String(k.value)));
  return { workspace: true, mailHost: DNS.MAIL_HOST(), dkim };
}
/** free | yours (your TXT is in place: you may take over an unproven claim) | taken (proven by its company) | unverified */
export async function claimState(domainIn, contactIn) {
  const domain = clean(domainIn, 253).toLowerCase(), contact = clean(contactIn, 254).toLowerCase();
  if (!Brands.DOMAIN.test(domain)) throw bad('Enter the company domain');
  const b = await Brands.byDomain(domain), code = claimCode(domain, contact);
  if (!b) return { state: 'free', txt: code };
  if (b.claimBy && b.claimBy === contact) return { state: 'taken', mine: true, txt: code };
  if (await proven(b, domain)) return { state: 'taken', txt: code };
  return { state: (await txt(domain)).includes(code) ? 'yours' : 'unverified', txt: code };
}
export async function provisionTrial(body) {
  const domain = clean(body.domain, 253).toLowerCase(), name = clean(body.name, 60) || domain, contact = clean(body.contact, 254).toLowerCase();
  if (!Brands.DOMAIN.test(domain)) throw bad('Enter the company email domain');
  const c = await claimState(domain, contact);
  if (c.state === 'taken') throw new Http(409, 'That domain already has a GlobalHostia Workspace', 'exists');
  if (c.state === 'unverified') throw new Http(409, `Add this TXT record to ${domain} to prove it is yours: ${c.txt}`, 'verify_domain');
  if (c.state === 'yours') {                            // they proved the domain: the unproven claim is removed
    const old = await Brands.byDomain(domain);
    await deleteCompany({ isSuper: true, who: 'globalhostia-claim' }, old.slug, old.slug);
    console.log('claim takeover', domain, 'from', old.slug, 'by', contact);
  }
  let slug = (clean(body.slug, 41) || name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || domain.split('.')[0];
  if (!Brands.SLUG.test(slug)) slug = `co-${randomBytes(3).toString('hex')}`;
  while (await Brands.get(slug)) slug = `${slug.slice(0, 33)}-${randomBytes(2).toString('hex')}`;
  const tier = Brands.TIERS[body.tier] ? body.tier : 'business', seats = Math.max(3, Math.min(25, Math.floor(+body.seats || 3)));
  const sys = { isSuper: true, who: 'globalhostia-trial', b: null };
  const b = await saveCompany(sys, { name, slug, domain, plan: { tier, mailboxes: seats } });
  b.billing = { state: 'trial', trialEnds: String(body.trialEnds || ''), since: Date.now() };
  b.claimBy = contact; b.claim = claimCode(domain, contact); if (c.state === 'yours') b.verified = Date.now();
  await Brands.save(b);
  const made = await createUser({ b, who: 'globalhostia-trial', isSuper: true }, { first: body.first, last: body.last, local: body.local || 'admin', domain });
  b.admins = [made.email]; await Brands.save(b);
  await audit(b, 'globalhostia-trial', `14-day trial started: ${Brands.TIERS[tier].name}, ${seats} users, admin ${made.email}`);
  return { slug: b.slug, email: made.email, password: made.password };
}
// Unpaid after the trial or a renewal: stop sign-in and mail access for everyone (mail they receive is kept); paying restores it.
export async function pauseCompany(b, why) {
  const boxes = (await Promise.all(b.domains.map((d) => accounts(d).catch(() => [])))).flat();
  const stopped = [];
  for (const p of boxes) {
    if (p.suspended) continue;
    try { await setEnabled({ b, who: 'globalhostia-billing' }, p.email, false); stopped.push(p.email); } catch (e) { console.warn('pause', p.email, e.message); }
  }
  b.billing = { ...(b.billing || {}), paused: true, pausedAt: Date.now(), pausedUsers: stopped };
  await Brands.save(b); await audit(b, 'globalhostia-billing', `workspace paused: ${why}`);
}
export async function resumeCompany(b) {
  for (const email of b.billing?.pausedUsers || []) {
    try { await setEnabled({ b, who: 'globalhostia-billing' }, email, true); } catch (e) { console.warn('resume', email, e.message); }
  }
  b.billing = { ...(b.billing || {}), paused: false, pausedUsers: [], resumedAt: Date.now() };
  await Brands.save(b); await audit(b, 'globalhostia-billing', 'workspace restored after payment');
}

// GlobalHostia staff: delete a whole company (trial clean-ups, cancelled customers). Removes every mailbox with its sign-in
// and files account, the domain on the mail server (with its DKIM keys), the company settings, logo and audit log.
// accounts the workspace itself runs on: the mail-server admin, the mail sign-on master and the system mailboxes
const systemAccounts = () => {
  const base = String(env.BASE_DOMAIN || '').toLowerCase(), at = (u) => (String(u || '').includes('@') ? String(u) : `${u}@${base}`).toLowerCase();
  return [env.STALWART_ADMIN_USER, env.STALWART_MASTER_USER || 'mailmaster', env.WORKSPACE_SMTP_USER || 'noreply', env.TRANSCRIPT_SMTP_USER || 'meetings']
    .filter(Boolean).map(at).filter((e) => !e.startsWith('admin@'));
};
const supers = () => String(env.PORTAL_SUPER_ADMINS || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
// the company that holds a GlobalHostia super admin, or the workspace's own domain (meetings@, noreply@), can't be deleted
function protectedCompany(b) {
  const doms = (b.domains || []).map((d) => String(d).toLowerCase());
  const sup = supers().find((e) => doms.includes(e.split('@')[1]));
  if (sup) return `it holds the GlobalHostia admin ${sup}`;
  const base = String(env.BASE_DOMAIN || '').toLowerCase();
  if (base && doms.includes(base)) return `${base} is the workspace's own domain`;
  return null;
}
export async function deleteCompany(ctx, slug, confirm) {
  if (!ctx.isSuper) throw forbid();
  const b = await Brands.get(String(slug || '')); if (!b) throw new Http(404, 'Company not found');
  const why = protectedCompany(b); if (why) throw forbid(`${b.name} cannot be deleted: ${why}.`);
  if (String(confirm || '') !== b.slug) throw bad(`Type the short name "${b.slug}" to confirm`);
  const notes = [];
  const sys = { b, who: ctx.who, isSuper: true };
  for (const d of b.domains) {
    for (const p of await accounts(d).catch(() => [])) {
      try { await removeUser({ ...sys, who: 'globalhostia-delete' }, p.email); } catch (e) { notes.push(`${p.email}: ${e.message}`); }
    }
    const id = await domainId(d).catch(() => null);
    if (id) {
      let r = await jmap('x:Domain/set', { destroy: [id] }).catch((e) => ({ notDestroyed: { [id]: { description: e.message } } }));
      if (r.notDestroyed?.[id]) {
        // DKIM keys (x:DkimSignature) keep the domain linked: remove them, then try again. Stalwart 1.2 filters them
        // by domainId (a filter on "domain" is refused as unsupportedFilter)
        const q = await jmap('x:DkimSignature/query', { filter: { domainId: id } }).catch(() => null);
        const ids = q?.ids || []; if (ids.length) await jmap('x:DkimSignature/set', { destroy: ids }).catch(() => {});
        r = await jmap('x:Domain/set', { destroy: [id] }).catch((e) => ({ notDestroyed: { [id]: { description: e.message } } }));
        if (r.notDestroyed?.[id]) notes.push(`domain ${d} kept on the mail server: ${r.notDestroyed[id].description || r.notDestroyed[id].type || 'linked'} (remove its DKIM keys in the mail admin, then the domain)`);
      }
    }
  }
  await Brands.remove(b.slug);
  await appendFile('/data/audit/_deleted.log', `${new Date().toISOString()} ${ctx.who} deleted company ${b.slug} (${b.domains.join(', ')})${notes.length ? ' notes: ' + notes.join('; ') : ''}\n`).catch(() => {});
  await import('node:fs/promises').then((f) => f.unlink(`/data/audit/${b.slug}.log`)).catch(() => {});
  return { ok: true, notes };
}
